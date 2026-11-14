/**
 * Upstash Redis Client & Caching Utility for Serverless API
 */
import { Redis } from '@upstash/redis';

let redis = null;

// In-memory fallback cache for serverless execution contexts
// Ensures database is not overwhelmed by query storms when Redis is down, suspended, or rate-limited
const memoryCache = new Map();
const MAX_MEMORY_CACHE_ITEMS = 500;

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

function getMemoryCached(key) {
  const entry = memoryCache.get(key);
  if (!entry) return null;
  if (Date.now() > entry.expiresAt) {
    memoryCache.delete(key);
    return null;
  }
  return entry.value;
}

function setMemoryCached(key, value, ttlSeconds = 300) {
  pruneMemoryCache();
  memoryCache.set(key, {
    value,
    expiresAt: Date.now() + ttlSeconds * 1000
  });
}

function deleteMemoryCached(key) {
  memoryCache.delete(key);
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
 * Get cached item from Redis (with fast in-memory fallback)
 * @param {string} key
 * @returns {Promise<any|null>}
 */
export async function getCached(key) {
  // 1. Check in-memory serverless cache first (instant RAM hit, 0 network overhead)
  const memVal = getMemoryCached(key);
  if (memVal !== null && memVal !== undefined) {
    return memVal;
  }

  if (!redis) return null;
  try {
    const data = await redis.get(key);
    if (data === null || data === undefined) return null;

    let parsed = data;
    if (typeof data === 'string') {
      try {
        parsed = JSON.parse(data);
      } catch {
        parsed = data;
      }
    }

    // Populate in-memory cache for subsequent requests in this container (short 5s L1 TTL so cross-instance invalidations propagate rapidly)
    setMemoryCached(key, parsed, 5);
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
 */
export async function setCached(key, value, ttlSeconds = 300) {
  // Keep in-memory L1 cache short (max 5s) so cross-instance deletes/rotations take effect within seconds
  setMemoryCached(key, value, Math.min(ttlSeconds, 5));

  if (!redis) return;
  try {
    const stringified = typeof value === 'object' ? JSON.stringify(value) : value;
    await redis.set(key, stringified, { ex: ttlSeconds });
  } catch (err) {
    console.error(`[REDIS ERROR] setCached(${key}):`, err.message);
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
