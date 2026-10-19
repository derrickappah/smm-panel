import { verifyAuth, getServiceRoleClient } from '../../utils/auth.js';
import { logUserAction } from '../../utils/activityLogger.js';
import { rateLimit } from '../../middleware/rateLimit.js';
import { getConfig } from '../../utils/config.js';
import { getGhsToNgnRate } from '../../utils/fxRates.js';

import crypto from 'crypto';

/**
 * KoraPay Checkout Redirect - Initiate Payment
 * Supports dual currency:
 * 1. GHS (Ghana) - direct GHS charge
 * 2. NGN (Nigeria) - converted dynamically from GHS to NGN with live rate + buffer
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
        // 1. Velocity Control / Rate Limiting (IP & User Throttling)
        const limitCheck = await rateLimit(req, res);
        if (limitCheck?.blocked) {
            return res.status(429).json({ error: limitCheck.message || 'Too many payment attempts. Please try again later.' });
        }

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
        const { amount, description, currency = 'GHS' } = req.body;

        const ghsAmount = parseFloat(amount);
        if (isNaN(ghsAmount) || ghsAmount <= 0) {
            return res.status(400).json({ error: 'Invalid amount: must be a positive number' });
        }

        const supabase = getServiceRoleClient();
        const isNgnPayment = currency.toUpperCase() === 'NGN';

        // Check if Korapay is enabled in cached app_settings
        const configKeyEnabled = isNgnPayment ? 'payment_method_korapay_ngn_enabled' : 'payment_method_korapay_ghs_enabled';
        const configKeyMin = isNgnPayment ? 'payment_method_korapay_ngn_min_deposit' : 'payment_method_korapay_ghs_min_deposit';

        const [specificEnabled, generalEnabled, specificMin, generalMin] = await Promise.all([
            getConfig(configKeyEnabled),
            getConfig('payment_method_korapay_enabled'),
            getConfig(configKeyMin),
            getConfig('payment_method_korapay_min_deposit')
        ]);

        const isEnabled = specificEnabled !== null && specificEnabled !== undefined
            ? specificEnabled !== 'false'
            : (generalEnabled !== 'false');

        if (!isEnabled) {
            return res.status(400).json({
                error: `Korapay (${isNgnPayment ? 'Nigeria' : 'Ghana'}) is currently disabled. Please choose another payment method.`
            });
        }

        const minDeposit = parseFloat(specificMin || generalMin) || 1;
        if (ghsAmount < minDeposit) {
            return res.status(400).json({ error: `Minimum deposit amount is ₵${minDeposit}` });
        }

        // 2. Check KoraPay credentials
        const korapaySecretKey = (process.env.KORAPAY_SECRET_KEY || '').trim();
        if (!korapaySecretKey) {
            console.error('KORAPAY_SECRET_KEY is not configured');
            return res.status(500).json({ error: 'KoraPay is not configured on the server. Please contact support.' });
        }

        // Generate unique reference — must fit varchar(32): "KORA_" (5) + 27 hex chars = 32
        const reference = `KORA_${crypto.randomUUID().replace(/-/g, '').substring(0, 27)}`;

        // Calculate charge amount and FX conversion if NGN
        let chargeCurrency = 'GHS';
        let chargeAmount = ghsAmount;
        let fxMetadata = null;

        if (isNgnPayment) {
            chargeCurrency = 'NGN';
            const fxInfo = await getGhsToNgnRate();
            const rate = fxInfo.rateWithBuffer;
            // Round to nearest whole Naira
            chargeAmount = Math.round(ghsAmount * rate);
            fxMetadata = {
                rate,
                raw_rate: fxInfo.rawRate,
                buffer: fxInfo.bufferPercent,
                charged_amount: chargeAmount,
                charged_currency: 'NGN'
            };
        }

        // 4. Insert transaction into database as 'pending'
        // Always store 'amount' as ghsAmount so user balance is credited in GHS!
        // Keep deposit_method as 'korapay' to satisfy DB check constraint transactions_deposit_method_check
        const txMetadata = {
            currency: chargeCurrency,
            channel_type: isNgnPayment ? 'nigeria_ngn' : 'ghana_ghs',
            ...(fxMetadata ? { fx: fxMetadata } : {})
        };

        const { data: transaction, error: insertError } = await supabase
            .from('transactions')
            .insert({
                user_id: user.id,
                amount: ghsAmount,
                type: 'deposit',
                status: 'pending',
                deposit_method: 'korapay',
                client_reference: reference,
                raw_status_check: txMetadata,
                updated_at: new Date().toISOString()
            })
            .select()
            .single();

        if (insertError) {
            console.error('Error creating KoraPay transaction:', insertError);
            return res.status(500).json({ error: 'Failed to create transaction' });
        }

        // 5. Prepare KoraPay payload
        const baseUrl = process.env.NEXT_PUBLIC_APP_URL || (origin || 'https://boostupgh.com');

        // Fetch user profile for customer name/email
        const { data: profile } = await supabase
            .from('profiles')
            .select('email, name')
            .eq('id', user.id)
            .single();

        const customerEmail = profile?.email || user.email || '';
        const customerName = profile?.name || '';

        const korapayPayload = {
            amount: chargeAmount,
            currency: chargeCurrency,
            reference: reference,
            narration: description || `Wallet Deposit (${isNgnPayment ? 'Nigeria' : 'Ghana'})`,
            notification_url: `${baseUrl}/api/payments/korapay/webhook`,
            redirect_url: `${baseUrl}/payment/success?provider=korapay`,
            merchant_bears_cost: true,
            customer: {
                email: customerEmail,
                name: customerName || 'Customer'
            }
        };

        console.log('Sending KoraPay Initiation Request:', {
            url: 'https://api.korapay.com/merchant/api/v1/charges/initialize',
            reference,
            amount: chargeAmount,
            currency: chargeCurrency
        });

        // 6. Call KoraPay API
        const response = await fetch('https://api.korapay.com/merchant/api/v1/charges/initialize', {
            method: 'POST',
            headers: {
                'Authorization': `Bearer ${korapaySecretKey}`,
                'Content-Type': 'application/json'
            },
            body: JSON.stringify(korapayPayload)
        });

        console.log('KoraPay API Response Status:', response.status);

        let korapayData;
        const responseText = await response.text();

        try {
            korapayData = JSON.parse(responseText);
        } catch (e) {
            console.error('Failed to parse KoraPay response as JSON:', responseText);
            return res.status(500).json({
                error: 'Invalid response from KoraPay',
                status: response.status,
                rawData: responseText.substring(0, 500)
            });
        }

        if (korapayData.status === true && korapayData.data?.checkout_url) {
            // 7. Update transaction with raw response
            await supabase
                .from('transactions')
                .update({
                    korapay_reference: reference,
                    raw_initiate_response: korapayData
                })
                .eq('id', transaction.id);

            // Log activity
            await logUserAction({
                user_id: user.id,
                action_type: 'deposit_initiated',
                entity_type: 'transaction',
                entity_id: transaction.id,
                description: `KoraPay deposit initiated: ₵${ghsAmount} (${chargeCurrency} ${chargeAmount})`,
                metadata: { reference, checkout_url: korapayData.data.checkout_url },
                req
            });

            return res.status(200).json({
                success: true,
                checkoutUrl: korapayData.data.checkout_url,
                reference: reference
            });
        } else {
            console.error('KoraPay API Error:', korapayData);

            // Mark transaction as failed
            await supabase
                .from('transactions')
                .update({ status: 'rejected', raw_initiate_response: korapayData })
                .eq('id', transaction.id);

            return res.status(500).json({
                error: korapayData.message || 'Failed to initiate payment with KoraPay',
                korapayError: korapayData
            });
        }

    } catch (error) {
        console.error('Error in KoraPay initiation:', error);
        return res.status(500).json({ error: 'Failed to initiate payment. Please try again later.' });
    }
}
