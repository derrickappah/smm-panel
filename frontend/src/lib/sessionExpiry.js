/**
 * Helpers for clock-skew-safe Supabase session expiry tracking and auth error detection.
 *
 * Why this exists:
 * `@supabase/auth-js` compares `session.expires_at * 1000 - Date.now() < EXPIRY_MARGIN_MS`
 * against the browser's local clock. On devices whose clock is ahead of UTC, raw server
 * `expires_at` looks immediately expired and causes refresh storms. However, normalizing
 * `expires_at` during `__loadSession` using `nowClientSec - jwt.iat` misclassifies any
 * stored token older than a few minutes as clock skew and masks genuinely expired JWTs
 * (causing 401 / PGRST303 failures without triggering token refresh).
 *
 * Normalizing `expires_at` only when `_saveSession` persists a newly acquired `access_token`
 * aligns the lifetime to the client clock without ever extending stale or expired tokens.
 */

/**
 * Safely decode `exp` and `iat` timestamps (epoch seconds) from a JWT access token.
 * @param {string} accessToken
 * @returns {{ exp: number, iat: number | null } | null}
 */
export function parseJwtTimestamps(accessToken) {
  if (!accessToken || typeof accessToken !== 'string') return null;
  try {
    const parts = accessToken.split('.');
    if (parts.length !== 3) return null;
    const base64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    const padded = base64.padEnd(base64.length + ((4 - (base64.length % 4)) % 4), '=');
    const decoded = typeof atob === 'function'
      ? atob(padded)
      : Buffer.from(padded, 'base64').toString('utf8');
    const payload = JSON.parse(decoded);
    if (typeof payload?.exp === 'number') {
      return { exp: payload.exp, iat: typeof payload.iat === 'number' ? payload.iat : null };
    }
  } catch {
    // Ignore malformed token
  }
  return null;
}

/**
 * Normalize `session.expires_at` to the client's local clock ONLY when persisting a newly
 * acquired `access_token` (`session.access_token !== storedAccessToken`).
 * Existing tokens re-saved by `updateUser()` or `_recoverAndRefresh()` retain their
 * existing `expires_at` so aged/expired sessions are never artificially extended.
 *
 * @param {object | null} session
 * @param {number} [nowClientSec]
 * @param {string | null} [storedAccessToken]
 * @returns {object | null}
 */
export function normalizeSessionExpiryInPlace(
  session,
  nowClientSec = Math.round(Date.now() / 1000),
  storedAccessToken = null
) {
  if (!session?.access_token) return session;

  // Existing token being re-saved (e.g. updateUser): preserve stored/existing expiry.
  if (storedAccessToken && session.access_token === storedAccessToken && typeof session.expires_at === 'number') {
    return session;
  }

  const jwtTimes = parseJwtTimestamps(session.access_token);
  const expiresInSec = (typeof session.expires_in === 'number' && session.expires_in > 0)
    ? session.expires_in
    : (jwtTimes?.exp && jwtTimes?.iat && jwtTimes.exp > jwtTimes.iat)
      ? (jwtTimes.exp - jwtTimes.iat)
      : 3600;

  session.expires_in = expiresInSec;
  session.expires_at = nowClientSec + expiresInSec;
  return session;
}

/**
 * Determine whether `session` is expired or will expire within `thresholdSec` seconds
 * relative to the client's local clock (which `session.expires_at` is normalized to).
 *
 * @param {object | null} session
 * @param {number} [thresholdSec=120]
 * @param {number} [nowClientSec]
 * @returns {boolean}
 */
export function isSessionExpiringWithin(
  session,
  thresholdSec = 120,
  nowClientSec = Date.now() / 1000
) {
  if (!session?.access_token || typeof session?.expires_at !== 'number') return false;
  return nowClientSec >= session.expires_at - thresholdSec;
}

/**
 * Detect whether a Supabase/PostgREST error represents an expired or rejected JWT
 * rather than a transient connectivity issue.
 *
 * @param {any} error
 * @returns {boolean}
 */
export function isJwtAuthError(error) {
  if (!error) return false;
  const code = String(error.code || error.statusCode || '').toUpperCase();
  const msg = String(error.message || error.details || error.hint || error.error || '').toLowerCase();
  return (
    error.status === 401 ||
    code === 'PGRST303' ||
    code === '401' ||
    msg.includes('jwt expired') ||
    msg.includes('invalid jwt') ||
    msg.includes('claim timestamp check failed') ||
    msg.includes('token is expired')
  );
}
