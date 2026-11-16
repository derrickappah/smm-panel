import { verifyAuth, getServiceRoleClient } from '../../utils/auth.js';
import { logUserAction } from '../../utils/activityLogger.js';
import { getConfig, invalidateConfigCache } from '../../utils/config.js';

import crypto from 'crypto';


/**
 * Hubtel Online Checkout - Initiate Payment
 * 
 * This endpoint initializes a Hubtel Redirect Checkout transaction.
 * 
 * Documentation: https://developers.hubtel.com/docs/online-checkout
 */
export default async function handler(req, res) {
    // Enable CORS
    const origin = req.headers.origin;
    const allowedOrigins = [
        'https://boostupgh.com',
        'https://www.boostupgh.com',
        'http://localhost:3000'
    ];

    if (allowedOrigins.includes(origin)) {
        res.setHeader('Access-Control-Allow-Origin', origin);
    } else {
        res.setHeader('Access-Control-Allow-Origin', 'https://boostupgh.com');
    }

    res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
    res.setHeader('Access-Control-Allow-Credentials', 'true');

    if (req.method === 'OPTIONS') {
        return res.status(200).end();
    }

    if (req.method !== 'POST') {
        return res.status(405).json({ error: 'Method not allowed' });
    }

    try {
        let user;
        try {
            const authResult = await verifyAuth(req);
            user = authResult.user;
        } catch (authError) {
            return res.status(401).json({
                error: 'Authentication required',
                message: authError.message
            });
        }
        const { amount, description } = req.body;

        const totalAmount = parseFloat(amount);
        if (isNaN(totalAmount) || totalAmount <= 0) {
            return res.status(400).json({ error: 'Invalid amount: must be a positive number' });
        }

        const supabase = getServiceRoleClient();

        // Check if Hubtel is enabled in cached app_settings (verifyAuth already checked banned_users)
        let [hubtelEnabled, hubtelMinDeposit] = await Promise.all([
            getConfig('payment_method_hubtel_enabled'),
            getConfig('payment_method_hubtel_min_deposit')
        ]);

        // If cached setting indicates disabled, double-check Supabase directly so recently
        // enabled methods in Admin Settings take effect immediately without cache lag
        if (hubtelEnabled === 'false') {
            const { data: directSettings } = await supabase
                .from('app_settings')
                .select('key, value')
                .in('key', ['payment_method_hubtel_enabled', 'payment_method_hubtel_min_deposit']);

            const directMap = new Map((directSettings || []).map(row => [row.key, row.value]));
            const directEnabled = directMap.get('payment_method_hubtel_enabled');

            if (directEnabled === 'true') {
                hubtelEnabled = 'true';
                if (directMap.has('payment_method_hubtel_min_deposit')) {
                    hubtelMinDeposit = directMap.get('payment_method_hubtel_min_deposit');
                }
                await invalidateConfigCache();
            } else {
                return res.status(400).json({ error: "Payment method 'hubtel' is currently disabled. Please choose another payment method." });
            }
        }

        const minDeposit = parseFloat(hubtelMinDeposit) || 1;
        if (totalAmount < minDeposit) {
            return res.status(400).json({ error: `Minimum deposit amount for Hubtel is ₵${minDeposit}` });
        }

        const clientReference = crypto.randomUUID().replace(/-/g, '').substring(0, 32);

        // 2. Insert transaction into database as 'Pending'
        const { data: transaction, error: insertError } = await supabase
            .from('transactions')
            .insert({
                user_id: user.id,
                amount: totalAmount,
                type: 'deposit',
                status: 'pending',
                deposit_method: 'hubtel',
                client_reference: clientReference,
                updated_at: new Date().toISOString()
            })
            .select()
            .single();

        if (insertError) {
            console.error('Error creating transaction:', insertError);
            return res.status(500).json({ error: 'Failed to create transaction' });
        }

        // 3. Prepare Hubtel Payload (Fixed variable names to standard)
        const clientId = (process.env.HUBTEL_API_ID || process.env.HUBTEL_CLIENT_ID || '').trim();
        const clientSecret = (process.env.HUBTEL_API_KEY || process.env.HUBTEL_CLIENT_SECRET || '').trim();
        const merchantAccountNumber = (process.env.HUBTEL_MERCHANT_ACCOUNT || '').trim();

        console.log('Credential Debug Info:', {
            idLength: clientId.length,
            secretLength: clientSecret.length,
            idPrefix: clientId.substring(0, 3) + '...',
            merchantAccount: merchantAccountNumber
        });


        // Use environment-specific URLs or current origin for callbacks
        const baseUrl = process.env.NEXT_PUBLIC_APP_URL || (origin || 'https://boostupgh.com');
        const callbackUrl = `${baseUrl}/api/payments/hubtel/callback`;

        const returnToken = crypto.createHmac('sha256', process.env.HUBTEL_API_KEY || 'boostup_secret').update(clientReference).digest('hex');
        const returnUrl = `${baseUrl}/payment/success?clientReference=${clientReference}&token=${returnToken}`;
        const cancellationUrl = `${baseUrl}/payment/cancelled?clientReference=${clientReference}`;

        const hubtelPayload = {
            totalAmount: totalAmount,
            description: description || 'Wallet Deposit',
            callbackUrl: callbackUrl,
            returnUrl: returnUrl,
            cancellationUrl: cancellationUrl,
            merchantAccountNumber: merchantAccountNumber,
            clientReference: clientReference
        };

        // 4. Call Hubtel API
        // Format: Basic base64(API_ID:API_KEY)
        const authString = `${clientId}:${clientSecret}`;
        const encodedAuth = Buffer.from(authString).toString('base64');
        const authHeader = `Basic ${encodedAuth}`;

        console.log('Sending Hubtel Initiation Request:', {
            url: 'https://payproxyapi.hubtel.com/items/initiate',
            payload: { ...hubtelPayload, merchantAccountNumber: merchantAccountNumber ? '***' + merchantAccountNumber.slice(-3) : 'MISSING' },
            hasAuthHeader: !!authHeader,
            credentialCheck: {
                idPrefix: clientId ? clientId.substring(0, 3) + '...' : 'MISSING',
                secretPrefix: clientSecret ? clientSecret.substring(0, 3) + '...' : 'MISSING'
            }
        });


        const response = await fetch('https://payproxyapi.hubtel.com/items/initiate', {
            method: 'POST',
            headers: {
                'Authorization': authHeader,
                'Content-Type': 'application/json'
            },
            body: JSON.stringify(hubtelPayload)
        });

        console.log('Hubtel API Response Status:', response.status);
        console.log('Hubtel API Response Headers:', JSON.stringify(Object.fromEntries(response.headers.entries())));


        // Try to parse JSON, providing clean handling if Cloudflare/Hubtel proxy returns HTML (e.g. Error 1006 / 403)
        let hubtelData;
        const responseText = await response.text();

        try {
            hubtelData = JSON.parse(responseText);
        } catch (e) {
            const isCloudflareBlock = /cloudflare|error\s*1006|access\s*denied/i.test(responseText);
            console.warn('[Hubtel Initiate] Non-JSON response from Hubtel proxy:', {
                status: response.status,
                isCloudflareBlock,
                snippet: responseText.replace(/\s+/g, ' ').slice(0, 180)
            });

            await supabase
                .from('transactions')
                .update({
                    status: 'rejected',
                    raw_initiate_response: {
                        httpStatus: response.status,
                        isCloudflareBlock,
                        error: 'Non-JSON gateway response'
                    }
                })
                .eq('id', transaction.id);

            return res.status(503).json({
                error: 'Hubtel payment gateway is temporarily unreachable. Please use another payment method (e.g., Moolre or Korapay).',
                status: response.status
            });
        }


        if (hubtelData.responseCode === '0000') {
            // 5. Update transaction with checkoutId and raw response
            await supabase
                .from('transactions')
                .update({
                    checkout_id: hubtelData.data.checkoutId,
                    raw_initiate_response: hubtelData
                })
                .eq('id', transaction.id);

            // Log activity
            await logUserAction({
                user_id: user.id,
                action_type: 'deposit_initiated',
                entity_type: 'transaction',
                entity_id: transaction.id,
                description: `Hubtel deposit initiated: ₵${totalAmount}`,
                metadata: { clientReference, checkoutId: hubtelData.data.checkoutId },
                req
            });

            return res.status(200).json({
                success: true,
                checkoutUrl: hubtelData.data.checkoutUrl,
                clientReference: clientReference
            });
        } else {
            console.error('Hubtel API Error:', hubtelData);
            // Mark transaction as failed if initiation failed
            await supabase
                .from('transactions')
                .update({ status: 'rejected', raw_initiate_response: hubtelData })
                .eq('id', transaction.id);

            return res.status(500).json({
                error: 'Failed to initiate payment with Hubtel',
                hubtelError: hubtelData
            });
        }

    } catch (error) {
        console.error('Error in Hubtel initiation:', error);
        return res.status(500).json({ error: 'Failed to initiate payment. Please try again later.' });
    }
}
