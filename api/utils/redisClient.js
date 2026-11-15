/**
 * Upstash Redis Client & Caching Utility for Serverless API
 */
import { Redis } from '@upstash/redis';

let redis = null;

// In-memory fallback cache for serverless execution contexts
// Ensures database is not overwhelmed by query storms when Redis is down, suspended, or rate-limited
const memoryCache = new Map();
const MAX_MEMORY_CACHE_ITEMS = 500;
const CACHE_MISS = Symbol('CACHE_MISS');

function pruneMemoryCache() {
  const now = Date.now();
  for (const [k, v] of memoryCache.entries()) {
    if (v.expiresAt <= now) {
      memoryCache.delete(k);
    }
  }
  if (memoryCache.size > MAX_MEMORY_CACHE_ITEMS) {
    const keys = Array.from(memoryCache.keys());
    for (let i = 0; i < keys.length - MAX_MEMORY_CACHE_ITEMS; i++) {
      memoryCache.delete(keys[i]);
    }
  }
}

export function getMemoryCached(key) {
  const entry = memoryCache.get(key);
  if (!entry) return null;
  if (Date.now() > entry.expiresAt) {
    memoryCache.delete(key);
    return null;
  }
  return entry.value;
}

export function setMemoryCached(key, value, ttlSeconds = 300) {
  pruneMemoryCache();
  memoryCache.set(key, {
    value,
    expiresAt: Date.now() + ttlSeconds * 1000
  });
}

export function deleteMemoryCached(key) {
  memoryCache.delete(key);
}

/**
 * Test helper: clear L1 in-memory cache and optional override for the Redis client.
 */
export function __resetCacheForTests(mockRedisClient = undefined) {
  memoryCache.clear();
  if (mockRedisClient !== undefined) {
    redis = mockRedisClient;
  }
}

try {
  const url = process.env.UPSTASH_REDIS_REST_URL;
  const token = process.env.UPSTASH_REDIS_REST_TOKEN;

  if (url && token && !url.includes('YOUR_') && !token.includes('YOUR_')) {
    const rawRedis = new Redis({
      url,
      token,
      enableAutoPipelining: false,
    });

    // Resilient proxy: Prevents Redis rate-limits or pipeline failures (e.g. res.map is not a function)
    // from crashing critical application operations like payments and auth.
    redis = new Proxy(rawRedis, {
      get(target, prop, receiver) {
        const orig = Reflect.get(target, prop, receiver);
        if (typeof orig === 'function') {
          return async (...args) => {
            try {
              return await orig.apply(target, args);
            } catch (err) {
              console.warn(`[REDIS] Suppressed Redis error on ${String(prop)}:`, err.message);
              // For locks (nx: true), if Redis is rate-limited or down, proceed safely
              if (prop === 'set' && args[2]?.nx) {
                return 'OK';
              }
              if (prop === 'incr') {
                return 1;
              }
              return null;
            }
          };
        }
        return orig;
      }
    });
  }
} catch (err) {
  console.error('[REDIS] Failed to initialize Upstash Redis client in API:', err.message);
  redis = null;
}

/**
 * Get cached item from Redis (with fast in-memory L1 cache including negative-miss caching)
 * @param {string} key
 * @param {Object} [options]
 * @param {number} [options.l1TtlSeconds=30]
 * @returns {Promise<any|null>}
 */
export async function getCached(key, { l1TtlSeconds = 30 } = {}) {
  // 1. Check in-memory serverless cache first (instant RAM hit, 0 network overhead)
  const memVal = getMemoryCached(key);
  if (memVal === CACHE_MISS) {
    return null;
  }
  if (memVal !== null && memVal !== undefined) {
    return memVal;
  }

  if (!redis) return null;
  try {
    const data = await redis.get(key);
    if (data === null || data === undefined) {
      // Cache negative misses in L1 RAM to prevent non-existent keys from hitting Redis repeatedly
      setMemoryCached(key, CACHE_MISS, Math.min(l1TtlSeconds, 30));
      return null;
    }

    let parsed = data;
    if (typeof data === 'string') {
      try {
        parsed = JSON.parse(data);
      } catch {
        parsed = data;
      }
    }

    setMemoryCached(key, parsed, l1TtlSeconds);
    return parsed;
  } catch (err) {
    console.error(`[REDIS ERROR] getCached(${key}):`, err.message);
    return null;
  }
}

/**
 * Set item in Redis with TTL (and sync to in-memory fallback)
 * @param {string} key
 * @param {any} value
 * @param {number} ttlSeconds
 * @param {Object} [options]
 * @param {number} [options.l1TtlSeconds=30]
 */
export async function setCached(key, value, ttlSeconds = 300, { l1TtlSeconds = 30 } = {}) {
  setMemoryCached(key, value, Math.min(ttlSeconds, l1TtlSeconds));

  if (!redis) return;
  try {
    const stringified = typeof value === 'object' ? JSON.stringify(value) : value;
    await redis.set(key, stringified, { ex: ttlSeconds });
  } catch (err) {
    console.error(`[REDIS ERROR] setCached(${key}):`, err.message);
  }
}

/**
 * Atomic single-command fixed-window counter via Lua EVAL (INCR + EXPIRE on first hit).
 * Returns null if Redis is unavailable or errors so callers can fall back to memory/DB.
 * @param {string} key
 * @param {number} windowSeconds
 * @returns {Promise<number|null>}
 */
export async function evalRateLimit(key, windowSeconds = 60) {
  if (!redis) return null;
  try {
    const script = `
      local c = redis.call('INCR', KEYS[1])
      if c == 1 then redis.call('EXPIRE', KEYS[1], ARGV[1]) end
      return c
    `;
    const result = await redis.eval(script, [key], [String(windowSeconds)]);
    if (result === null || result === undefined) return null;
    const count = Number(result);
    return Number.isFinite(count) ? count : null;
  } catch {
    return null;
  }
}

/**
 * Delete cached item from Redis and in-memory cache
 * @param {string} key
 */
export async function deleteCached(key) {
  deleteMemoryCached(key);
  if (!redis) return;
  try {
    await redis.del(key);
  } catch (err) {
    console.error(`[REDIS ERROR] deleteCached(${key}):`, err.message);
  }
}

/**
 * Check if Redis is operational
 * @returns {Promise<boolean>}
 */
export async function isRedisAvailable() {
  if (!redis) return false;
  try {
    const ping = await redis.ping();
    return ping === 'PONG';
  } catch {
    return false;
  }
}

export { redis };
