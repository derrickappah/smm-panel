import { verifyAuth, getUserRole, getServiceRoleClient } from './utils/auth.js';
import { setCorsHeaders } from './utils/corsHeaders.js';
import { getBachsConfig } from './utils/bachsConfig.js';
import { redis } from './utils/redisClient.js';
import { logUserAction } from './utils/activityLogger.js';

export default async function handler(req, res) {
  setCorsHeaders(req, res);

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  try {
    let authUser, userSupabase;
    try {
      const authResult = await verifyAuth(req);
      authUser = authResult.user;
      userSupabase = authResult.supabase;
    } catch (authError) {
      return res.status(401).json({
        error: 'Authentication required',
        message: authError.message
      });
    }

    const { checkout_id, reference, transaction_id } = req.body;

    if (!checkout_id && !reference && !transaction_id) {
      return res.status(400).json({ error: 'Missing checkout_id, reference or transaction_id parameter' });
    }

    const supabase = getServiceRoleClient();

    // 1. Locate the transaction in the database
    let query = supabase.from('transactions').select('*, profiles!transactions_user_id_fkey(balance)');
    if (checkout_id) {
      query = query.eq('bachs_checkout_id', checkout_id);
    } else if (reference) {
      query = query.eq('bachs_reference', reference);
    } else if (transaction_id) {
      query = query.eq('id', transaction_id);
    }

    const { data: transaction, error: txError } = await query.maybeSingle();

    if (txError || !transaction) {
      console.warn('[Bachs Verify] Transaction not found:', { checkout_id, reference, transaction_id });
      return res.status(404).json({ error: 'Transaction not found' });
    }

    // Verify transaction ownership (or admin role) before leaking details or crediting
    if (transaction.user_id !== authUser.id) {
      const userRole = await getUserRole(authUser, userSupabase);
      const isAdmin = userRole === 'admin' || userRole === 'superadmin';
      if (!isAdmin) {
        return res.status(403).json({
          error: 'Access denied: You can only verify your own transactions'
        });
      }
    }

    // 2. Idempotency: If already approved, return success immediately
    if (transaction.status === 'approved' || transaction.status === 'completed') {
      return res.status(200).json({
        success: true,
        status: 'approved',
        message: 'Deposit already verified and credited',
        transaction_id: transaction.id,
        amount: transaction.amount,
        balance: transaction.profiles?.balance || null
      });
    }

    // 3. Concurrency Lock via Redis (if available)
    let lockAcquired = false;
    const lockKey = `smm:lock:bachs:${transaction.id}`;

    if (redis) {
      lockAcquired = await redis.set(lockKey, 'locked', { nx: true, ex: 15 });
      if (!lockAcquired) {
        await new Promise((resolve) => setTimeout(resolve, 1500));

        const { data: latestTx } = await supabase
          .from('transactions')
          .select('id, status, amount, user_id, profiles!transactions_user_id_fkey(balance)')
          .eq('id', transaction.id)
          .maybeSingle();

        if (latestTx && (latestTx.status === 'approved' || latestTx.status === 'completed')) {
          return res.status(200).json({
            success: true,
            status: 'approved',
            message: 'Payment approved and balance credited successfully!',
            transaction_id: latestTx.id,
            amount: latestTx.amount,
            balance: latestTx.profiles?.balance || null
          });
        }

        return res.status(200).json({
          success: false,
          status: 'pending',
          message: 'Verification is currently in progress. Please wait a moment...'
        });
      }
    }

    try {
      // 4. Query Bachs API for session status
      const config = await getBachsConfig(supabase);
      const verifyCheckoutId = checkout_id || transaction.bachs_checkout_id;

      if (!verifyCheckoutId) {
        return res.status(400).json({ error: 'Bachs checkout session ID is missing' });
      }

      const sessionUrl = `${config.baseUrl}/v1/checkout-sessions/${verifyCheckoutId}`;
      console.log('[Bachs Verify] Fetching session from Bachs:', sessionUrl);

      const bachsRes = await fetch(sessionUrl, {
        method: 'GET',
        headers: {
          'Authorization': `Bearer ${config.secretKey}`,
          'Accept': 'application/json'
        }
      });

      const responseText = await bachsRes.text();
      let sessionData;
      try {
        sessionData = JSON.parse(responseText);
      } catch (parseErr) {
        console.error('[Bachs Verify] Invalid JSON from Bachs:', responseText);
        return res.status(502).json({ error: 'Failed to parse response from Bachs API' });
      }

      console.log('[Bachs Verify] Bachs session status:', sessionData.status, 'payment_status:', sessionData.payment_status);

      const sessionStatus = (sessionData.status || '').toLowerCase();
      const paymentStatus = (sessionData.payment_status || '').toLowerCase();
      const isPaid = sessionStatus === 'complete' || sessionStatus === 'completed' || paymentStatus === 'paid' || sessionStatus === 'succeeded';
      
      const sessionCheckoutId = sessionData.checkout_id || sessionData.id || verifyCheckoutId;
      const chargeId = sessionData.charge?.payment_id || sessionData.charge_id || sessionData.payment_intent || sessionCheckoutId;

      if (isPaid) {
        // 5. Approve transaction & credit user balance atomically via RPC
        const { data: approvalResult, error: rpcError } = await supabase.rpc(
          'approve_deposit_transaction_universal_v2',
          {
            p_transaction_id: transaction.id,
            p_payment_method: 'bachs',
            p_payment_status: 'succeeded',
            p_payment_reference: verifyCheckoutId,
            p_actual_amount: transaction.amount,
            p_provider_event_id: chargeId,
            p_admin_id: null
          }
        );

        if (rpcError) {
          console.error('[Bachs Verify] RPC Approval error:', rpcError);
          return res.status(500).json({ error: 'Failed to credit account: ' + rpcError.message });
        }

        await logUserAction({
          userId: transaction.user_id,
          action: 'BACHS_DEPOSIT_VERIFIED',
          details: {
            transaction_id: transaction.id,
            reference: transaction.bachs_reference,
            amount: transaction.amount,
            checkout_id: verifyCheckoutId,
            charge_id: chargeId
          }
        });

        return res.status(200).json({
          success: true,
          status: 'approved',
          message: 'Payment approved and balance credited successfully!',
          transaction_id: transaction.id,
          amount: transaction.amount,
          details: approvalResult
        });
      } else if (sessionStatus === 'open' || sessionStatus === 'pending' || sessionStatus === 'processing') {
        await supabase
          .from('transactions')
          .update({
            bachs_status: 'pending'
          })
          .eq('id', transaction.id);

        return res.status(200).json({
          success: false,
          status: 'pending',
          message: 'Your payment is being confirmed. Your balance will update automatically once processed.'
        });
      } else if (sessionStatus === 'expired' || sessionStatus === 'cancelled' || sessionStatus === 'failed') {
        await supabase
          .from('transactions')
          .update({
            status: 'failed',
            bachs_status: `Failed: ${sessionStatus}`
          })
          .eq('id', transaction.id);

        return res.status(200).json({
          success: false,
          status: 'failed',
          message: `Payment not approved: Session is ${sessionStatus}`
        });
      } else {
        return res.status(200).json({
          success: false,
          status: 'pending',
          message: 'Payment verification status: ' + (sessionStatus || 'processing')
        });
      }
    } finally {
      if (redis && lockAcquired) {
        await redis.del(lockKey).catch(() => {});
      }
    }
  } catch (error) {
    console.error('[Bachs Verify] Internal Server Error:', error);
    return res.status(500).json({
      error: 'An unexpected error occurred during payment verification.'
    });
  }
}
