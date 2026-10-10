import { createClient } from '@supabase/supabase-js';
import { verifyTransactionOwner } from './utils/auth.js';
import { logAdminAction, logSecurityEvent } from './utils/activityLogger.js';
import { redis } from './utils/redisClient.js';
import { setCorsHeaders } from './utils/corsHeaders.js';

export default async function handler(req, res) {
  // Enable CORS
  setCorsHeaders(req, res);

  // Handle preflight requests
  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  // Only allow POST requests
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  try {
    const { transaction_id, payment_method, payment_status, payment_reference } = req.body;

    // Validate transaction_id first before authentication
    if (!transaction_id) {
      return res.status(400).json({
        error: 'Missing required field: transaction_id',
        transaction_id: null,
        payment_method: payment_method || null,
        payment_reference: payment_reference || null
      });
    }

    // Validate UUID format
    const uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    if (!uuidRegex.test(transaction_id)) {
      return res.status(400).json({
        error: 'Invalid transaction_id format. Must be a valid UUID.',
        transaction_id: transaction_id,
        payment_method: payment_method || null,
        payment_reference: payment_reference || null
      });
    }

    // Atomic Redis Idempotency Lock (30s)
    if (redis) {
      const lockKey = `smm:lock:deposit:${transaction_id}`;
      const acquired = await redis.set(lockKey, 'locked', { nx: true, ex: 30 });
      if (!acquired) {
        return res.status(409).json({
          error: 'Deposit approval for this transaction is currently being processed. Please wait.',
          transaction_id
        });
      }
    }

    // Authenticate user and verify transaction ownership (users can approve their own, admins can approve any)
    let transaction;
    let isAdmin;
    let user;
    try {
      const authResult = await verifyTransactionOwner(req, transaction_id);
      transaction = authResult.transaction;
      isAdmin = authResult.isAdmin;
      user = authResult.user;
    } catch (authError) {
      // Log failed authentication attempt
      await logSecurityEvent({
        action_type: 'UNAUTHORIZED_DEPOSIT_APPROVAL',
        description: `Unauthorized deposit approval attempt: ${authError.message}`,
        metadata: {
          transaction_id,
          payment_method: payment_method || null,
          error: authError.message
        },
        req
      });
      
      // Handle authentication errors
      if (authError.message === 'Missing or invalid authorization header' ||
        authError.message === 'Missing authentication token' ||
        authError.message === 'Invalid or expired token' ||
        authError.message === 'Invalid or expired authentication token' ||
        authError.message?.toLowerCase().includes('token') ||
        authError.message?.toLowerCase().includes('authentication') ||
        authError.message?.toLowerCase().includes('session')) {
        return res.status(401).json({
          error: 'Authentication required',
          message: authError.message
        });
      }
      
      // Handle authorization errors
      if (authError.message.includes('Access denied') || 
          authError.message === 'Admin access required' ||
          authError.message === 'Transaction not found') {
        return res.status(403).json({
          error: authError.message,
          transaction_id: transaction_id
        });
      }
      
      throw authError;
    }

    // Additional check: Only allow approval of pending deposits
    if (transaction.type !== 'deposit') {
      return res.status(400).json({
        error: 'Transaction is not a deposit',
        transaction_id: transaction_id,
        payment_method: payment_method || null,
        payment_reference: payment_reference || null
      });
    }

    // Only admins can approve deposits - users cannot approve their own deposits
    if (!isAdmin) {
      await logSecurityEvent({
        action_type: 'UNAUTHORIZED_DEPOSIT_APPROVAL',
        description: `Non-admin user (${user?.email || user?.id}) attempted to approve deposit transaction ${transaction_id}`,
        metadata: {
          transaction_id,
          user_id: user?.id,
          user_email: user?.email,
          payment_method: payment_method || null
        },
        req
      });

      return res.status(403).json({
        error: 'Admin access required to approve deposits',
        message: 'Users cannot approve their own deposits. Please contact support if you believe this is an error.',
        transaction_id: transaction_id,
        payment_method: payment_method || null,
        payment_reference: payment_reference || null
      });
    }

    // Additional check: Allow approval of pending or expired deposits
    if (transaction.status !== 'pending' && transaction.status !== 'expired') {
      return res.status(400).json({
        error: 'Can only approve pending or expired deposits',
        current_status: transaction.status,
        transaction_id: transaction_id,
        payment_method: payment_method || null,
        payment_reference: payment_reference || null
      });
    }

    // Validate payment method
    const validPaymentMethods = ['paystack', 'korapay', 'moolre', 'moolre_web', 'manual', 'momo', 'hubtel', 'expresspay', 'bachs'];
    const method = payment_method || 'paystack';
    if (!validPaymentMethods.includes(method)) {
      return res.status(400).json({
        error: `Invalid payment_method. Must be one of: ${validPaymentMethods.join(', ')}`,
        transaction_id: transaction_id,
        payment_method: payment_method || null,
        payment_reference: payment_reference || null
      });
    }

    // Get Supabase credentials
    const supabaseUrl = process.env.SUPABASE_URL;
    const supabaseServiceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

    if (!supabaseUrl || !supabaseServiceKey) {
      console.error('Supabase credentials not configured');
      return res.status(500).json({
        error: 'Server configuration error. Please contact support.',
        transaction_id: transaction_id,
        payment_method: method,
        payment_reference: payment_reference || null
      });
    }

    // Create Supabase client with service role key
    const supabase = createClient(supabaseUrl, supabaseServiceKey, {
      auth: {
        autoRefreshToken: false,
        persistSession: false
      }
    });

    // Check if payment method is enabled in app_settings (unless user is admin)
    if (!isAdmin) {
      const { data: settingData } = await supabase
        .from('app_settings')
        .select('value')
        .eq('key', `payment_method_${method}_enabled`)
        .maybeSingle();

      if (settingData && settingData.value === 'false') {
        return res.status(400).json({
          error: `Payment method '${method}' is currently disabled.`,
          transaction_id: transaction_id,
          payment_method: method
        });
      }
    }

    // Call the universal atomic database function (v2 hardened)
    const status = payment_status || 'success';
    const { data: result, error: rpcError } = await supabase.rpc('approve_deposit_transaction_universal_v2', {
      p_transaction_id: transaction_id,
      p_payment_method: method,
      p_payment_status: status,
      p_payment_reference: payment_reference || null
    });

    if (rpcError) {
      console.error('Database function error:', rpcError);
      return res.status(500).json({
        error: 'Failed to approve transaction',
        details: rpcError.message || rpcError.code,
        transaction_id: transaction_id,
        payment_method: method,
        payment_reference: payment_reference || null
      });
    }

    // The function returns an array with one row
    const approvalResult = result && result.length > 0 ? result[0] : null;

    if (!approvalResult) {
      return res.status(500).json({
        error: 'Database function returned no result',
        transaction_id: transaction_id,
        payment_method: method,
        payment_reference: payment_reference || null
      });
    }

    // Check if approval was successful
    if (!approvalResult.success) {
      return res.status(400).json({
        error: approvalResult.message || 'Transaction approval failed',
        success: false,
        message: approvalResult.message,
        old_status: approvalResult.old_status,
        new_status: approvalResult.new_status,
        transaction_id: transaction_id,
        payment_method: method,
        payment_reference: payment_reference || null
      });
    }

    // Log successful deposit approval
    await logAdminAction({
      user_id: user.id,
      action_type: isAdmin ? 'deposit_approved_admin' : 'deposit_approved_user',
      entity_type: 'transaction',
      entity_id: transaction_id,
      description: `Deposit ${approvalResult.new_status === 'approved' ? 'approved' : 'updated'} via ${method}`,
      metadata: {
        transaction_id,
        payment_method: method,
        payment_status: status,
        payment_reference: payment_reference || null,
        old_status: approvalResult.old_status,
        new_status: approvalResult.new_status,
        old_balance: approvalResult.old_balance,
        new_balance: approvalResult.new_balance,
        amount: transaction.amount,
        is_admin: isAdmin
      },
      req
    });

    // Success
    return res.status(200).json({
      success: true,
      message: approvalResult.message,
      old_status: approvalResult.old_status,
      new_status: approvalResult.new_status,
      old_balance: approvalResult.old_balance,
      new_balance: approvalResult.new_balance,
      transaction_id: transaction_id,
      payment_method: method,
      payment_reference: payment_reference || null
    });

  } catch (error) {
    console.error('Error in approve-deposit-universal:', error);
    return res.status(500).json({
      error: error.message || 'Internal server error',
      transaction_id: req.body?.transaction_id || null,
      payment_method: req.body?.payment_method || null,
      payment_reference: req.body?.payment_reference || null
    });
  }
}

