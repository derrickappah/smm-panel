/**
 * Lightweight API endpoint to check transaction status
 * Optimized for frequent polling from frontend
 * 
 * This endpoint returns minimal data needed for polling:
 * - Transaction status
 * - Transaction amount
 * - User balance (if transaction is approved)
 * 
 * Environment Variables Required:
 * - SUPABASE_URL: Your Supabase project URL
 * - SUPABASE_SERVICE_ROLE_KEY: Your Supabase service role key (for server-side operations)
 * 
 * Query Parameters:
 * - transactionId: The transaction ID to check
 * 
 * Returns:
 * {
 *   status: 'pending' | 'approved' | 'rejected' | 'failed',
 *   amount: number,
 *   balance?: number (only if approved)
 * }
 */

import { verifyAuth, getServiceRoleClient } from './utils/auth.js';
import { setCorsHeaders } from './utils/corsHeaders.js';
import { rateLimit } from './middleware/rateLimit.js';

export default async function handler(req, res) {
  // Enable CORS
  setCorsHeaders(req, res);

  // Handle preflight requests
  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  // Only allow GET requests
  if (req.method !== 'GET') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  // Rate Limiting Protection (in-memory for read-only polling endpoint -> 0 Redis commands)
  const rateLimitResult = await rateLimit(req, res, null, { memoryOnly: true });
  if (rateLimitResult.blocked) {
    return res.status(429).json({ error: rateLimitResult.message });
  }

  // OPTIMIZATION: Enable Edge Caching
  // private: Cache for specific user only
  // s-maxage=5: Vercel's Edge (CDN) caches for 5 seconds
  // stale-while-revalidate=10: Serve stale content while revalidating in background
  res.setHeader('Cache-Control', 'private, s-maxage=5, stale-while-revalidate=10');

  try {
    // Authenticate user - Optimized auth.js now uses local verification (0 DB calls)
    let user;
    let supabase; // Get the user-scoped client from verifyAuth
    try {
      const authResult = await verifyAuth(req);
      user = authResult.user;
      supabase = authResult.supabase; // Use this client which has the user context if needed
    } catch (authError) {
      return res.status(401).json({
        error: 'Authentication required',
        message: authError.message
      });
    }

    const { transactionId } = req.query;

    if (!transactionId) {
      return res.status(400).json({
        error: 'Missing required parameter: transactionId'
      });
    }

    // Validate UUID format
    const uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    if (!uuidRegex.test(transactionId)) {
      return res.status(400).json({
        error: 'Invalid transactionId format. Must be a valid UUID.',
        transactionId: transactionId
      });
    }

    const serviceClient = getServiceRoleClient();

    // Fetch transaction and balance in a single joined query
    const { data: transaction, error: transactionError } = await serviceClient
      .from('transactions')
      .select('id, status, amount, user_id, type, deposit_method, moolre_reference, moolre_status, created_at, profiles!transactions_user_id_fkey(balance)')
      .eq('id', transactionId)
      .single();

    if (transactionError || !transaction) {
      return res.status(404).json({
        error: 'Transaction not found',
        details: transactionError?.message
      });
    }

    // Verify transaction ownership
    if (transaction.user_id !== user.id) {
      return res.status(403).json({
        error: 'Access denied. You can only check your own transactions.',
        transaction_id: transactionId
      });
    }

    // Prepare response
    const response = {
      status: transaction.status,
      amount: transaction.amount,
      transactionId: transaction.id
    };

    // Return balance if status is approved (from joined profiles)
    if (transaction.status === 'approved' && transaction.profiles) {
      response.balance = parseFloat(transaction.profiles.balance || 0);
    }

    return res.status(200).json(response);
  } catch (error) {
    console.error('Error in check-transaction-status:', error);
    return res.status(500).json({
      error: 'Failed to check transaction status',
      message: error.message
    });
  }
}
