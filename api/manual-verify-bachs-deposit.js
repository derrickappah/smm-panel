import { verifyAdmin, getServiceRoleClient } from './utils/auth.js';
import { logSecurityEvent } from './utils/activityLogger.js';
import { setCorsHeaders } from './utils/corsHeaders.js';
import { getBachsConfig } from './utils/bachsConfig.js';

export default async function handler(req, res) {
  setCorsHeaders(req, res);

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  try {
    let adminUser;
    try {
      const authResult = await verifyAdmin(req);
      adminUser = authResult.user;
    } catch (authError) {
      await logSecurityEvent({
        action_type: 'manual_verification_failed',
        description: `Failed Bachs manual verification attempt: ${authError.message}`,
        metadata: {
          transactionId: req.body?.transactionId || null,
          checkoutId: req.body?.checkoutId || null,
          error: authError.message
        },
        req
      });

      return res.status(401).json({
        error: 'Admin authentication required',
        message: authError.message
      });
    }

    const { transactionId, checkoutId } = req.body;
    if (!transactionId && !checkoutId) {
      return res.status(400).json({ error: 'Missing transactionId or checkoutId' });
    }

    const supabase = getServiceRoleClient();

    let txQuery = supabase.from('transactions').select('*');
    if (transactionId) {
      txQuery = txQuery.eq('id', transactionId);
    } else {
      txQuery = txQuery.eq('bachs_checkout_id', checkoutId);
    }

    const { data: transaction, error: txError } = await txQuery.maybeSingle();

    if (txError || !transaction) {
      return res.status(404).json({ error: 'Transaction not found' });
    }

    if (transaction.status === 'approved') {
      return res.status(200).json({
        success: true,
        status: 'approved',
        message: 'Deposit already approved',
        transaction
      });
    }

    const config = await getBachsConfig(supabase);
    const verifyCheckoutId = checkoutId || transaction.bachs_checkout_id;

    if (!verifyCheckoutId) {
      return res.status(400).json({
        error: 'No Bachs checkout ID found on this transaction. Please provide one.'
      });
    }

    const sessionUrl = `${config.baseUrl}/v1/checkout-sessions/${verifyCheckoutId}`;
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
    } catch (e) {
      return res.status(502).json({ error: 'Invalid response from Bachs API' });
    }

    const sessionStatus = (sessionData.status || '').toLowerCase();
    const paymentStatus = (sessionData.payment_status || '').toLowerCase();
    const isPaid = sessionStatus === 'complete' || sessionStatus === 'completed' || paymentStatus === 'paid' || sessionStatus === 'succeeded';
    const chargeId = sessionData.charge_id || sessionData.payment_intent || sessionData.id;

    if (isPaid) {
      const { data: approvalResult, error: rpcError } = await supabase.rpc(
        'approve_deposit_transaction_universal_v2',
        {
          p_transaction_id: transaction.id,
          p_payment_method: 'bachs',
          p_payment_status: 'succeeded',
          p_payment_reference: verifyCheckoutId,
          p_actual_amount: transaction.amount,
          p_provider_event_id: chargeId,
          p_admin_id: adminUser.id
        }
      );

      if (rpcError) {
        return res.status(500).json({ error: 'Failed to credit account: ' + rpcError.message });
      }

      return res.status(200).json({
        success: true,
        status: 'approved',
        message: 'Bachs deposit verified and approved successfully',
        session: sessionData,
        approvalResult
      });
    } else {
      return res.status(200).json({
        success: false,
        status: sessionStatus,
        message: `Bachs session status is "${sessionStatus}" (payment status: "${paymentStatus}"). Not completed.`
      });
    }
  } catch (error) {
    console.error('[Manual Verify Bachs] Error:', error);
    return res.status(500).json({ error: error.message || 'Internal Server Error' });
  }
}
