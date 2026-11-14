import { createClient } from '@supabase/supabase-js';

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

  // Decode JWT payload safely to calculate clock-skew-resistant token expiry
  const parseJwtTimestamps = (accessToken) => {
    if (!accessToken || typeof accessToken !== 'string') return null;
    try {
      const parts = accessToken.split('.');
      if (parts.length !== 3) return null;
      const base64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
      const padded = base64.padEnd(base64.length + ((4 - (base64.length % 4)) % 4), '=');
      const payload = JSON.parse(atob(padded));
      if (typeof payload?.exp === 'number') {
        return { exp: payload.exp, iat: typeof payload.iat === 'number' ? payload.iat : null };
      }
    } catch {
      // Ignore malformed token
    }
    return null;
  };

  // Track when each access token was first seen on this client (monotonic / local clock)
  // so users whose device clock is hours ahead of UTC don't trigger infinite refresh storms.
  let trackedAccessToken = null;
  let trackedTokenSeenAtSec = 0;
  let trackedClockSkewSec = 0;

  const isSessionExpiringWithin = (session, thresholdSec = 120) => {
    if (!session?.access_token || !session?.expires_at) return false;
    const nowClientSec = Date.now() / 1000;

    if (session.access_token !== trackedAccessToken) {
      trackedAccessToken = session.access_token;
      trackedTokenSeenAtSec = nowClientSec;
      const jwtTimes = parseJwtTimestamps(session.access_token);
      if (jwtTimes?.iat) {
        // If the token was just issued (or refreshed), client_now - iat estimates clock skew.
        // Only treat large positive differences (> 180s) on a newly observed token as clock skew
        // when the token's server TTL (exp - iat) is still valid.
        const rawOffset = nowClientSec - jwtTimes.iat;
        if (Math.abs(rawOffset) > 180) {
          trackedClockSkewSec = rawOffset;
        } else {
          trackedClockSkewSec = 0;
        }
      } else {
        trackedClockSkewSec = 0;
      }
    }

    // If the token was first observed on this client less than 60 seconds ago, never treat it as expiring
    const elapsedSinceSeenSec = nowClientSec - trackedTokenSeenAtSec;
    if (elapsedSinceSeenSec >= 0 && elapsedSinceSeenSec < 60) {
      return false;
    }

    const estimatedServerNowSec = nowClientSec - trackedClockSkewSec;
    return estimatedServerNowSec >= session.expires_at - thresholdSec;
  };

  // Normalize session.expires_at to the client's local clock (`Date.now() / 1000 + remaining_ttl`)
  // before @supabase/auth-js stores it in localStorage (`_saveSession`).
  // Internally, @supabase/auth-js (`__loadSession`, `_recoverAndRefresh`, `_autoRefreshTokenTick`)
  // compares `session.expires_at * 1000 - Date.now() < EXPIRY_MARGIN_MS`.
  // If a user's device clock is ≥1 hour ahead of server UTC time, raw server `expires_at` is
  // immediately in the past relative to `Date.now()`, causing @supabase/auth-js to fire an endless
  // refresh loop every 10 seconds and on every `getSession()` call until Refresh Token Rotation
  // invalidates the session and signs the user out (`SIGNED_OUT`).
  if (typeof supabase.auth._saveSession === 'function') {
    const originalSaveSession = supabase.auth._saveSession.bind(supabase.auth);
    supabase.auth._saveSession = async function(session) {
      if (session?.access_token) {
        const nowClientSec = Math.round(Date.now() / 1000);
        const jwtTimes = parseJwtTimestamps(session.access_token);
        const expiresInSec = (typeof session.expires_in === 'number' && session.expires_in > 0)
          ? session.expires_in
          : (jwtTimes?.exp && jwtTimes?.iat && jwtTimes.exp > jwtTimes.iat)
            ? (jwtTimes.exp - jwtTimes.iat)
            : 3600;

        // Detect if device clock is skewed relative to server JWT issuance time (`iat`)
        // or if `session.expires_at` is already in the past on a newly saved session
        const rawSkew = jwtTimes?.iat ? (nowClientSec - jwtTimes.iat) : 0;
        const isFreshOrSkewed = Math.abs(rawSkew) > 120 ||
          (session.expires_at && session.expires_at <= nowClientSec + 60);

        if (isFreshOrSkewed) {
          session = {
            ...session,
            expires_in: expiresInSec,
            expires_at: nowClientSec + expiresInSec,
          };
        }
      }
      return originalSaveSession(session);
    };
  }

  // Also guard `setSession` (used by phone login `/api/auth/login-phone`) because
  // GoTrueClient._setSession decodes `payload.exp` from the JWT and checks `payload.exp <= Date.now() / 1000`,
  // which immediately triggers an unnecessary `_callRefreshToken` if the device clock is ahead.
  // Even after `_setSession` finishes, ensure the saved session has a client-relative `expires_at`.
  // (Handled automatically by `_saveSession` hook above!)

  // Deduplicate concurrent refreshSession() calls to prevent Refresh Token Rotation races
  const originalRefreshSession = supabase.auth.refreshSession.bind(supabase.auth);
  let inflightRefreshPromise = null;
  supabase.auth.refreshSession = async function(...args) {
    if (inflightRefreshPromise) {
      return inflightRefreshPromise;
    }
    inflightRefreshPromise = originalRefreshSession(...args).finally(() => {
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
      try {
        console.log('[Auth] Session expiring soon, attempting proactive refresh...');
        const { data: refreshData, error: refreshError } = await supabase.auth.refreshSession();
        if (!refreshError && refreshData?.session) {
          console.log('[Auth] Session refreshed successfully');
          return { data: { session: refreshData.session }, error: null };
        }
      } catch (err) {
        console.warn('[Auth] Failed to refresh session explicitly:', err);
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

