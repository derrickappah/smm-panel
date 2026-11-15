/**
 * Shared Security Denylist Cache (`smm:sec:denylist`)
 *
 * Replaces per-user/per-device/per-key Redis polling with a single compact Redis Hash
 * cached in container L1 memory for 20 seconds (with in-flight request coalescing).
 *
 * Fields stored in `smm:sec:denylist`:
 * - `_init`         : '1' (indicates hash has been bootstrapped from Supabase)
 * - `ub:<userId>`   : '1' (banned user)
 * - `ur:<userId>`   : '<unixSec>' (sessions_revoked_at timestamp in Unix seconds)
 * - `db:<devHash>`  : '1' (banned device hash)
 * - `kr:<keyHash>`  : '<expiresAtMs>' (revoked API key SHA-256 hash)
 */

import crypto from 'crypto';
import { createClient } from '@supabase/supabase-js';
import { redis } from './redisClient.js';

export const DENYLIST_KEY = 'smm:sec:denylist';
export const DENYLIST_L1_TTL_MS = 20 * 1000;
const BOOTSTRAP_COOLDOWN_MS = 60 * 1000;

let l1Denylist = null; // Map<string, string>
let l1ExpiresAt = 0;
let pendingFetch = null;
let lastBootstrapAt = 0;
let serviceClientSingleton = null;

function getSupabaseServiceClient() {
  if (serviceClientSingleton) return serviceClientSingleton;
  const supabaseUrl = process.env.SUPABASE_URL || process.env.REACT_APP_SUPABASE_URL;
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!supabaseUrl || !serviceRoleKey) return null;
  serviceClientSingleton = createClient(supabaseUrl, serviceRoleKey, {
    auth: { autoRefreshToken: false, persistSession: false }
  });
  return serviceClientSingleton;
}

export function hashApiKey(rawKey) {
  return crypto.createHash('sha256').update(String(rawKey)).digest('hex').slice(0, 32);
}

/**
 * Test hook to reset L1 denylist state and optionally inject a custom Supabase client.
 */
export function __resetSecurityCacheForTests(customSupabase = undefined) {
  l1Denylist = null;
  l1ExpiresAt = 0;
  pendingFetch = null;
  lastBootstrapAt = 0;
  if (customSupabase !== undefined) {
    serviceClientSingleton = customSupabase;
  }
}

async function bootstrapFromSupabase() {
  const now = Date.now();
  if (now - lastBootstrapAt < BOOTSTRAP_COOLDOWN_MS && l1Denylist) {
    return l1Denylist;
  }
  lastBootstrapAt = now;

  const map = new Map([['_init', '1']]);
  const supabase = getSupabaseServiceClient();
  if (!supabase) {
    return map;
  }

  try {
    const twoHoursAgoIso = new Date(now - 2 * 3600 * 1000).toISOString();
    const [bannedUsersRes, bannedDevicesRes, revokedProfilesRes] = await Promise.all([
      supabase.from('banned_users').select('user_id'),
      supabase.from('user_devices').select('device_id_hash').eq('is_banned', true),
      supabase.from('profiles').select('id, sessions_revoked_at').gte('sessions_revoked_at', twoHoursAgoIso)
    ]);

    if (Array.isArray(bannedUsersRes?.data)) {
      for (const row of bannedUsersRes.data) {
        if (row?.user_id) map.set(`ub:${row.user_id}`, '1');
      }
    }
    if (Array.isArray(bannedDevicesRes?.data)) {
      for (const row of bannedDevicesRes.data) {
        if (row?.device_id_hash) map.set(`db:${row.device_id_hash}`, '1');
      }
    }
    if (Array.isArray(revokedProfilesRes?.data)) {
      for (const row of revokedProfilesRes.data) {
        if (row?.id && row?.sessions_revoked_at) {
          const unixSec = Math.floor(new Date(row.sessions_revoked_at).getTime() / 1000);
          if (Number.isFinite(unixSec) && unixSec > 0) {
            map.set(`ur:${row.id}`, String(unixSec));
          }
        }
      }
    }
  } catch (err) {
    console.warn('[SECURITY CACHE] Supabase bootstrap warning:', err.message);
  }

  if (redis && map.size > 0) {
    try {
      const payload = Object.fromEntries(map.entries());
      await redis.hset(DENYLIST_KEY, payload);
      await redis.expire(DENYLIST_KEY, 86400);
    } catch {
      // Proxy already suppresses Redis errors; keep L1 populated
    }
  }

  return map;
}

/**
 * Fetch the shared denylist map (L1 20s cache + coalesced 1 HGETALL on refresh).
 * @returns {Promise<Map<string, string>>}
 */
export async function getSecurityDenylist() {
  const now = Date.now();
  if (l1Denylist && now < l1ExpiresAt) {
    return l1Denylist;
  }

  if (pendingFetch) {
    return pendingFetch;
  }

  pendingFetch = (async () => {
    try {
      let map = null;
      if (redis) {
        try {
          const raw = await redis.hgetall(DENYLIST_KEY);
          if (raw && typeof raw === 'object' && raw._init) {
            map = new Map();
            const staleKeys = [];
            const currentMs = Date.now();
            for (const [k, v] of Object.entries(raw)) {
              if (k.startsWith('kr:')) {
                const expMs = Number(v);
                if (Number.isFinite(expMs) && expMs <= currentMs) {
                  staleKeys.push(k);
                  continue;
                }
              }
              map.set(k, String(v));
            }
            if (staleKeys.length > 0 && redis) {
              Promise.resolve(redis.hdel(DENYLIST_KEY, ...staleKeys)).catch(() => {});
            }
          }
        } catch {
          // Fall through to bootstrap/L1 fallback
        }
      }

      if (!map) {
        map = await bootstrapFromSupabase();
      }

      l1Denylist = map;
      l1ExpiresAt = Date.now() + DENYLIST_L1_TTL_MS;
      return map;
    } finally {
      pendingFetch = null;
    }
  })();

  return pendingFetch;
}

function updateLocalEntry(field, value) {
  if (!l1Denylist) return;
  if (value === null || value === undefined) {
    l1Denylist.delete(field);
  } else {
    l1Denylist.set(field, String(value));
  }
}

export async function checkUserSecurity(userId, tokenIat = null) {
  if (!userId) return { banned: false, revoked: false };
  const map = await getSecurityDenylist();
  const banned = map.get(`ub:${userId}`) === '1';
  let revoked = false;
  const revokedAtRaw = map.get(`ur:${userId}`);
  if (revokedAtRaw && tokenIat) {
    const revokedAt = parseInt(revokedAtRaw, 10);
    if (Number.isFinite(revokedAt) && tokenIat < revokedAt) {
      revoked = true;
    }
  }
  return { banned, revoked };
}

export async function isDeviceBannedInDenylist(deviceHash) {
  if (!deviceHash) return false;
  const map = await getSecurityDenylist();
  return map.get(`db:${deviceHash}`) === '1';
}

export async function isApiKeyRevokedInDenylist(rawKey) {
  if (!rawKey) return false;
  const map = await getSecurityDenylist();
  const expRaw = map.get(`kr:${hashApiKey(rawKey)}`);
  if (!expRaw) return false;
  const expMs = Number(expRaw);
  return !Number.isFinite(expMs) || expMs > Date.now();
}

export async function markUserBanned(userId, isBanned = true) {
  if (!userId) return;
  const field = `ub:${userId}`;
  updateLocalEntry(field, isBanned ? '1' : null);
  if (!redis) return;
  if (isBanned) {
    await redis.hset(DENYLIST_KEY, { _init: '1', [field]: '1' });
  } else {
    await redis.hdel(DENYLIST_KEY, field);
  }
}

export async function markSessionRevoked(userId, revokedUnixSec = Math.floor(Date.now() / 1000)) {
  if (!userId) return;
  const field = `ur:${userId}`;
  const val = String(revokedUnixSec);
  updateLocalEntry(field, val);
  if (!redis) return;
  await redis.hset(DENYLIST_KEY, { _init: '1', [field]: val });
}

export async function markDevicesBanned(deviceHashes, isBanned = true) {
  const valid = (Array.isArray(deviceHashes) ? deviceHashes : [deviceHashes]).filter(Boolean);
  if (valid.length === 0) return;

  const fields = valid.map(h => `db:${h}`);
  for (const f of fields) {
    updateLocalEntry(f, isBanned ? '1' : null);
  }
  if (!redis) return;
  if (isBanned) {
    const payload = { _init: '1' };
    for (const f of fields) payload[f] = '1';
    await redis.hset(DENYLIST_KEY, payload);
  } else {
    await redis.hdel(DENYLIST_KEY, ...fields);
  }
}

export async function markApiKeyRevoked(rawKey, ttlSeconds = 900) {
  if (!rawKey) return;
  const field = `kr:${hashApiKey(rawKey)}`;
  const expMs = String(Date.now() + ttlSeconds * 1000);
  updateLocalEntry(field, expMs);
  if (!redis) return;
  await redis.hset(DENYLIST_KEY, { _init: '1', [field]: expMs });
}
