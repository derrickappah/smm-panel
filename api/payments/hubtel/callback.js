import { getServiceRoleClient } from '../../utils/auth.js';
import { logUserAction, logSecurityEvent } from '../../utils/activityLogger.js';
import { redis } from '../../utils/redisClient.js';
import { getOrCreateRequestId, recordIncident, logStructured } from '../../utils/monitoring.js';

/**
 * Hubtel Online Checkout Callback (Webhook)
 * 
 * This endpoint handles asynchronous notifications from Hubtel.
 * To prevent forged callbacks and fraud, ALL incoming callbacks
 * are verified server-to-server against Hubtel's official Status API
 * before any balance is credited.
 * 
 * Documentation: https://developers.hubtel.com/docs/callback-handling
 */
export default async function handler(req, res) {
    const requestId = getOrCreateRequestId(req, res);

    // Only allow POST requests
    if (req.method !== 'POST') {
        return res.status(405).json({ error: 'Method not allowed', request_id: requestId });
    }

    // Log the raw notification
    logStructured('INFO', 'payments', 'hubtel_callback_received', { request_id: requestId });

    try {
        const payload = req.body || {};

        // Extract values from the deeply nested Hubtel Data array or object
        let responseData = {};
        if (payload.Data) {
            responseData = Array.isArray(payload.Data) && payload.Data.length > 0 ? payload.Data[0] : payload.Data;
        } else if (payload.data) {
            responseData = Array.isArray(payload.data) && payload.data.length > 0 ? payload.data[0] : payload.data;
        }

        const clientReference = payload.clientReference || payload.ClientReference || responseData.clientReference || responseData.ClientReference;
        const callbackAmount = payload.amount || payload.Amount || responseData.amount || responseData.Amount;

        if (!clientReference) {
            console.error('Hubtel Callback missing ClientReference');
            return res.status(400).json({ error: 'Missing ClientReference' });
        }

        const supabase = getServiceRoleClient();

        // 1. Fetch the transaction from the database
        const { data: transaction, error: fetchError } = await supabase
            .from('transactions')
            .select('*')
            .eq('client_reference', clientReference)
            .single();

        if (fetchError || !transaction) {
            console.error(`Transaction not found for Hubtel callback: ${clientReference}`);
            return res.status(404).json({ error: 'Transaction not found' });
        }

        // 2. Idempotency Check: If already processed, return 200 OK
        if (transaction.status === 'Paid' || transaction.status === 'approved') {
            console.log(`Transaction ${clientReference} already processed. Skipping.`);
            return res.status(200).json({ success: true, message: 'Already processed' });
        }

        if (transaction.status === 'rejected') {
            console.warn(`Transaction ${clientReference} was previously rejected (e.g. user banned). Skipping approval.`);
            return res.status(400).json({ error: 'Transaction has been rejected' });
        }

        // Atomic Redis Lock for 30s to prevent concurrent execution races (fails safe if Redis is down/rate-limited)
        if (redis) {
            try {
                const lockKey = `smm:lock:deposit:${transaction.id}`;
                const acquired = await redis.set(lockKey, 'locked', { nx: true, ex: 30 });
                if (acquired === null) {
                    return res.status(409).json({
                        error: 'Deposit approval for this transaction is currently being processed. Please wait.',
                        transaction_id: transaction.id
                    });
                }
            } catch (lockErr) {
                console.warn('[REDIS] Deposit approval lock skipped:', lockErr.message);
            }
        }

        // 3. Mandatory Server-to-Server Verification with Hubtel RMSC Status API
        const clientId = (process.env.HUBTEL_API_ID || process.env.HUBTEL_CLIENT_ID || '').trim();
        const clientSecret = (process.env.HUBTEL_API_KEY || process.env.HUBTEL_CLIENT_SECRET || '').trim();
        const posId = (process.env.HUBTEL_POS_ID || process.env.HUBTEL_MERCHANT_ACCOUNT || '').trim();

        if (!clientId || !clientSecret || !posId) {
            console.error('Missing Hubtel credentials for server-side verification');
            return res.status(500).json({ error: 'Payment provider configuration error' });
        }

        const authString = `${clientId}:${clientSecret}`;
        const encodedAuth = Buffer.from(authString).toString('base64');
        const authHeader = `Basic ${encodedAuth}`;

        const hubtelStatusUrl = `https://rmsc.hubtel.com/v1/merchantaccount/merchants/${posId}/transactions/status?clientReference=${clientReference}`;
        
        console.log(`Verifying Hubtel callback server-to-server for clientReference: ${clientReference}`);
        
        let hubtelVerifiedData = null;
        let isPaymentConfirmed = false;

        try {
            const statusResponse = await fetch(hubtelStatusUrl, {
                method: 'GET',
                headers: {
                    'Authorization': authHeader,
                    'Content-Type': 'application/json'
                }
            });

            if (statusResponse.ok) {
                hubtelVerifiedData = await statusResponse.json();
                console.log('Hubtel Authoritative Verification Response:', JSON.stringify(hubtelVerifiedData));
            } else {
                const errText = await statusResponse.text();
                console.warn(`Hubtel Status API returned status ${statusResponse.status}: ${errText}`);
            }
        } catch (apiErr) {
            console.error('Error calling Hubtel Status API for verification:', apiErr);
            return res.status(502).json({ error: 'Failed to verify with payment provider' });
        }

        // Parse authoritative status from Hubtel
        let verifiedStatus = null;
        let verifiedAmount = 0;
        let verifiedTransactionId = null;

        if (hubtelVerifiedData) {
            let apiData = hubtelVerifiedData.data || hubtelVerifiedData.Data || hubtelVerifiedData;
            if (Array.isArray(apiData) && apiData.length > 0) {
                apiData = apiData[0];
            }

            verifiedStatus = apiData.TransactionStatus || apiData.InvoiceStatus || apiData.status || apiData.Status || hubtelVerifiedData.status || hubtelVerifiedData.Status;
            verifiedAmount = parseFloat(apiData.AmountAfterFees || apiData.TransactionAmount || apiData.amount || apiData.Amount || apiData.amountPaid || apiData.AmountPaid || 0);
            verifiedTransactionId = apiData.transactionId || apiData.TransactionId || apiData.checkoutId || apiData.CheckoutId || apiData.InvoiceToken || hubtelVerifiedData.transactionId || hubtelVerifiedData.TransactionId;

            const responseCode = hubtelVerifiedData.responseCode || hubtelVerifiedData.ResponseCode;

            // Strict confirmation criteria from Hubtel official response
            // Only an explicit success status counts. ResponseCode '0000' only means the
            // lookup succeeded — Pending/Failed transactions also return '0000'.
            const normalizedStatus = String(verifiedStatus || '').trim().toLowerCase();
            const statusMatches = ['paid', 'success', 'successful'].includes(normalizedStatus);

            const expectedAmount = parseFloat(transaction.amount);
            const amountMatches = verifiedAmount >= expectedAmount * 0.99; // Allow small rounding

            if (statusMatches && amountMatches) {
                isPaymentConfirmed = true;
            }
        }

        // 4. If Hubtel API did NOT confirm genuine payment, reject the callback
        if (!isPaymentConfirmed) {
            console.warn(`REJECTING Hubtel callback for ${clientReference} — Hubtel API did NOT confirm payment.`, {
                receivedPayload: payload,
                hubtelApiResult: hubtelVerifiedData
            });

            await logSecurityEvent({
                action_type: 'forged_callback_attempt',
                description: `Hubtel callback rejected: payment not confirmed by Hubtel RMSC API for reference ${clientReference}`,
                metadata: {
                    clientReference,
                    expectedAmount: transaction.amount,
                    callbackPayload: payload,
                    hubtelApiResponse: hubtelVerifiedData
                },
                severity: 'critical',
                req
            });

            return res.status(400).json({
                error: 'Payment verification failed with Hubtel',
                clientReference
            });
        }

        // 5. Check if user is banned before crediting wallet
        const { data: bannedEntry } = await supabase
            .from('banned_users')
            .select('user_id')
            .eq('user_id', transaction.user_id)
            .maybeSingle();

        if (bannedEntry) {
            console.warn(`User ${transaction.user_id} is banned. Rejecting Hubtel deposit credit.`);
            await supabase.from('transactions').update({ status: 'rejected' }).eq('id', transaction.id);
            return res.status(403).json({ error: 'User is suspended. Deposit rejected.' });
        }

        // 6. Update metadata fields before atomic approval
        const resolvedEventId = verifiedTransactionId || payload.transactionId || payload.TransactionId || null;
        await supabase
            .from('transactions')
            .update({
                external_transaction_id: payload.externalTransactionId || payload.ExternalTransactionId || responseData.externalTransactionId || null,
                payment_method: payload.PaymentDetails?.Channel || responseData.PaymentDetails?.Channel || transaction.payment_method || 'hubtel',
                raw_callback: payload,
                raw_status_check: hubtelVerifiedData,
                updated_at: new Date().toISOString()
            })
            .eq('id', transaction.id);

        // 7. Atomic approval via PostgreSQL function (v2 hardened)
        const creditAmount = verifiedAmount > 0 ? verifiedAmount : parseFloat(transaction.amount);
        const { data: result, error: rpcError } = await supabase.rpc('approve_deposit_transaction_universal_v2', {
            p_transaction_id: transaction.id,
            p_payment_method: 'hubtel',
            p_payment_status: 'Paid',
            p_payment_reference: clientReference,
            p_actual_amount: creditAmount,
            p_provider_event_id: resolvedEventId ? String(resolvedEventId) : null
        });

        if (rpcError) {
            console.error('[HUBTEL CALLBACK] Database function error:', rpcError);
            recordIncident({
                severity: 'CRITICAL',
                type: 'PAYMENT_CREDIT_FAILURE',
                component: 'Payments',
                lastError: `Payment confirmed by Hubtel (GHS ${creditAmount}) but balance credit RPC failed: ${rpcError.message}`,
                metadata: {
                    clientReference,
                    transaction_id: transaction.id,
                    user_id: transaction.user_id,
                    amount: creditAmount,
                    error: rpcError.message,
                    request_id: requestId
                }
            }).catch(() => {});
            return res.status(500).json({ error: 'Failed to approve transaction', details: rpcError.message, request_id: requestId });
        }

        const approvalResult = result && result.length > 0 ? result[0] : null;

        if (!approvalResult || !approvalResult.success) {
            if (approvalResult?.message?.includes('already approved')) {
                return res.status(200).json({ success: true, message: 'Already approved', request_id: requestId });
            }
            recordIncident({
                severity: 'CRITICAL',
                type: 'PAYMENT_CREDIT_FAILURE',
                component: 'Payments',
                lastError: `Payment confirmed by Hubtel (GHS ${creditAmount}) but approval returned failure: ${approvalResult?.message}`,
                metadata: {
                    clientReference,
                    transaction_id: transaction.id,
                    user_id: transaction.user_id,
                    amount: creditAmount,
                    message: approvalResult?.message,
                    request_id: requestId
                }
            }).catch(() => {});
            return res.status(400).json({ error: approvalResult?.message || 'Transaction approval failed', request_id: requestId });
        }

        await logUserAction({
            user_id: transaction.user_id,
            action_type: 'deposit_completed',
            entity_type: 'transaction',
            entity_id: transaction.id,
            description: `Hubtel deposit verified and completed: ₵${creditAmount}`,
            metadata: {
                hubtel_transaction_id: verifiedTransactionId,
                clientReference,
                old_balance: approvalResult.old_balance,
                new_balance: approvalResult.new_balance
            },
            req
        });

        return res.status(200).json({
            success: true,
            message: 'Deposit verified and credited',
            transaction_id: transaction.id,
            new_balance: approvalResult.new_balance
        });

    } catch (error) {
        console.error('Error in Hubtel callback handler:', error);
        return res.status(500).json({ error: 'Internal server error' });
    }
}

