import { createClient } from '@supabase/supabase-js';
import {
  isSessionExpiringWithin,
  normalizeSessionExpiryInPlace,
  parseJwtTimestamps,
} from './sessionExpiry';

// NOTE: Create React App requires the REACT_APP_ prefix for environment variables
// to be visible in the browser. If you use SUPABASE_ANON_KEY (no prefix), 
// it will be UNDEFINED here.
const supabaseUrl = process.env.REACT_APP_SUPABASE_URL || process.env.SUPABASE_URL;
const supabaseAnonKey = process.env.REACT_APP_SUPABASE_ANON_KEY || process.env.SUPABASE_ANON_KEY;

// Check if Supabase is configured
const isConfigured = supabaseUrl &&
  supabaseAnonKey &&
  !supabaseUrl.includes('your-project-id') &&
  !supabaseAnonKey.includes('your-anon-key') &&
  supabaseUrl.startsWith('https://') &&
  supabaseUrl.includes('.supabase.co');

// Create a dummy client if not configured (to prevent crashes)
let supabase;

if (isConfigured) {
  supabase = createClient(supabaseUrl, supabaseAnonKey, {
    auth: {
      persistSession: true,
      autoRefreshToken: true,
      detectSessionInUrl: true,
      flowType: 'pkce'
    }
  });

  // Normalize `session.expires_at` to the client's local clock only when persisting a newly
  // acquired token (`_saveSession`), so devices with skewed clocks stay aligned without ever
  // mutating or extending already-stored / expired tokens on load (`__loadSession`).
  const readStoredAccessToken = async () => {
    if (!supabase.auth.storage || !supabase.auth.storageKey) return null;
    try {
      const raw = await supabase.auth.storage.getItem(supabase.auth.storageKey);
      const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
      return parsed?.access_token || null;
    } catch {
      return null;
    }
  };

  if (typeof supabase.auth._saveSession === 'function') {
    const originalSaveSession = supabase.auth._saveSession.bind(supabase.auth);
    supabase.auth._saveSession = async function(session) {
      const storedAccessToken = await readStoredAccessToken();
      normalizeSessionExpiryInPlace(session, Math.round(Date.now() / 1000), storedAccessToken);
      return originalSaveSession(session);
    };
  }

  // Guard `_setSession` fast path used by `/api/auth/login-phone` when `currentSession.user` is
  // already provided, so freshly issued tokens save with client-relative `expires_at` without an
  // extra `/auth/v1/user` or `/auth/v1/token` call on skewed device clocks.
  if (typeof supabase.auth._setSession === 'function') {
    const originalSetSession = supabase.auth._setSession.bind(supabase.auth);
    supabase.auth._setSession = async function(currentSession) {
      if (currentSession?.access_token && currentSession?.refresh_token && currentSession.user) {
        const jwtTimes = parseJwtTimestamps(currentSession.access_token);
        if (jwtTimes?.exp && jwtTimes?.iat && jwtTimes.exp > jwtTimes.iat) {
          const session = {
            access_token: currentSession.access_token,
            refresh_token: currentSession.refresh_token,
            user: currentSession.user,
            token_type: currentSession.token_type || 'bearer',
            expires_in: jwtTimes.exp - jwtTimes.iat,
          };
          await supabase.auth._saveSession(session);
          if (typeof supabase.auth._notifyAllSubscribers === 'function') {
            await supabase.auth._notifyAllSubscribers('SIGNED_IN', session);
          }
          return { data: { user: session.user, session }, error: null };
        }
      }
      return originalSetSession(currentSession);
    };
  }

  // Deduplicate concurrent refreshSession() calls and enforce a cooldown on failed refreshes
  // to prevent /auth/v1/token?grant_type=refresh_token 429 storms and 401 expired-JWT loops.
  const originalRefreshSession = supabase.auth.refreshSession.bind(supabase.auth);
  let inflightRefreshPromise = null;
  let lastRefreshFailureAtMs = 0;
  let lastFailedAccessToken = null;
  const REFRESH_FAILURE_COOLDOWN_MS = 30000;

  supabase.auth.refreshSession = async function(...args) {
    if (inflightRefreshPromise) {
      return inflightRefreshPromise;
    }
    inflightRefreshPromise = originalRefreshSession(...args)
      .then(async (res) => {
        if (res?.error) {
          lastRefreshFailureAtMs = Date.now();
          const errMsg = String(res.error.message || res.error.code || '').toLowerCase();
          const isTerminalRefreshError =
            res.error.status === 400 ||
            errMsg.includes('invalid refresh token') ||
            errMsg.includes('refresh_token_not_found') ||
            errMsg.includes('invalid_grant') ||
            errMsg.includes('already used');

          if (isTerminalRefreshError && typeof supabase.auth._removeSession === 'function') {
            try {
              await supabase.auth._removeSession();
            } catch {}
          }
        } else if (res?.data?.session) {
          lastRefreshFailureAtMs = 0;
          lastFailedAccessToken = null;
        }
        return res;
      })
      .finally(() => {
        inflightRefreshPromise = null;
      });
    return inflightRefreshPromise;
  };

  // Monkey-patch getSession to automatically refresh if expiring soon (within 2 minutes)
  const originalGetSession = supabase.auth.getSession.bind(supabase.auth);
  supabase.auth.getSession = async function() {
    const result = await originalGetSession();
    let session = result?.data?.session;

    // Only attempt refresh if an authenticated session actually exists and is expiring in less than 120 seconds
    if (isSessionExpiringWithin(session, 120)) {
      const nowMs = Date.now();
      const onFailureCooldown =
        lastRefreshFailureAtMs > 0 &&
        nowMs - lastRefreshFailureAtMs < REFRESH_FAILURE_COOLDOWN_MS &&
        (!lastFailedAccessToken || lastFailedAccessToken === session?.access_token);

      if (!onFailureCooldown) {
        try {
          console.log('[Auth] Session expiring soon, attempting proactive refresh...');
          const { data: refreshData, error: refreshError } = await supabase.auth.refreshSession();
          if (!refreshError && refreshData?.session) {
            console.log('[Auth] Session refreshed successfully');
            return { data: { session: refreshData.session }, error: null };
          }
          lastFailedAccessToken = session?.access_token || null;
          lastRefreshFailureAtMs = Date.now();
        } catch (err) {
          lastFailedAccessToken = session?.access_token || null;
          lastRefreshFailureAtMs = Date.now();
          console.warn('[Auth] Failed to refresh session explicitly:', err);
        }
      }
    }
    return result;
  };

  console.log('✅ Supabase client initialized');
} else {
  console.error('❌ Supabase configuration error: Missing keys.');
  console.info('If you removed the REACT_APP_ prefix for security, the browser can no longer read the keys.');
  console.info('Recommendation: Re-add the prefix for public keys (URL/Anon) or fetch them from /api/config');
  console.warn('⚠️ Supabase not configured - using placeholder client');
  console.warn('Please update frontend/.env with your Supabase credentials');

  // Create a mock client that will throw helpful errors
  supabase = {
    auth: {
      getSession: () => Promise.resolve({ data: { session: null }, error: null }),
      signUp: () => Promise.resolve({
        data: null,
        error: { message: 'Supabase not configured. Please update .env file with your Supabase credentials.' }
      }),
      signInWithPassword: () => Promise.resolve({
        data: null,
        error: { message: 'Supabase not configured. Please update .env file with your Supabase credentials.' }
      }),
      signInWithOAuth: () => Promise.resolve({
        data: null,
        error: { message: 'Supabase not configured. Please update .env file with your Supabase credentials.' }
      }),
      signOut: () => Promise.resolve({ error: null }),
      getUser: () => Promise.resolve({ data: { user: null }, error: null }),
      resetPasswordForEmail: () => Promise.resolve({
        data: null,
        error: { message: 'Supabase not configured. Please update .env file with your Supabase credentials.' }
      }),
      updateUser: () => Promise.resolve({
        data: null,
        error: { message: 'Supabase not configured. Please update .env file with your Supabase credentials.' }
      }),
      onAuthStateChange: () => ({ data: { subscription: { unsubscribe: () => { } } } })
    },
    from: () => ({
      select: () => ({ eq: () => ({ single: () => Promise.resolve({ data: null, error: { message: 'Supabase not configured' } }) }) }),
      insert: () => Promise.resolve({ data: null, error: { message: 'Supabase not configured' } }),
      update: () => ({ eq: () => Promise.resolve({ data: null, error: { message: 'Supabase not configured' } }) }),
      delete: () => ({ eq: () => Promise.resolve({ data: null, error: { message: 'Supabase not configured' } }) })
    })
  };
}

export { supabase, isConfigured };

