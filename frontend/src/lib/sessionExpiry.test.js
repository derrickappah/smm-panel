import {
  isJwtAuthError,
  isSessionExpiringWithin,
  normalizeSessionExpiryInPlace,
  parseJwtTimestamps,
} from './sessionExpiry';

const makeJwt = (payload) => {
  const encode = (obj) => Buffer.from(JSON.stringify(obj)).toString('base64url');
  return `${encode({ alg: 'HS256', typ: 'JWT' })}.${encode(payload)}.sig`;
};

describe('sessionExpiry helpers', () => {
  test('parseJwtTimestamps extracts iat and exp from valid JWT', () => {
    const token = makeJwt({ iat: 1794662612, exp: 1794666212, sub: 'user-1' });
    expect(parseJwtTimestamps(token)).toEqual({ iat: 1794662612, exp: 1794666212 });
    expect(parseJwtTimestamps('not-a-jwt')).toBeNull();
    expect(parseJwtTimestamps(null)).toBeNull();
  });

  test('normalizeSessionExpiryInPlace sets client-relative expiry only for newly acquired tokens', () => {
    const serverIat = 1794662612;
    const serverExp = 1794666212;
    const token = makeJwt({ iat: serverIat, exp: serverExp });

    // Device clock is 2 hours ahead of UTC
    const skewedNow = serverIat + 7200;
    const freshSession = {
      access_token: token,
      expires_in: 3600,
      expires_at: serverExp,
    };

    normalizeSessionExpiryInPlace(freshSession, skewedNow, null);
    expect(freshSession.expires_at).toBe(skewedNow + 3600);
    expect(freshSession.expires_in).toBe(3600);

    // Re-saving the same stored access_token 55 minutes later (e.g. updateUser) must NOT extend expiry
    const originalExpiresAt = freshSession.expires_at;
    normalizeSessionExpiryInPlace(freshSession, skewedNow + 3300, token);
    expect(freshSession.expires_at).toBe(originalExpiresAt);
  });

  test('isSessionExpiringWithin immediately flags expired tokens even when first seen on client', () => {
    const serverIat = 1794662612; // 13:23:32 UTC
    const serverExp = 1794666212; // 14:23:32 UTC
    const nowAtFailure = 1794666692; // 14:31:32 UTC (8 minutes after expiry)
    const token = makeJwt({ iat: serverIat, exp: serverExp });

    const expiredSession = {
      access_token: token,
      expires_at: serverExp,
    };

    expect(isSessionExpiringWithin(expiredSession, 120, nowAtFailure)).toBe(true);
    expect(isSessionExpiringWithin({ access_token: token, expires_at: nowAtFailure + 100 }, 120, nowAtFailure)).toBe(true);
    expect(isSessionExpiringWithin({ access_token: token, expires_at: nowAtFailure + 1800 }, 120, nowAtFailure)).toBe(false);
  });

  test('isJwtAuthError identifies PGRST303 / 401 / Storage JWT exp errors without matching network errors', () => {
    expect(isJwtAuthError({ code: 'PGRST303', message: 'JWT expired' })).toBe(true);
    expect(isJwtAuthError({ status: 401, message: 'Unauthorized' })).toBe(true);
    expect(isJwtAuthError({ statusCode: '403', message: '"exp" claim timestamp check failed' })).toBe(true);
    expect(isJwtAuthError({ message: 'Failed to fetch' })).toBe(false);
    expect(isJwtAuthError(null)).toBe(false);
  });
});
