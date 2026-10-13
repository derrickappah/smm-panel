/**
 * Authentication and Authorization Utilities
 * 
 * Provides helper functions for verifying Supabase JWT tokens and checking user permissions
 * in API endpoints.
 */

import { createClient } from '@supabase/supabase-js';
import jwt from 'jsonwebtoken';
import { getCached, setCached } from './redisClient.js';

/**
 * Verify Supabase JWT token from request and return authenticated user
 * Optimized to perform local verification to save API calls
 * @param {Object} req - Request object
 * @returns {Object} - { user, supabase } or throws error
 */
export async function verifyAuth(req) {
  let token = null;
  const authHeader = req.headers.authorization;

  if (authHeader && authHeader.startsWith('Bearer ')) {
    token = authHeader.replace('Bearer ', '');
  }

  if (!token) {
    throw new Error('Missing or invalid authentication (no Bearer token provided in Authorization header)');
  }

  const supabaseUrl = process.env.SUPABASE_URL || process.env.REACT_APP_SUPABASE_URL;
  const supabaseAnonKey = process.env.SUPABASE_ANON_KEY || process.env.REACT_APP_SUPABASE_ANON_KEY;
  const jwtSecret = process.env.SUPABASE_JWT_SECRET;

  if (!supabaseUrl || !supabaseAnonKey) {
    throw new Error('Supabase credentials not configured');
  }

  const supabase = createClient(supabaseUrl, supabaseAnonKey, {
    global: { headers: { Authorization: `Bearer ${token}` } },
    auth: { autoRefreshToken: false, persistSession: false }
  });

  // Verify token
  let user = null;
  let tokenIat = null;
  if (jwtSecret) {
    try {
      const decoded = jwt.verify(token, jwtSecret, { algorithms: ['HS256'] });
      if (decoded && decoded.sub) {
        tokenIat = decoded.iat || null;
        user = {
          id: decoded.sub,
          email: decoded.email,
          role: decoded.role,
          app_metadata: decoded.app_metadata,
          user_metadata: decoded.user_metadata,
          aud: decoded.aud,
          created_at: decoded.created_at,
          iat: decoded.iat
        };
      }
    } catch (jwtError) {
      // Token invalid/expired locally
    }
  }

  if (!user) {
    const { data: { user: remoteUser }, error } = await supabase.auth.getUser(token);
    if (error || !remoteUser) {
      throw new Error('Invalid or expired authentication token');
    }
    user = remoteUser;
  }

  if (!user) {
    throw new Error('Invalid or expired token (and cookie fallback failed)');
  }

  // Session Revocation Check: Ensure tokens issued before session revocation are rejected
  const revokedAtCacheKey = `smm:user:${user.id}:sessions_revoked_at`;
  const sessionsRevokedAt = await getCached(revokedAtCacheKey);
  if (sessionsRevokedAt) {
    const revokedTimestamp = parseInt(sessionsRevokedAt, 10);
    const iat = tokenIat || user.iat || (jwt.decode(token)?.iat);
    if (iat && iat < revokedTimestamp) {
      throw new Error('Session has been revoked. Please log in again.');
    }
  }

  // Ban Check: Ensure banned users are immediately blocked even if their JWT is still valid locally
  const banCacheKey = `smm:user:${user.id}:banned`;
  let isBanned = await getCached(banCacheKey);

  if (isBanned === null || isBanned === undefined) {
    try {
      const adminClient = getServiceRoleClient();
      const { data: bannedEntry } = await adminClient
        .from('banned_users')
        .select('user_id, reason')
        .eq('user_id', user.id)
        .maybeSingle();

      if (bannedEntry) {
        isBanned = 'true';
        await setCached(banCacheKey, 'true', 900);
      } else {
        isBanned = 'false';
        // 15 min TTL: ban-user.js / unban-user.js overwrite this key immediately on ban/unban
        await setCached(banCacheKey, 'false', 900);
      }
    } catch (checkErr) {
      console.warn('Error checking ban status in verifyAuth:', checkErr.message);
    }
  }

  if (isBanned === true || isBanned === 'true') {
    throw new Error('Account suspended: Your account has been banned. Please contact support if you believe this is an error.');
  }

  // Device Ban Check: Ensure request device is not restricted
  try {
    const { enforceDeviceNotBanned } = await import('./deviceAuth.js');
    await enforceDeviceNotBanned(req, null, user.id);
  } catch (deviceErr) {
    if (deviceErr.code === 'DEVICE_RESTRICTED' || deviceErr.message?.includes('currently unavailable')) {
      throw new Error('Access to this service is currently unavailable.');
    }
    // Allow non-critical device resolution errors to not block valid user tokens unless strictly banned
    console.warn('Device verification notice in verifyAuth:', deviceErr.message);
  }

  // Enforce origin and referer check: only accept requests originating from the official website
  const reqOrigin = req.headers.origin;
  const reqReferer = req.headers.referer;

  const allowedOrigins = [
    'https://boostupgh.com',
    'https://www.boostupgh.com'
  ];

  const isDevEnvironment = process.env.NODE_ENV !== 'production' && process.env.VERCEL_ENV !== 'production';
  const isLocalHost = (url) => {
    if (!url || !isDevEnvironment) return false;
    return /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:[0-9]+)?(\/|$)/i.test(url);
  };

  const getUrlOrigin = (urlStr) => {
    if (!urlStr) return null;
    try {
      return new URL(urlStr).origin;
    } catch {
      return null;
    }
  };

  const parsedOrigin = getUrlOrigin(reqOrigin);
  const parsedRefererOrigin = getUrlOrigin(reqReferer);

  const hasValidOrigin = parsedOrigin && (allowedOrigins.includes(parsedOrigin) || isLocalHost(parsedOrigin));
  const hasValidReferer = parsedRefererOrigin && (allowedOrigins.includes(parsedRefererOrigin) || isLocalHost(parsedRefererOrigin));

  if (!hasValidOrigin && !hasValidReferer) {
    throw new Error('Access denied: Invalid request origin. Access is only permitted from the official web interface.');
  }

  return { user, supabase };
}

/**
/**
 * Get user role with 15-minute Redis caching (`smm:user:${user.id}:role`)
 * @param {Object} user - Authenticated user object
 * @param {Object} supabase - Supabase client
 * @returns {Promise<string>} - User role ('user', 'seller', 'admin', 'superadmin', etc.)
 */
export async function getUserRole(user, supabase) {
  if (!user?.id) return 'user';

  if (user?.app_metadata?.role === 'admin' || user?.app_metadata?.role === 'superadmin') {
    return user.app_metadata.role;
  }

  const cacheKey = `smm:user:${user.id}:role`;
  let userRole = await getCached(cacheKey);

  if (!userRole) {
    const client = supabase || getServiceRoleClient();
    const { data: profile } = await client
      .from('profiles')
      .select('role')
      .eq('id', user.id)
      .single();

    userRole = profile?.role;

    if (!userRole) {
      const { data: userRec } = await client
        .from('users')
        .select('role')
        .eq('id', user.id)
        .single();

      userRole = userRec?.role;
    }

    userRole = userRole || 'user';
    await setCached(cacheKey, userRole, 900);
  }

  return userRole;
}

/**
 * Verify user has admin role
 * @param {Object} req - Request object
 * @returns {Object} - { user, supabase, isAdmin } or throws error
 */
export async function verifyAdmin(req) {
  const { user, supabase } = await verifyAuth(req);

  const userRole = await getUserRole(user, supabase);
  const isAdmin = userRole === 'admin' || userRole === 'superadmin';

  if (!isAdmin) {
    throw new Error('Admin access required');
  }

  return { user, supabase, isAdmin };
}

/**
 * Verify user owns a transaction or is admin
 * @param {Object} req - Request object
 * @param {string} transactionId - Transaction UUID
 * @returns {Object} - { user, supabase, transaction, isAdmin } or throws error
 */
export async function verifyTransactionOwner(req, transactionId) {
  const { user, supabase } = await verifyAuth(req);

  // Get transaction first — if the user owns it, skip the profile/role check entirely
  const { data: transaction, error: txError } = await supabase
    .from('transactions')
    .select('*')
    .eq('id', transactionId)
    .single();

  if (txError || !transaction) {
    throw new Error('Transaction not found');
  }

  if (transaction.user_id === user.id) {
    return { user, supabase, transaction, isAdmin: false };
  }

  const userRole = await getUserRole(user, supabase);
  const isAdmin = userRole === 'admin' || userRole === 'superadmin';

  if (!isAdmin) {
    throw new Error('Access denied: You can only access your own transactions');
  }

  return { user, supabase, transaction, isAdmin };
}

/**
 * Get service role Supabase client (for admin operations)
 * @returns {Object} - Supabase client with service role
 */
export function getServiceRoleClient() {
  const supabaseUrl = process.env.SUPABASE_URL || process.env.REACT_APP_SUPABASE_URL;
  let supabaseKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

  if (!supabaseKey || supabaseKey.includes('PLACEHOLDER')) {
    throw new Error(
      'CRITICAL: SUPABASE_SERVICE_ROLE_KEY is not configured or is still a placeholder. ' +
      'Set it in your Vercel Environment Variables (Settings → Environment Variables). ' +
      'Get the key from your Supabase dashboard (Settings → API → service_role key).'
    );
  }

  if (!supabaseUrl) {
    throw new Error('SUPABASE_URL is not configured');
  }

  return createClient(supabaseUrl, supabaseKey, {
    auth: {
      autoRefreshToken: false,
      persistSession: false
    }
  });
}
