import crypto from 'crypto';
import { getServiceRoleClient } from './utils/auth.js';
import { setCorsHeaders } from './utils/corsHeaders.js';
import { getBachsConfig } from './utils/bachsConfig.js';
import { redis } from './utils/redisClient.js';
import { logSecurityEvent, logUserAction } from './utils/activityLogger.js';

export const config = {
  api: {
    bodyParser: false
  }
};

/**
 * Helper to read raw body buffer from request stream.
 */
async function getRawBody(req) {
  if (req.rawBody) return req.rawBody;
  if (typeof req.body === 'string') return Buffer.from(req.body);
  if (Buffer.isBuffer(req.body)) return req.body;

  const chunks = [];
  for await (const chunk of req) {
    chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : chunk);
  }
  return Buffer.concat(chunks);
}

/**
 * Verify Bachs Webhook Signature.
 * 
 * Bachs supports both:
 * 1) X-Bachs-Signature-V2: "t={timestamp},v1={hex_signature}"
 * 2) X-Bachs-Signature + X-Bachs-Timestamp
 * 
 * Signature payload format: "${timestamp}.${raw_body_string}"
 * HMAC-SHA256 with webhook secret.
 */
function verifyBachsSignature(rawBody, reqHeaders, webhookSecret) {
  if (!webhookSecret) return false;

  const signatureV2 = reqHeaders['x-bachs-signature-v2'];
  const legacySignature = reqHeaders['x-bachs-signature'];
  const timestampHeader = reqHeaders['x-bachs-timestamp'];

  let timestamp = null;
  let signatureToCompare = null;

  if (signatureV2) {
    // Format: t=1690000000,v1=abc...
    const parts = signatureV2.split(',');
    for (const part of parts) {
      const [key, val] = part.split('=');
      if (key?.trim() === 't') timestamp = val?.trim();
      if (key?.trim() === 'v1') signatureToCompare = val?.trim();
    }
  } else if (legacySignature && timestampHeader) {
    timestamp = timestampHeader.trim();
    signatureToCompare = legacySignature.trim();
  }

  if (!timestamp || !signatureToCompare) {
    console.warn('[Bachs Webhook] Missing timestamp or signature in headers');
    return false;
  }

  // Prevent replay attacks (strict 5-minute clock drift tolerance)
  const tsNum = parseInt(timestamp, 10);
  const now = Math.floor(Date.now() / 1000);
  if (isNaN(tsNum) || Math.abs(now - tsNum) > 300) {
    console.warn('[Bachs Webhook] Timestamp outside 300s tolerance — rejecting:', { tsNum, now });
    return false;
  }

  const payload = `${timestamp}.${rawBody.toString('utf8')}`;
  const computedSignature = crypto
    .createHmac('sha256', webhookSecret)
    .update(payload)
    .digest('hex');

  try {
    return crypto.timingSafeEqual(
      Buffer.from(signatureToCompare, 'utf8'),
      Buffer.from(computedSignature, 'utf8')
    );
  } catch (e) {
    return false;
  }
}

/**
 * Bachs Webhook Handler
 * 
 * Bachs treats webhooks (e.g. collection.succeeded) as the source of truth for fulfillment.
 */
export default async function handler(req, res) {
  setCorsHeaders(req, res);

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  try {
    const rawBodyBuffer = await getRawBody(req);
    const rawBodyStr = rawBodyBuffer.toString('utf8');

    const supabase = getServiceRoleClient();
    const config = await getBachsConfig(supabase);

    // 1. Signature Verification
    const isValid = verifyBachsSignature(rawBodyBuffer, req.headers, config.webhookSecret);
    if (!isValid) {
      console.error('[Bachs Webhook] Invalid webhook signature');
      await logSecurityEvent({
        action_type: 'INVALID_BACHS_WEBHOOK_SIGNATURE',
        description: 'Bachs webhook received with invalid HMAC signature',
        metadata: {
          headers: req.headers
        },
        req
      });
      return res.status(401).json({ error: 'Invalid signature' });
    }

    let event;
    try {
      event = JSON.parse(rawBodyStr);
    } catch (parseErr) {
      console.error('[Bachs Webhook] Failed to parse JSON event:', parseErr);
      return res.status(400).json({ error: 'Invalid payload' });
    }

    console.log('[Bachs Webhook] Received valid event:', {
      id: event.id,
      type: event.type
    });

    const eventId = event.id; // evt_...
    const eventType = event.type;
    const data = event.data || {};
    const obj = data.object || data;

    // Handle fulfillment event: collection.succeeded / checkout.session.completed / charge.succeeded
    if (
      eventType === 'collection.succeeded' ||
      eventType === 'checkout.session.completed' ||
      eventType === 'charge.succeeded' ||
      eventType === 'payment.succeeded'
    ) {
      const checkoutId = obj.checkout_session_id || obj.checkout_id || obj.id;
      const chargeId = obj.charge_id || obj.charge || obj.id || eventId;
      const metadata = obj.metadata || {};
      const internalReference = metadata.internal_reference || metadata.reference;
      const transactionId = metadata.transaction_id;

      // Authoritative amount in decimal string (e.g., "29.00")
      const pricingAmount = obj.pricing?.amount || obj.amount || metadata.credited_amount;
      const actualAmount = pricingAmount ? parseFloat(pricingAmount) : null;

      console.log('[Bachs Webhook] Processing successful payment:', {
        eventType,
        checkoutId,
        chargeId,
        internalReference,
        transactionId,
        actualAmount
      });

      // 2. Find transaction record
      let txQuery = supabase.from('transactions').select('*');
      if (transactionId) {
        txQuery = txQuery.eq('id', transactionId);
      } else if (checkoutId) {
        txQuery = txQuery.eq('bachs_checkout_id', checkoutId);
      } else if (internalReference) {
        txQuery = txQuery.eq('bachs_reference', internalReference);
      }

      const { data: transaction, error: fetchErr } = await txQuery.maybeSingle();

      if (fetchErr || !transaction) {
        console.warn('[Bachs Webhook] Transaction not found for event:', {
          checkoutId,
          internalReference,
          transactionId
        });
        return res.status(200).json({ received: true, status: 'not_found' });
      }

      // 3. Method Scoping & Idempotency Check
      if (transaction.deposit_method && transaction.deposit_method !== 'bachs') {
        console.warn('[Bachs Webhook] Deposit method mismatch:', {
          transactionId: transaction.id,
          deposit_method: transaction.deposit_method
        });
        await logSecurityEvent({
          action_type: 'BACHS_WEBHOOK_METHOD_MISMATCH',
          description: `Bachs webhook targeted non-Bachs transaction (${transaction.deposit_method})`,
          metadata: { transactionId: transaction.id, deposit_method: transaction.deposit_method, chargeId },
          req
        });
        return res.status(200).json({ received: true, status: 'method_mismatch' });
      }

      if (transaction.status === 'approved' || transaction.status === 'completed') {
        console.log('[Bachs Webhook] Transaction already approved:', transaction.id);
        return res.status(200).json({ received: true, status: 'already_approved' });
      }

      // 3b. Re-verify charge directly against Bachs API before crediting
      if (!config.secretKey || !chargeId) {
        console.error('[Bachs Webhook] Missing Bachs secret key or chargeId for provider verification');
        return res.status(500).json({ error: 'Payment provider verification unavailable' });
      }

      try {
        const verifyRes = await fetch(
          `${config.baseUrl}/v1/payments/${encodeURIComponent(chargeId)}`,
          {
            method: 'GET',
            headers: {
              Authorization: `Bearer ${config.secretKey}`,
              Accept: 'application/json'
            }
          }
        );

        if (!verifyRes.ok) {
          console.error('[Bachs Webhook] Provider verification failed:', { chargeId, status: verifyRes.status });
          await logSecurityEvent({
            action_type: 'BACHS_WEBHOOK_PROVIDER_VERIFY_FAILED',
            description: `Bachs charge ${chargeId} failed provider API verification (HTTP ${verifyRes.status})`,
            metadata: { transactionId: transaction.id, chargeId, httpStatus: verifyRes.status },
            req
          });
          return res.status(401).json({ error: 'Charge verification failed' });
        }

        const verifiedCharge = await verifyRes.json();
        const verifiedData = verifiedCharge?.data || verifiedCharge;
        const verifiedStatus = String(verifiedData?.status || '').toLowerCase();
        const verifiedTxId = verifiedData?.meta?.transaction_id || verifiedData?.metadata?.transaction_id;

        if (verifiedStatus !== 'succeeded' && verifiedStatus !== 'completed') {
          console.warn('[Bachs Webhook] Charge not succeeded on provider:', { chargeId, verifiedStatus });
          return res.status(200).json({ received: true, status: 'provider_not_succeeded' });
        }

        if (verifiedTxId && verifiedTxId !== transaction.id) {
          console.error('[Bachs Webhook] Verified charge transaction_id mismatch:', { verifiedTxId, txId: transaction.id });
          await logSecurityEvent({
            action_type: 'BACHS_WEBHOOK_TX_MISMATCH',
            description: 'Verified Bachs charge metadata.transaction_id does not match target transaction',
            metadata: { transactionId: transaction.id, verifiedTxId, chargeId },
            req
          });
          return res.status(401).json({ error: 'Transaction verification mismatch' });
        }
      } catch (verifyErr) {
        console.error('[Bachs Webhook] Error contacting Bachs API for verification:', verifyErr);
        return res.status(502).json({ error: 'Failed to verify payment with provider' });
      }

      // 4. Redis Concurrency Lock (25s)
      let lockAcquired = false;
      const lockKey = `smm:lock:bachs:${transaction.id}`;
      if (redis) {
        lockAcquired = await redis.set(lockKey, 'locked', { nx: true, ex: 25 });
        if (!lockAcquired) {
          console.log('[Bachs Webhook] Concurrent processing in progress, returning 200');
          return res.status(200).json({ received: true, status: 'locked' });
        }
      }

      try {
        // 5. Credit user balance atomically via RPC
        const { data: approvalResult, error: rpcError } = await supabase.rpc(
          'approve_deposit_transaction_universal_v2',
          {
            p_transaction_id: transaction.id,
            p_payment_method: 'bachs',
            p_payment_status: 'succeeded',
            p_payment_reference: checkoutId || internalReference,
            p_actual_amount: transaction.amount, // Credit exact recorded deposit amount
            p_provider_event_id: chargeId,
            p_admin_id: null
          }
        );

        if (rpcError) {
          console.error('[Bachs Webhook] RPC approval error:', rpcError);
          return res.status(500).json({ error: 'DB credit error: ' + rpcError.message });
        }

        await logUserAction({
          userId: transaction.user_id,
          action: 'BACHS_WEBHOOK_PROCESSED',
          details: {
            transaction_id: transaction.id,
            event_id: eventId,
            event_type: eventType,
            checkout_id: checkoutId,
            charge_id: chargeId,
            amount: transaction.amount
          }
        });

        console.log(`[Bachs Webhook] Successfully credited deposit ${transaction.id} for user ${transaction.user_id}`);
        return res.status(200).json({ received: true, status: 'approved' });
      } finally {
        if (redis && lockAcquired) {
          await redis.del(lockKey).catch(() => {});
        }
      }
    } else if (
      eventType === 'collection.failed' ||
      eventType === 'charge.failed' ||
      eventType === 'checkout.session.expired'
    ) {
      const checkoutId = obj.checkout_session_id || obj.checkout_id || obj.id;
      const metadata = obj.metadata || {};
      const transactionId = metadata.transaction_id;

      if (transactionId || checkoutId) {
        let query = supabase.from('transactions').update({
          status: 'failed',
          bachs_status: eventType
        })
        .eq('deposit_method', 'bachs')
        .eq('status', 'pending');

        if (transactionId) {
          query = query.eq('id', transactionId);
        } else {
          query = query.eq('bachs_checkout_id', checkoutId);
        }

        await query;
      }

      return res.status(200).json({ received: true, status: 'marked_failed' });
    }

    // Default 200 response for any other Bachs events
    return res.status(200).json({ received: true });
  } catch (error) {
    console.error('[Bachs Webhook] Internal Server Error:', error);
    return res.status(500).json({ error: error.message });
  }
}
