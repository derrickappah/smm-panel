/**
 * Moolre Web Payment Callback Handler
 * 
 * This function handles server-to-server callbacks from Moolre Web after payment completion.
 * It verifies the payment and automatically updates the transaction status and user balance.
 * 
 * Environment Variables Required:
 * - MOOLRE_API_USER: Your Moolre username
 * - MOOLRE_API_PUBKEY: Your Moolre public API key
 * - MOOLRE_ACCOUNT_NUMBER: Your Moolre account number
 * - SUPABASE_URL: Your Supabase project URL
 * - SUPABASE_SERVICE_ROLE_KEY: Your Supabase service role key (for server-side operations)
 * 
 * Callback URL to configure in Moolre Dashboard:
 * https://your-domain.com/api/moolre-web-callback
 */

import { createClient } from '@supabase/supabase-js';
import { setCorsHeaders } from './utils/corsHeaders.js';
import { logSecurityEvent } from './utils/activityLogger.js';

export default async function handler(req, res) {
  // Enable CORS
  setCorsHeaders(req, res);

  // Handle preflight requests
  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  // Allow both POST (webhook) and GET (redirect callback) requests
  if (req.method !== 'POST' && req.method !== 'GET') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  try {
    // Get reference from query params (GET), body (POST format 1), or Moolre Webhook payload format
    let reference = req.query.ref || req.query.reference || req.query.externalref;
    
    if (!reference && req.body) {
      const payloadData = req.body.data || req.body;
      reference = payloadData.externalref || payloadData.ref || payloadData.reference || req.body.ref || req.body.reference;
    }

    if (!reference) {
      console.error('Missing reference in callback');
      return res.status(400).json({
        error: 'Missing required field: reference'
      });
    }

    // Defensive validation: ensure reference is clean alphanumeric string
    if (typeof reference !== 'string' || !/^[a-zA-Z0-9_\-\.]{5,120}$/.test(reference)) {
      return res.status(400).json({
        error: 'Invalid reference format'
      });
    }

    const SUPABASE_URL = process.env.SUPABASE_URL || process.env.REACT_APP_SUPABASE_URL;
    const SUPABASE_SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;

    if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY) {
      console.error('Supabase credentials not configured');
      return res.status(500).json({
        error: 'Server configuration error'
      });
    }

    const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, {
      auth: {
        autoRefreshToken: false,
        persistSession: false
      }
    });

    console.log('[MOOLRE WEB CALLBACK] Received callback for reference:', reference, {
      method: req.method,
      query: req.query,
      body: req.body,
      headers: {
        'content-type': req.headers['content-type'],
        'user-agent': req.headers['user-agent']
      }
    });

    // Get Moolre credentials
    const moolreApiUser = process.env.MOOLRE_API_USER;
    const moolreApiPubkey = process.env.MOOLRE_API_PUBKEY;
    const moolreAccountNumber = process.env.MOOLRE_ACCOUNT_NUMBER;

    if (!moolreApiUser || !moolreApiPubkey || !moolreAccountNumber) {
      console.error('[MOOLRE WEB CALLBACK] Moolre credentials not configured');
      return res.status(500).json({
        error: 'Moolre is not configured on the server'
      });
    }

    // Verify payment directly with Moolre API (with 1 retry on transient network error)
    let moolreResponse;
    const moolreReqOptions = {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-API-USER': moolreApiUser,
        'X-API-PUBKEY': moolreApiPubkey
      },
      body: JSON.stringify({
        type: 1,
        idtype: 1, // 1 = Unique externalref, 2 = Moolre Generated ID
        id: reference, // The externalref to check
        accountnumber: moolreAccountNumber
      })
    };

    try {
      moolreResponse = await fetch('https://api.moolre.com/open/transact/status', moolreReqOptions);
    } catch (firstErr) {
      await new Promise(r => setTimeout(r, 800));
      moolreResponse = await fetch('https://api.moolre.com/open/transact/status', moolreReqOptions);
    }

    const moolreData = await moolreResponse.json();

    console.log('[MOOLRE WEB CALLBACK] Moolre API response:', {
      status: moolreResponse.status,
      ok: moolreResponse.ok,
      response: moolreData,
      hasData: !!moolreData.data,
      txstatus: moolreData.data?.txstatus,
      amount: moolreData.data?.amount,
      externalref: moolreData.data?.externalref
    });

    if (!moolreResponse.ok || moolreData.status === 0) {
      console.error('[MOOLRE WEB CALLBACK] Moolre verification error:', moolreData);
      return res.status(moolreResponse.status || 500).json({
        error: moolreData.message || 'Failed to verify Moolre payment',
        code: moolreData.code
      });
    }

    // Extract transaction status
    // txstatus: 1=Success, 0=Pending, 2=Failed
    const txstatus_val = moolreData.data?.txstatus;
    let paymentStatus = 'pending';
    if (txstatus_val === 1) {
      paymentStatus = 'success';
    } else if (txstatus_val === 2) {
      paymentStatus = 'failed';
    }

    const verifyData = {
      success: true,
      status: paymentStatus,
      txstatus: txstatus_val,
      data: moolreData.data,
      code: moolreData.code,
      message: moolreData.message,
      reference: moolreData.data?.externalref || reference
    };

    // Find transaction by reference
    console.log('[MOOLRE WEB CALLBACK] Looking for transaction with reference:', reference);
    const { data: transactions, error: txError } = await supabase
      .from('transactions')
      .select('id, user_id, type, amount, status, deposit_method, moolre_reference, moolre_id, moolre_status, created_at')
      .eq('moolre_reference', reference)
      .order('created_at', { ascending: false })
      .limit(1);

    console.log('[MOOLRE WEB CALLBACK] Transaction lookup result:', {
      reference,
      found: transactions && transactions.length > 0,
      transactionCount: transactions ? transactions.length : 0,
      error: txError,
      transaction: transactions && transactions.length > 0 ? {
        id: transactions[0].id,
        amount: transactions[0].amount,
        status: transactions[0].status,
        deposit_method: transactions[0].deposit_method,
        moolre_reference: transactions[0].moolre_reference
      } : null
    });

    if (txError || !transactions || transactions.length === 0) {
      console.error('[MOOLRE WEB CALLBACK] Transaction not found for reference:', reference);
      return res.status(404).json({
        error: 'Transaction not found',
        reference: reference
      });
    }

    const transaction = transactions[0];

    // Check payment status (paymentStatus already declared above, reuse verifyData.status)
    const currentPaymentStatus = verifyData.status;
    const txstatus_check = verifyData.txstatus; // 1=Success, 0=Pending, 2=Failed
    const isSuccessful = currentPaymentStatus === 'success' || txstatus_check === 1;
    const isFailed = currentPaymentStatus === 'failed' || txstatus_check === 2;

    console.log('[MOOLRE WEB CALLBACK] Payment status:', {
      reference,
      transactionId: transaction.id,
      paymentStatus: currentPaymentStatus,
      txstatus: txstatus_check,
      isSuccessful,
      isFailed,
      currentStatus: transaction.status
    });

    // Extract moolre_id (transactionid) from Moolre API response
    const moolreId = moolreData.data?.id || moolreData.data?.transactionid || moolreData.data?.transaction_id;

    // Update moolre_id if available and not already set
    if (moolreId && !transaction.moolre_id) {
      await supabase
        .from('transactions')
        .update({ moolre_id: String(moolreId) })
        .eq('id', transaction.id);
      console.log('[MOOLRE WEB CALLBACK] Updated moolre_id:', moolreId);
    }

    // Handle successful payment
    if (isSuccessful && transaction.status !== 'approved') {
      console.log('[MOOLRE WEB CALLBACK] Processing successful payment for transaction:', transaction.id);

      // CRITICAL SECURITY: Validate that the Moolre amount matches the stored transaction amount
      // This prevents client-side amount manipulation attacks
      const moolreAmount = parseFloat(moolreData.data?.amount || 0);
      const storedAmount = parseFloat(transaction.amount || 0);

      console.log(`MOOLRE AMOUNT VALIDATION DEBUG for transaction ${transaction.id}:`, {
        moolre_response_amount: moolreData.data?.amount,
        parsed_moolre_amount: moolreAmount,
        stored_amount: storedAmount,
        difference: Math.abs(moolreAmount - storedAmount),
        reference: reference,
        transaction_status: transaction.status
      });

      if (moolreAmount > 0) {
        // ROOT CAUSE FIX: Adaptive tolerance for Moolre amounts
        let tolerance;
        if (storedAmount < 1.00) {
          tolerance = 0.01; // 1 pesewa for small amounts
        } else if (storedAmount < 10.00) {
          tolerance = 0.05; // 5 pesewas for medium amounts
        } else {
          tolerance = Math.max(0.10, storedAmount * 0.01); // 1% or 10 pesewas minimum
        }

        const difference = Math.abs(moolreAmount - storedAmount);
        const amountsMatch = difference <= tolerance;
        const isSignificantMismatch = difference > 1.00;

        console.log(`MOOLRE ADAPTIVE VALIDATION for transaction ${transaction.id}:`, {
          stored_amount_ghs: storedAmount,
          moolre_amount_ghs: moolreAmount,
          difference_ghs: difference,
          adaptive_tolerance_ghs: tolerance,
          amounts_match: amountsMatch,
          significant_mismatch: isSignificantMismatch
        });

        if (!amountsMatch) {
          console.error(`SECURITY ALERT: Amount mismatch detected for transaction ${transaction.id}:`, {
            stored_amount_ghs: storedAmount,
            moolre_amount_ghs: moolreAmount,
            difference_ghs: difference,
            adaptive_tolerance_ghs: tolerance,
            reference: reference,
            user_id: transaction.user_id,
            timestamp: new Date().toISOString()
          });

          // Log security event to dispatch real-time alert email to admins
          await logSecurityEvent({
            user_id: transaction.user_id,
            action_type: 'PAYMENT_AMOUNT_MISMATCH',
            entity_type: 'transaction',
            entity_id: transaction.id,
            description: `Payment amount mismatch on Moolre: Paid ₵${moolreAmount}, Expected ₵${storedAmount}`,
            metadata: {
              transaction_id: transaction.id,
              provider: 'moolre_web',
              reference: reference,
              expected_amount: `₵${storedAmount}`,
              paid_amount: `₵${moolreAmount}`,
              difference: `₵${difference.toFixed(2)}`,
              user_id: transaction.user_id,
              moolre_id: moolreId
            },
            severity: 'critical',
            req
          }).catch(err => console.warn('Failed to log security event in moolre-web-callback:', err.message));

          // LOG CRITICAL EVENT
          await supabase.rpc('log_system_event', {
            p_type: 'payment_amount_mismatch',
            p_severity: 'critical',
            p_source: 'moolre-web-callback',
            p_description: `Amount mismatch for transaction ${transaction.id}. Paid: ${moolreAmount}, Stored: ${storedAmount}`,
            p_metadata: {
              transaction_id: transaction.id,
              user_id: transaction.user_id,
              paid_amount: moolreAmount,
              stored_amount: storedAmount,
              reference: reference,
              moolre_id: moolreId
            },
            p_entity_type: 'transaction',
            p_entity_id: transaction.id
          });

          console.warn(`SECURITY: Transaction ${transaction.id} rejected due to amount mismatch. User ${transaction.user_id} may have attempted client-side manipulation.`);
          return res.status(400).json({
            error: 'Amount mismatch detected',
            message: 'The payment amount does not match the transaction amount.'
          });
        }

        console.log(`Moolre amount verification successful: ${moolreAmount} GHS matches stored amount for transaction ${transaction.id}`);
      }

      // Use atomic database function to approve transaction and update balance
      // This prevents race conditions and ensures consistency
      const { data: result, error: rpcError } = await supabase.rpc('approve_deposit_transaction_universal_v2', {
        p_transaction_id: transaction.id,
        p_payment_method: 'moolre_web',
        p_payment_status: 'success',
        p_payment_reference: reference,
        p_actual_amount: moolreAmount, // Credit the EXACT amount paid to Moolre
        p_provider_event_id: moolreId ? String(moolreId) : null
      });

      if (rpcError) {
        console.error('[MOOLRE WEB CALLBACK] Database function error:', rpcError);
        return res.status(500).json({
          error: 'Payment verified but failed to approve transaction',
          details: rpcError.message || rpcError.code
        });
      }

      const approvalResult = result && result.length > 0 ? result[0] : null;

      if (!approvalResult) {
        console.error('[MOOLRE WEB CALLBACK] Database function returned no result');
        return res.status(500).json({
          error: 'Payment verified but database function returned no result'
        });
      }

      if (!approvalResult.success) {
        // Check if already approved (idempotent)
        if (approvalResult.message && approvalResult.message.includes('already approved')) {
          console.log('[MOOLRE WEB CALLBACK] Transaction already approved');
          return res.status(200).json({
            success: true,
            message: 'Payment already processed',
            transactionId: transaction.id,
            status: 'approved'
          });
        } else {
          console.error('[MOOLRE WEB CALLBACK] Approval failed:', approvalResult.message);
          return res.status(500).json({
            error: `Transaction approval failed: ${approvalResult.message}`
          });
        }
      }

      console.log('[MOOLRE WEB CALLBACK] Successfully processed payment:', {
        transactionId: transaction.id,
        userId: transaction.user_id,
        amount: transaction.amount,
        oldBalance: approvalResult.old_balance,
        newBalance: approvalResult.new_balance
      });

      // Return success response
      return res.status(200).json({
        success: true,
        message: 'Payment processed successfully',
        transactionId: transaction.id,
        status: 'approved',
        oldBalance: approvalResult.old_balance,
        newBalance: approvalResult.new_balance
      });
    }

    // Handle failed payment
    if (isFailed && transaction.status !== 'rejected') {
      console.log('[MOOLRE WEB CALLBACK] Processing failed payment for transaction:', transaction.id);

      // Extract moolre_id for failed payments too
      const moolreId = moolreData.data?.id || moolreData.data?.transactionid || moolreData.data?.transaction_id;
      const updateData = {
        status: 'rejected',
        moolre_status: 'failed',
        moolre_reference: reference
      };
      if (moolreId && !transaction.moolre_id) {
        updateData.moolre_id = String(moolreId);
      }

      // First attempt with pending check
      let { error: updateError } = await supabase
        .from('transactions')
        .update(updateData)
        .eq('id', transaction.id)
        .eq('status', 'pending');

      // If that fails, retry without pending check (only if still pending)
      if (updateError && (updateError.code === 'PGRST116' || updateError.message?.includes('No rows'))) {
        const { data: currentTx } = await supabase
          .from('transactions')
          .select('status')
          .eq('id', transaction.id)
          .single();

        if (currentTx?.status === 'pending') {
          const moolreId = moolreData.data?.id || moolreData.data?.transactionid || moolreData.data?.transaction_id;
          const retryUpdateData = {
            status: 'rejected',
            moolre_status: 'failed',
            moolre_reference: reference
          };
          if (moolreId && !transaction.moolre_id) {
            retryUpdateData.moolre_id = String(moolreId);
          }

          const { error: retryError } = await supabase
            .from('transactions')
            .update(retryUpdateData)
            .eq('id', transaction.id);

          if (retryError) {
            updateError = retryError;
          } else {
            updateError = null;
          }
        }
      }

      if (updateError) {
        console.error('[MOOLRE WEB CALLBACK] Error updating failed transaction:', updateError);
      }

      return res.status(200).json({
        success: true,
        message: 'Payment failure recorded',
        transactionId: transaction.id,
        status: 'rejected'
      });
    }

    // Payment is still pending or already processed
    return res.status(200).json({
      success: true,
      message: 'Payment status checked',
      transactionId: transaction.id,
      status: transaction.status
    });

  } catch (error) {
    console.error('[MOOLRE WEB CALLBACK] Error processing callback:', error);
    // Return 200 to prevent Moolre from retrying if it's a transient error
    return res.status(200).json({
      received: true,
      error: error.message
    });
  }
}
