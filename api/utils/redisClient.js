/**
 * Upstash Redis Client & Caching Utility for Serverless API
 */
import { Redis } from '@upstash/redis';

let redis = null;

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
 * Get cached item from Redis
 * @param {string} key
 * @returns {Promise<any|null>}
 */
export async function getCached(key) {
  if (!redis) return null;
  try {
    const data = await redis.get(key);
    if (data === null || data === undefined) return null;
    if (typeof data === 'string') {
      try {
        return JSON.parse(data);
      } catch {
        return data; // Return plain string as-is if not valid JSON
      }
    }
    return data;
  } catch (err) {
    console.error(`[REDIS ERROR] getCached(${key}):`, err.message);
    return null;
  }
}

/**
 * Set item in Redis with TTL
 * @param {string} key
 * @param {any} value
 * @param {number} ttlSeconds
 */
export async function setCached(key, value, ttlSeconds = 300) {
  if (!redis) return;
  try {
    const stringified = typeof value === 'object' ? JSON.stringify(value) : value;
    await redis.set(key, stringified, { ex: ttlSeconds });
  } catch (err) {
    console.error(`[REDIS ERROR] setCached(${key}):`, err.message);
  }
}

/**
 * Delete cached item from Redis
 * @param {string} key
 */
export async function deleteCached(key) {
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
