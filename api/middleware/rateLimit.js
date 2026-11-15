import { redis, evalRateLimit } from '../utils/redisClient.js';
import { getServiceRoleClient } from '../utils/auth.js';

// Fallback in-memory maps for when Redis is unavailable, unconfigured, or memoryOnly mode is selected
const ipRequestCounts = new Map();
const userRequestCounts = new Map();

// Helper to log rate limit event asynchronously
function logRateLimitViolation(ip, userId, count, limitType) {
    try {
        const supabase = getServiceRoleClient();
        supabase.from('system_events').insert({
            event_type: 'rate_limit_exceeded',
            severity: 'warning',
            source: 'rateLimit_middleware',
            description: `Rate limit exceeded by ${limitType}: ${limitType === 'ip' ? ip : userId} (${count} reqs/min)`,
            metadata: { ip, userId, count, limitType, timestamp: new Date().toISOString() },
            entity_type: limitType === 'user' ? 'user' : 'ip',
            entity_id: limitType === 'user' ? String(userId) : String(ip)
        }).then(() => {}, () => {});
    } catch (e) {}
}

// Cleanup interval for in-memory fallback (every minute)
if (typeof setInterval !== 'undefined') {
    const cleanupTimer = setInterval(() => {
        ipRequestCounts.clear();
        userRequestCounts.clear();
    }, 60000);
    cleanupTimer?.unref?.();
}

/**
 * Distributed Rate Limiting Middleware powered by Upstash Redis (1 atomic Lua command)
 * Performs IP rate limiting (30 req/min) or User rate limiting (10 req/min).
 * @param {Object} req
 * @param {Object} res
 * @param {string|null} [authenticatedUserId=null]
 * @param {Object} [options={}]
 * @param {boolean} [options.memoryOnly=false] - Use in-memory rate limiting only (0 Redis commands)
 * @param {boolean} [options.skipIpWhenUserPresent=true] - Skip Redis IP counter when userId is known
 */
export async function rateLimit(req, res, authenticatedUserId = null, options = {}) {
    const { memoryOnly = false, skipIpWhenUserPresent = true } = options || {};
    const rawIp = req.headers['x-forwarded-for'] || req.headers['x-real-ip'] || req.socket?.remoteAddress || 'unknown';
    const ip = typeof rawIp === 'string' ? rawIp.split(',')[0].trim() : 'unknown';
    const userId = authenticatedUserId || (req.user ? req.user.id : null);

    // If Upstash Redis is active and memoryOnly is false, perform 1-command atomic rate-limiting
    if (redis && !memoryOnly) {
        try {
            if (!userId || !skipIpWhenUserPresent) {
                const ipKey = `smm:ratelimit:ip:${ip}`;
                const currentIpCount = await evalRateLimit(ipKey, 60);
                if (currentIpCount !== null && currentIpCount > 30) {
                    if (currentIpCount === 31) {
                        logRateLimitViolation(ip, userId, currentIpCount, 'ip');
                    }
                    return {
                        blocked: true,
                        message: 'Too many requests from this IP. Please try again later.'
                    };
                }
            }

            if (userId) {
                const userKey = `smm:ratelimit:user:${userId}`;
                const currentUserCount = await evalRateLimit(userKey, 60);
                if (currentUserCount !== null) {
                    if (currentUserCount > 10) {
                        if (currentUserCount === 11) {
                            logRateLimitViolation(ip, userId, currentUserCount, 'user');
                        }
                        return {
                            blocked: true,
                            message: 'Too many order requests. Limit is 10 per minute.'
                        };
                    }
                    return { blocked: false };
                }
            } else {
                return { blocked: false };
            }
        } catch (err) {
            console.error('[REDIS RATE LIMIT ERROR]: Fallback to in-memory', err.message);
        }
    }

    // In-memory fallback if Redis is unavailable
    const currentIpCount = ipRequestCounts.get(ip) || 0;
    if (currentIpCount >= 30) {
        if (currentIpCount === 30) {
            logRateLimitViolation(ip, userId, currentIpCount + 1, 'ip');
        }
        return {
            blocked: true,
            message: 'Too many requests from this IP. Please try again later.'
        };
    }
    ipRequestCounts.set(ip, currentIpCount + 1);

    if (userId) {
        const currentUserCount = userRequestCounts.get(userId) || 0;
        if (currentUserCount >= 10) {
            if (currentUserCount === 10) {
                logRateLimitViolation(ip, userId, currentUserCount + 1, 'user');
            }
            return {
                blocked: true,
                message: 'Too many order requests. Limit is 10 per minute.'
            };
        }
        userRequestCounts.set(userId, currentUserCount + 1);
    }

    return { blocked: false };
}

