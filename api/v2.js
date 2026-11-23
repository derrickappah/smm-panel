/**
 * Standard SMM Panel API v2 Endpoint
 *
 * Route: POST /api/v2 (also supports GET, HEAD, and OPTIONS)
 * Currency: GHS
 *
 * Supported Actions:
 *  - services       : List available role-scoped services and promotion packages
 *  - add            : Place an order (supports all 15 standard SMM order types)
 *  - status         : Check single order (`order`) or multiple orders (`orders`, up to 100)
 *  - refill         : Create single refill (`order`) or multiple refills (`orders`, up to 100)
 *  - refill_status  : Check single refill (`refill`) or multiple refills (`refills`, up to 100)
 *  - cancel         : Cancel orders (`orders` or `order`, up to 100)
 *  - balance        : Get user wallet balance in GHS
 */

import crypto from 'crypto';
import { getServiceRoleClient } from './utils/auth.js';
import {
    placeProviderOrderExtended,
    extractOrderId,
    cancelProviderOrders,
    normalizeCancelResponse,
    createProviderRefill,
    fetchProviderRefillStatus,
    normalizeRefillCreateResponse,
    resolveProviderConnection
} from './utils/providers.js';
import { getActiveDynamicProviders } from './utils/dynamicProviderClient.js';
import {
    cleanUrl,
    validateUrlForService,
    classifyProviderError
} from './utils/orderValidation.js';
import {
    mapSMMGenStatus,
    mapSMMCostStatus,
    mapJBSMMPanelStatus,
    mapWorldOfSMMStatus,
    mapG1618Status,
    mapOldSMMStatus,
    mapApiOwnerStatus,
    mapTikstaStatus,
    mapSmmRajaStatus,
    mapSmmTakeStatus,
    mapQuickMediaStatus
} from './utils/statusMapping.js';
import { broadcastCommentOrder } from './utils/telegramBot.js';
import { dispatchMotionOrder } from './utils/tiktokMotionDispatcher.js';
import { redis, getCached, setCached, evalRateLimit, getMemoryCached, setMemoryCached } from './utils/redisClient.js';
import { checkUserSecurity, isApiKeyRevokedInDenylist } from './utils/securityCache.js';
import { logUserAction } from './utils/activityLogger.js';
import {
    resolveAutoCompleteAt,
    resolvePackageQuantityMax,
    updateOrderWithAutoCompleteFallback,
    completeDueOrders,
    isMissingAutoCompleteColumnError
} from './utils/autoCompleteOrder.js';

const MAX_BULK_IDS = 100;
const AUTH_FAIL_LIMIT_PER_MIN = 20;
const GENERAL_RATE_LIMIT_PER_MIN = 120;
const ORDER_RATE_LIMIT_PER_MIN = 30;

// In-memory rate limit fallback buckets
const localRateBuckets = new Map();

export const STANDARD_ORDER_TYPES = [
    'Default',
    'Package',
    'Custom Comments',
    'Mentions',
    'Mentions with Hashtags',
    'Mentions Custom List',
    'Mentions Hashtag',
    'Mentions User Followers',
    'Mentions Media Likers',
    'Custom Comments Package',
    'Comment Likes',
    'Poll',
    'Invites from Groups',
    'Subscriptions',
    'Web Traffic'
];

const VALID_SUBSCRIPTION_DELAYS = new Set([
    0, 5, 10, 15, 20, 30, 40, 50, 60, 90, 120, 150, 180, 210, 240, 270, 300, 360, 420, 480, 540, 600
]);

const KNOWN_SMM_API_PARAMS = new Set([
    'key',
    'action',
    'service',
    'link',
    'quantity',
    'runs',
    'interval',
    'comments',
    'usernames',
    'hashtags',
    'hashtag',
    'username',
    'media',
    'answer_number',
    'groups',
    'min',
    'max',
    'posts',
    'old_posts',
    'delay',
    'expiry',
    'country',
    'device',
    'type_of_traffic',
    'google_keyword',
    'referring_url',
    'order',
    'orders',
    'refill',
    'refills'
]);

const PROVIDER_ID_FIELDS = {
    smmgen: 'smmgen_order_id',
    smmcost: 'smmcost_order_id',
    jbsmmpanel: 'jbsmmpanel_order_id',
    worldofsmm: 'worldofsmm_order_id',
    g1618: 'g1618_order_id',
    oldsmm: 'oldsmm_order_id',
    apiowner: 'apiowner_order_id',
    tiksta: 'tiksta_order_id',
    smmraja: 'smmraja_order_id',
    smmtake: 'smmtake_order_id',
    quickmedia: 'quickmedia_order_id'
};

const STATUS_MAPPERS = {
    smmgen: mapSMMGenStatus,
    smmcost: mapSMMCostStatus,
    jbsmmpanel: mapJBSMMPanelStatus,
    worldofsmm: mapWorldOfSMMStatus,
    g1618: mapG1618Status,
    oldsmm: mapOldSMMStatus,
    apiowner: mapApiOwnerStatus,
    tiksta: mapTikstaStatus,
    smmraja: mapSmmRajaStatus,
    smmtake: mapSmmTakeStatus,
    quickmedia: mapQuickMediaStatus
};

/**
 * Extract client IP address from request headers.
 */
function getClientIp(req) {
    const cfIp = req.headers?.['cf-connecting-ip'];
    if (cfIp && typeof cfIp === 'string') return cfIp.trim();
    const xff = req.headers?.['x-forwarded-for'];
    if (xff && typeof xff === 'string') return xff.split(',')[0].trim();
    const realIp = req.headers?.['x-real-ip'];
    if (realIp && typeof realIp === 'string') return realIp.trim();
    return req.socket?.remoteAddress || 'unknown';
}

/**
 * Check and increment a rate limit bucket (1 atomic Lua command in Redis, or memoryOnly for high-volume reads).
 */
async function consumeRateLimit(bucketKey, limit, windowSeconds = 60, { memoryOnly = false } = {}) {
    const nowSec = Math.floor(Date.now() / 1000);
    const windowId = Math.floor(nowSec / windowSeconds);
    const resetEpoch = (windowId + 1) * windowSeconds;
    const retryAfter = Math.max(1, resetEpoch - nowSec);
    const fullKey = `${bucketKey}:${windowId}`;

    let count = 1;
    let usedRedis = false;

    if (redis && !memoryOnly) {
        try {
            const evalVal = await evalRateLimit(fullKey, windowSeconds + 5);
            if (typeof evalVal === 'number' && evalVal >= 1) {
                count = evalVal;
                usedRedis = true;
            }
        } catch {
            usedRedis = false;
        }
    }

    if (!usedRedis) {
        // Prune expired local buckets occasionally
        if (localRateBuckets.size > 1000) {
            for (const [k, v] of localRateBuckets.entries()) {
                if (v.resetEpoch <= nowSec) localRateBuckets.delete(k);
            }
        }
        const entry = localRateBuckets.get(fullKey) || { count: 0, resetEpoch };
        entry.count += 1;
        localRateBuckets.set(fullKey, entry);
        count = entry.count;
    }

    const remaining = Math.max(0, limit - count);
    return {
        allowed: count <= limit,
        count,
        limit,
        remaining,
        resetEpoch,
        retryAfter
    };
}

function setRateLimitHeaders(res, rl) {
    if (!rl) return;
    res.setHeader('RateLimit-Limit', String(rl.limit));
    res.setHeader('RateLimit-Remaining', String(rl.remaining));
    res.setHeader('RateLimit-Reset', String(rl.retryAfter));
    res.setHeader('X-RateLimit-Limit', String(rl.limit));
    res.setHeader('X-RateLimit-Remaining', String(rl.remaining));
    res.setHeader('X-RateLimit-Reset', String(rl.resetEpoch));
    if (!rl.allowed) {
        res.setHeader('Retry-After', String(rl.retryAfter));
    }
}

/**
 * Coerce any parameter value to a safe scalar string (F-04, F-12).
 * Arrays take their last element; plain objects coerce to '' so `.trim()` never throws.
 */
function coerceScalarString(val) {
    if (val === undefined || val === null) return '';
    if (Array.isArray(val)) {
        if (val.length === 0) return '';
        return coerceScalarString(val[val.length - 1]);
    }
    if (typeof val === 'object') {
        return '';
    }
    return String(val);
}

/**
 * Parse multipart/form-data body string or Buffer into key-value pairs (F-04).
 */
function parseMultipartFormData(rawBody, contentType) {
    const match = /boundary=(?:"([^"]+)"|([^;,\s]+))/i.exec(contentType || '');
    if (!match) return {};
    const boundary = match[1] || match[2];
    const text = Buffer.isBuffer(rawBody) ? rawBody.toString('utf8') : String(rawBody || '');
    const parts = text.split(`--${boundary}`);
    const out = {};

    for (const part of parts) {
        if (!part || part === '--' || part.startsWith('--\r\n') || part.trim() === '--') continue;
        const headerEndIdx = part.indexOf('\r\n\r\n');
        const altHeaderEndIdx = headerEndIdx === -1 ? part.indexOf('\n\n') : -1;
        const splitIdx = headerEndIdx !== -1 ? headerEndIdx : altHeaderEndIdx;
        if (splitIdx === -1) continue;

        const headerSection = part.slice(0, splitIdx);
        const sepLen = headerEndIdx !== -1 ? 4 : 2;
        let valueSection = part.slice(splitIdx + sepLen);
        valueSection = valueSection.replace(/\r?\n$/, '');

        const nameMatch = /name="([^"]+)"/i.exec(headerSection);
        if (nameMatch) {
            const rawKey = nameMatch[1].replace(/\[\]$/, '');
            out[rawKey] = valueSection;
        }
    }
    return out;
}

/**
 * Parse urlencoded string while preserving unencoded `&query_param=val` inside `link=`
 * when `<query_param>` is not a known SMM v2 API parameter (F-05, F-12).
 */
function parseFormUrlEncodedPreservingLink(rawStr) {
    const out = {};
    if (!rawStr || typeof rawStr !== 'string') return out;

    const segments = rawStr.split('&');
    let currentKey = null;

    for (const seg of segments) {
        if (seg === '') continue;
        const eqIdx = seg.indexOf('=');
        const rawKeyPart = eqIdx === -1 ? seg : seg.slice(0, eqIdx);
        const rawValPart = eqIdx === -1 ? '' : seg.slice(eqIdx + 1);

        let decodedKey = rawKeyPart;
        try {
            decodedKey = decodeURIComponent(rawKeyPart.replace(/\+/g, ' '));
        } catch {
            decodedKey = rawKeyPart;
        }
        const normalizedKey = decodedKey.trim().replace(/\[\]$/, '');

        // If we are currently inside `link=` and the segment after `&` is NOT a known SMM API param,
        // treat `&seg` as part of the unencoded URL query string inside `link`.
        if (
            currentKey === 'link' &&
            normalizedKey &&
            !KNOWN_SMM_API_PARAMS.has(normalizedKey.toLowerCase())
        ) {
            let decodedSeg = seg;
            try {
                decodedSeg = decodeURIComponent(seg.replace(/\+/g, ' '));
            } catch {
                decodedSeg = seg;
            }
            out.link = `${out.link}&${decodedSeg}`;
            continue;
        }

        let decodedVal = rawValPart;
        try {
            decodedVal = decodeURIComponent(rawValPart.replace(/\+/g, ' '));
        } catch {
            decodedVal = rawValPart;
        }

        if (normalizedKey) {
            out[normalizedKey] = decodedVal;
            currentKey = normalizedKey.toLowerCase();
        }
    }

    return out;
}

/**
 * Normalize an object's keys (strip trailing `[]`) and coerce values to scalar strings.
 */
function normalizeParamBag(rawObj) {
    const normalized = {};
    if (!rawObj || typeof rawObj !== 'object' || Array.isArray(rawObj)) {
        return normalized;
    }
    for (const [k, v] of Object.entries(rawObj)) {
        const cleanKey = String(k).trim().replace(/\[\]$/, '');
        if (!cleanKey) continue;
        if (v !== undefined && v !== null && typeof v === 'object' && !Array.isArray(v)) {
            // Non-scalar nested object (e.g. {"key": {"x": 1}}) -> mark invalid scalar
            normalized[cleanKey] = '';
        } else {
            normalized[cleanKey] = coerceScalarString(v);
        }
    }
    return normalized;
}

/**
 * Parse request parameters from query and body (JSON, urlencoded, multipart) (F-04, F-05, F-12).
 * Returns `{ params, parseError, isJsonClient }`.
 */
function parseRequestParams(req) {
    const contentType = String(req.headers?.['content-type'] || '').toLowerCase();
    const acceptHeader = String(req.headers?.['accept'] || '').toLowerCase();
    const isJsonContent = contentType.includes('application/json');
    const isMultipart = contentType.includes('multipart/form-data');
    const isJsonClient = isJsonContent || acceptHeader.includes('application/json');

    const queryParams = normalizeParamBag(req.query || {});
    let bodyParams = {};

    let rawBody;
    try {
        // In Vercel's Node runtime, req.body is a lazy getter that parses application/json
        // and throws a synchronous error (`Invalid JSON`, statusCode: 400) if malformed.
        rawBody = req.body;
    } catch {
        return { params: {}, parseError: 'Invalid JSON body', isJsonClient: true };
    }

    if (isJsonContent) {
        if (rawBody === undefined || rawBody === null || rawBody === '') {
            if (req.method === 'POST') {
                return { params: {}, parseError: 'Invalid JSON body', isJsonClient: true };
            }
        } else if (typeof rawBody === 'string' || Buffer.isBuffer(rawBody)) {
            const text = Buffer.isBuffer(rawBody) ? rawBody.toString('utf8') : rawBody;
            try {
                const parsed = JSON.parse(text);
                if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
                    return { params: {}, parseError: 'JSON body must be a JSON object', isJsonClient: true };
                }
                // Reject nested objects on required scalar fields
                for (const [k, v] of Object.entries(parsed)) {
                    if (v !== null && typeof v === 'object' && !Array.isArray(v)) {
                        return { params: {}, parseError: `Invalid non-scalar parameter: ${k}`, isJsonClient: true };
                    }
                }
                bodyParams = normalizeParamBag(parsed);
            } catch {
                return { params: {}, parseError: 'Malformed JSON in request body', isJsonClient: true };
            }
        } else if (typeof rawBody === 'object') {
            if (Array.isArray(rawBody)) {
                return { params: {}, parseError: 'JSON body must be a JSON object', isJsonClient: true };
            }
            for (const [k, v] of Object.entries(rawBody)) {
                if (v !== null && typeof v === 'object' && !Array.isArray(v)) {
                    return { params: {}, parseError: `Invalid non-scalar parameter: ${k}`, isJsonClient: true };
                }
            }
            bodyParams = normalizeParamBag(rawBody);
        }
    } else if (isMultipart) {
        if (typeof rawBody === 'string' || Buffer.isBuffer(rawBody)) {
            bodyParams = normalizeParamBag(parseMultipartFormData(rawBody, req.headers?.['content-type']));
        } else if (rawBody && typeof rawBody === 'object' && !Array.isArray(rawBody)) {
            bodyParams = normalizeParamBag(rawBody);
        }
    } else if (rawBody !== undefined && rawBody !== null) {
        if (typeof rawBody === 'string' || Buffer.isBuffer(rawBody)) {
            const text = (Buffer.isBuffer(rawBody) ? rawBody.toString('utf8') : rawBody).trim();
            if (text.startsWith('{') || text.startsWith('[')) {
                try {
                    const parsed = JSON.parse(text);
                    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
                        bodyParams = normalizeParamBag(parsed);
                    }
                } catch {
                    bodyParams = parseFormUrlEncodedPreservingLink(text);
                }
            } else {
                bodyParams = parseFormUrlEncodedPreservingLink(text);
            }
        } else if (typeof rawBody === 'object' && !Array.isArray(rawBody)) {
            bodyParams = normalizeParamBag(rawBody);
        }
    }

    return {
        params: {
            ...queryParams,
            ...bodyParams
        },
        parseError: null,
        isJsonClient
    };
}

/**
 * Authenticate user via API key (`key` parameter) with L1 cache + shared security denylist (F-03).
 */
async function authenticateApiKey(rawKey, supabase) {
    const keyStr = coerceScalarString(rawKey).trim();
    // Standard keys are 48 hex chars (or testkey_ in test suites); reject short/malformed keys
    if (!keyStr || keyStr.length < 16 || keyStr.length > 128) {
        return { error: 'Invalid API key' };
    }

    // Check explicit revocation marker in shared 20s L1 denylist (0 per-request Redis commands)
    if (await isApiKeyRevokedInDenylist(keyStr)) {
        return { error: 'Invalid API key' };
    }

    const cacheKey = `smm:apikey:${keyStr}`;
    let cachedUser = await getCached(cacheKey, { l1TtlSeconds: 60 });

    if (!cachedUser) {
        const { data: profile, error } = await supabase
            .from('profiles')
            .select('id, email, name, role, balance, api_key')
            .eq('api_key', keyStr)
            .maybeSingle();

        // Case-sensitive exact comparison
        if (error || !profile || profile.api_key !== keyStr) {
            return { error: 'Invalid API key' };
        }

        cachedUser = {
            id: profile.id,
            email: profile.email,
            name: profile.name,
            role: profile.role || 'user',
            api_key: profile.api_key
        };
        await setCached(cacheKey, cachedUser, 300, { l1TtlSeconds: 60 }).catch(() => {});
    }

    // Check if user is banned via shared 20s L1 denylist (0 per-user Redis commands)
    const sec = await checkUserSecurity(cachedUser.id);
    if (sec.banned) {
        return { error: 'Invalid API key' };
    }

    return { user: cachedUser };
}

/**
 * Strip NUL bytes, C0 control characters, and script tags from user text inputs (F-08, N-01).
 */
function sanitizeTextInput(rawText, allowNewlines = true) {
    if (rawText === undefined || rawText === null) return '';
    let s = coerceScalarString(rawText);
    // Remove NUL and C0 control chars (preserve \r and \n only when allowNewlines is true)
    if (allowNewlines) {
        s = s.replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, '');
    } else {
        s = s.replace(/[\x00-\x1F\x7F]/g, '');
    }
    // Strip <script> tags and angle brackets to prevent stored XSS in admin/user dashboards
    s = s.replace(/<\s*\/?\s*script[^>]*>/gi, '');
    return s.trim();
}

/**
 * Validate and sanitize `link` parameter (F-05, F-08, N-01).
 * Rejects NUL bytes, C0 control characters, angle brackets/script payloads, and links > 1000 chars.
 * Preserves single quotes (`'`) in URL path segments so distinct links do not collide.
 */
function validateAndCleanApiLink(rawLink) {
    if (rawLink === undefined || rawLink === null) {
        return { valid: false, error: 'Missing required parameter: link' };
    }
    const str = coerceScalarString(rawLink).trim();
    if (!str) {
        return { valid: false, error: 'Missing required parameter: link' };
    }
    if (str.length > 1000) {
        return { valid: false, error: 'Bad link' };
    }
    // Reject NUL bytes, C0 control characters, HTML angle brackets, or `(null)`
    if (/[\x00-\x1F\x7F<>"]/.test(str) || /%00/i.test(str) || str.includes('(null)')) {
        return { valid: false, error: 'Bad link' };
    }

    // Preserve single quotes inside URLs (do not split on `'`), while stripping whitespace
    let cleaned = str.split(/\s+/)[0];
    if (!/^https?:\/\//i.test(cleaned)) {
        cleaned = `https://${cleaned}`;
    }

    try {
        const parsed = new URL(cleaned);
        if (!['http:', 'https:'].includes(parsed.protocol) || !parsed.hostname || !parsed.hostname.includes('.')) {
            return { valid: false, error: 'Bad link' };
        }
    } catch {
        // Fallback to cleanUrl if standard URL constructor fails
        const fallback = cleanUrl(str);
        if (!fallback) {
            return { valid: false, error: 'Bad link' };
        }
        cleaned = fallback;
    }

    return { valid: true, link: cleaned };
}

/**
 * Strictly parse a positive integer parameter, rejecting decimals (`1000.9`, `5.5`),
 * scientific notation (`1e2`), signs, or non-digits (F-09).
 */
const PG_INT4_MAX = 2147483647;

function parseStrictPositiveInt(rawVal) {
    if (rawVal === undefined || rawVal === null) return null;
    const str = coerceScalarString(rawVal).replace(/,/g, '').trim();
    if (!/^\d+$/.test(str)) return null;
    const num = Number(str);
    if (!Number.isSafeInteger(num) || num <= 0 || num > PG_INT4_MAX) return null;
    return num;
}

function parseStrictNonNegativeInt(rawVal) {
    if (rawVal === undefined || rawVal === null) return null;
    const str = coerceScalarString(rawVal).replace(/,/g, '').trim();
    if (!/^\d+$/.test(str)) return null;
    const num = Number(str);
    if (!Number.isSafeInteger(num) || num < 0 || num > PG_INT4_MAX) return null;
    return num;
}

/**
 * Infer standard SMM v2 service type from database record.
 */
export function resolveServiceApiType(item, isPackage = false) {
    if (item?.api_service_type && STANDARD_ORDER_TYPES.includes(item.api_service_type)) {
        return item.api_service_type;
    }
    if (isPackage) {
        const nameLower = `${item?.service_type || ''} ${item?.name || ''}`.toLowerCase();
        if (nameLower.includes('comment')) return 'Custom Comments Package';
        return 'Package';
    }

    const combined = `${item?.service_type || ''} ${item?.name || ''}`.toLowerCase();

    if (combined.includes('custom comments package') || (combined.includes('comment') && combined.includes('package'))) {
        return 'Custom Comments Package';
    }
    if (combined.includes('comment like')) {
        return 'Comment Likes';
    }
    if (combined.includes('custom comment') || combined.includes('comments') || combined.includes('comment')) {
        return 'Custom Comments';
    }
    if (combined.includes('mentions with hashtags')) {
        return 'Mentions with Hashtags';
    }
    if (combined.includes('mentions custom list')) {
        return 'Mentions Custom List';
    }
    if (combined.includes('mentions hashtag')) {
        return 'Mentions Hashtag';
    }
    if (combined.includes('mentions user followers')) {
        return 'Mentions User Followers';
    }
    if (combined.includes('mentions media likers')) {
        return 'Mentions Media Likers';
    }
    if (combined.includes('mention')) {
        return 'Mentions';
    }
    if (combined.includes('poll')) {
        return 'Poll';
    }
    if (combined.includes('invites from groups') || combined.includes('group invite')) {
        return 'Invites from Groups';
    }
    if (combined.includes('subscription') || combined.includes('auto like') || combined.includes('auto view')) {
        return 'Subscriptions';
    }
    if (combined.includes('web traffic') || combined.includes('website traffic')) {
        return 'Web Traffic';
    }
    if (combined.includes('package') && item?.min_quantity && item?.min_quantity === item?.max_quantity) {
        return 'Package';
    }

    return 'Default';
}

function formatCategoryName(item) {
    if (item.category && String(item.category).trim()) {
        return String(item.category).trim();
    }
    const platform = item.platform
        ? item.platform.charAt(0).toUpperCase() + item.platform.slice(1)
        : 'General';
    const serviceType = item.service_type
        ? item.service_type.charAt(0).toUpperCase() + item.service_type.slice(1)
        : 'Services';
    return `${platform} - ${serviceType}`;
}

function formatRateString(num) {
    const val = Number(num || 0);
    if (!Number.isFinite(val)) return '0.00';
    if (Number.isInteger(val)) return val.toFixed(2);
    const fixed4 = val.toFixed(4).replace(/0+$/, '');
    const parts = fixed4.split('.');
    if (!parts[1] || parts[1].length < 2) {
        return val.toFixed(2);
    }
    return fixed4;
}

function formatSmmStatus(rawStatus) {
    const s = String(rawStatus || 'pending').toLowerCase().trim();
    switch (s) {
        case 'pending':
            return 'Pending';
        case 'in progress':
        case 'in_progress':
            return 'In progress';
        case 'processing':
            return 'Processing';
        case 'completed':
        case 'complete':
            return 'Completed';
        case 'partial':
            return 'Partial';
        case 'canceled':
        case 'cancelled':
        case 'refunded':
        case 'refunds':
        case 'failed':
        case 'submission_failed':
            return 'Canceled';
        default:
            return 'Pending';
    }
}

function countListLines(rawText) {
    if (!rawText) return 0;
    const sanitized = sanitizeTextInput(rawText, true);
    if (!sanitized) return 0;
    const lines = sanitized.split(/\r?\n/);
    return lines.map(l => String(l).trim()).filter(Boolean).length;
}

function resolveItemProvider(item, activeDynamicProviders = []) {
    if (!item) return { provider: null, provider_service_id: null };

    if (item.custom_provider_service_ids && typeof item.custom_provider_service_ids === 'object') {
        for (const dp of activeDynamicProviders) {
            if (dp.priority < 100) {
                const sid = item.custom_provider_service_ids[dp.slug];
                if (sid && String(sid).trim() !== '') {
                    return { provider: dp.slug, provider_service_id: String(sid).trim() };
                }
            }
        }
    }

    if (item.smmcost_service_id) return { provider: 'smmcost', provider_service_id: String(item.smmcost_service_id) };
    if (item.jbsmmpanel_service_id) return { provider: 'jbsmmpanel', provider_service_id: String(item.jbsmmpanel_service_id) };
    if (item.smmgen_service_id) return { provider: 'smmgen', provider_service_id: String(item.smmgen_service_id) };
    if (item.worldofsmm_service_id) return { provider: 'worldofsmm', provider_service_id: String(item.worldofsmm_service_id) };
    if (item.g1618_service_id) return { provider: 'g1618', provider_service_id: String(item.g1618_service_id) };
    if (item.oldsmm_service_id) return { provider: 'oldsmm', provider_service_id: String(item.oldsmm_service_id) };
    if (item.apiowner_service_id) return { provider: 'apiowner', provider_service_id: String(item.apiowner_service_id) };
    if (item.tiksta_service_id) return { provider: 'tiksta', provider_service_id: String(item.tiksta_service_id) };
    if (item.smmraja_service_id) return { provider: 'smmraja', provider_service_id: String(item.smmraja_service_id) };
    if (item.smmtake_service_id) return { provider: 'smmtake', provider_service_id: String(item.smmtake_service_id) };
    if (item.quickmedia_service_id) return { provider: 'quickmedia', provider_service_id: String(item.quickmedia_service_id) };

    if (item.custom_provider_service_ids && typeof item.custom_provider_service_ids === 'object') {
        for (const dp of activeDynamicProviders) {
            if (dp.priority >= 100) {
                const sid = item.custom_provider_service_ids[dp.slug];
                if (sid && String(sid).trim() !== '') {
                    return { provider: dp.slug, provider_service_id: String(sid).trim() };
                }
            }
        }
    }

    return { provider: null, provider_service_id: null };
}

function resolveOrderUpstreamTarget(order) {
    if (!order) return null;

    if (order.dynamic_provider && order.dynamic_order_id && !String(order.dynamic_order_id).toLowerCase().startsWith('order not placed') && !String(order.dynamic_order_id).startsWith('motion_')) {
        return { provider: String(order.dynamic_provider).toLowerCase(), provider_order_id: String(order.dynamic_order_id).trim() };
    }

    for (const [provider, field] of Object.entries(PROVIDER_ID_FIELDS)) {
        const val = order[field];
        if (val !== undefined && val !== null) {
            const text = String(val).trim();
            if (!text || text.toLowerCase().startsWith('order not placed')) continue;
            if (provider === 'smmgen' && text === String(order.id)) continue;
            if (provider === 'jbsmmpanel' && !(Number(text) > 0)) continue;
            return { provider, provider_order_id: text };
        }
    }

    if (Array.isArray(order.component_provider_order_ids) && order.component_provider_order_ids.length > 0) {
        const firstValid = order.component_provider_order_ids.find(c => c && c.provider && c.provider_order_id);
        if (firstValid) {
            return { provider: String(firstValid.provider).toLowerCase(), provider_order_id: String(firstValid.provider_order_id).trim() };
        }
    }

    return null;
}

/**
 * Fetch user orders by a list of raw IDs (supports integer api_order_id or UUID id).
 * CRITICAL (F-01, F-02): Strictly scoped to `.eq('user_id', user.id)` for ALL callers,
 * including admin-role API keys, so no API key can ever read, cancel, or refill another user's order.
 */
async function fetchOrdersByFlexibleIds(supabase, user, rawIds) {
    const numericIds = [];
    const uuidIds = [];
    const uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

    for (const raw of rawIds) {
        const s = String(raw).trim();
        if (!s) continue;
        if (/^\d+$/.test(s)) {
            const n = Number(s);
            if (Number.isSafeInteger(n) && n > 0) numericIds.push(n);
        } else if (uuidRegex.test(s)) {
            uuidIds.push(s);
        }
    }

    const baseOrderCols = 'id, api_order_id, user_id, service_id, promotion_package_id, link, quantity, total_cost, status, start_count, remains, refund_status, reconciliation_log, component_provider_order_ids, dynamic_provider, dynamic_order_id, smmgen_order_id, smmcost_order_id, jbsmmpanel_order_id, worldofsmm_order_id, g1618_order_id, oldsmm_order_id, apiowner_order_id, tiksta_order_id, smmraja_order_id, smmtake_order_id, quickmedia_order_id, last_status_check, created_at';

    const runFlexibleQueries = async (cols) => {
        const queries = [];
        if (numericIds.length > 0) {
            queries.push(
                supabase
                    .from('orders')
                    .select(cols)
                    .in('api_order_id', numericIds)
                    .eq('user_id', user.id)
            );
        }
        if (uuidIds.length > 0) {
            queries.push(
                supabase
                    .from('orders')
                    .select(cols)
                    .in('id', uuidIds)
                    .eq('user_id', user.id)
            );
        }
        return queries.length > 0 ? Promise.all(queries) : [];
    };

    if (numericIds.length === 0 && uuidIds.length === 0) return new Map();

    let results = await runFlexibleQueries(`${baseOrderCols}, auto_complete_at`);
    if (results.some(r => r.error && isMissingAutoCompleteColumnError(r.error))) {
        results = await runFlexibleQueries(baseOrderCols);
    }

    const byRequestedId = new Map();

    for (const res of results) {
        for (const row of res.data || []) {
            // Double-check ownership in application memory as defense-in-depth
            if (row.user_id !== user.id) continue;
            if (row.api_order_id != null) {
                byRequestedId.set(String(row.api_order_id), row);
            }
            if (row.id) {
                byRequestedId.set(String(row.id), row);
            }
        }
    }

    return byRequestedId;
}

/* ========================================================================= *
 * ACTION 1: services
 * ========================================================================= */
async function handleServicesAction(supabase, user) {
    let serviceQuery = supabase
        .from('services')
        .select('id, api_service_id, api_service_type, name, platform, service_type, rate, rate_unit, min_quantity, max_quantity, enabled, seller_only, refill_enabled, cancel_enabled, display_order, created_at')
        .eq('enabled', true);

    if (user.role === 'seller') {
        serviceQuery = serviceQuery.eq('seller_only', true);
    } else if (user.role !== 'admin' && user.role !== 'superadmin') {
        serviceQuery = serviceQuery.eq('seller_only', false);
    }

    const [servicesRes, packagesRes] = await Promise.all([
        serviceQuery.order('display_order', { ascending: true }).order('api_service_id', { ascending: true }),
        supabase
            .from('promotion_packages')
            .select('id, api_service_id, api_service_type, name, platform, service_type, quantity, price, enabled, refill_enabled, cancel_enabled, display_order, created_at')
            .eq('enabled', true)
            .order('display_order', { ascending: true })
            .order('api_service_id', { ascending: true })
    ]);

    const responseList = [];

    for (const s of servicesRes.data || []) {
        const ratePerUnit = Number(s.rate || 0);
        const rateUnit = Number(s.rate_unit) || 1000;
        const normalizedRatePer1000 = (ratePerUnit * 1000) / rateUnit;
        const resolvedType = resolveServiceApiType(s, false);

        responseList.push({
            service: Number(s.api_service_id),
            name: s.name,
            type: resolvedType,
            category: formatCategoryName(s),
            rate: formatRateString(normalizedRatePer1000),
            min: String(s.min_quantity || 10),
            max: String(s.max_quantity || 10000),
            refill: s.refill_enabled !== false,
            cancel: s.cancel_enabled !== false,
            ...(resolvedType === 'Custom Comments' || resolvedType === 'Custom Comments Package'
                ? { requires_comments: true }
                : {})
        });
    }

    for (const p of packagesRes.data || []) {
        const resolvedType = resolveServiceApiType(p, true);
        responseList.push({
            service: Number(p.api_service_id),
            name: p.name,
            type: resolvedType,
            category: `${p.platform ? p.platform.charAt(0).toUpperCase() + p.platform.slice(1) : 'Special'} - Promotion Packages`,
            rate: formatRateString(p.price),
            min: String(p.quantity || 1),
            max: String(p.quantity || 1),
            refill: p.refill_enabled === true,
            cancel: p.cancel_enabled !== false,
            ...(resolvedType === 'Custom Comments' || resolvedType === 'Custom Comments Package'
                ? { requires_comments: true }
                : {})
        });
    }

    return responseList;
}

/* ========================================================================= *
 * ACTION 2: add (Supports all 15 SMM Order Types)
 * ========================================================================= */
async function handleAddOrderAction(req, supabase, user, params) {
    const rawServiceId = coerceScalarString(params.service).trim();
    if (!rawServiceId) {
        return { error: 'Incorrect service ID', httpStatus: 400 };
    }

    const isNumericService = /^\d+$/.test(rawServiceId);
    const uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

    let serviceRecord = null;
    let packageRecord = null;

    if (isNumericService) {
        const numId = Number(rawServiceId);
        if (!Number.isSafeInteger(numId) || numId <= 0 || numId > PG_INT4_MAX) {
            return { error: 'Incorrect service ID', httpStatus: 400 };
        }
        const { data: svc } = await supabase
            .from('services')
            .select('*')
            .eq('api_service_id', numId)
            .eq('enabled', true)
            .maybeSingle();

        if (svc) {
            serviceRecord = svc;
        } else {
            const { data: pkg } = await supabase
                .from('promotion_packages')
                .select('*')
                .eq('api_service_id', numId)
                .eq('enabled', true)
                .maybeSingle();
            if (pkg) packageRecord = pkg;
        }
    } else if (uuidRegex.test(rawServiceId)) {
        const { data: svc } = await supabase
            .from('services')
            .select('*')
            .eq('id', rawServiceId)
            .eq('enabled', true)
            .maybeSingle();
        if (svc) {
            serviceRecord = svc;
        } else {
            const { data: pkg } = await supabase
                .from('promotion_packages')
                .select('*')
                .eq('id', rawServiceId)
                .eq('enabled', true)
                .maybeSingle();
            if (pkg) packageRecord = pkg;
        }
    } else {
        return { error: 'Incorrect service ID', httpStatus: 400 };
    }

    if (!serviceRecord && !packageRecord) {
        return { error: 'Incorrect service ID', httpStatus: 404 };
    }

    // Enforce seller_only role check on services
    if (serviceRecord) {
        if (user.role === 'seller' && !serviceRecord.seller_only) {
            return { error: 'Incorrect service ID', httpStatus: 404 };
        }
        if (user.role !== 'seller' && user.role !== 'admin' && user.role !== 'superadmin' && serviceRecord.seller_only) {
            return { error: 'Incorrect service ID', httpStatus: 404 };
        }
    }

    const item = serviceRecord || packageRecord;
    const isPackage = Boolean(packageRecord);
    const resolvedOrderType = resolveServiceApiType(item, isPackage);

    // Determine effective order type if caller explicitly supplied type-specific parameters
    let effectiveType = resolvedOrderType;
    if (effectiveType === 'Default') {
        if (params.type_of_traffic !== undefined || params.country !== undefined || params.device !== undefined) {
            effectiveType = 'Web Traffic';
        } else if (params.min !== undefined && params.max !== undefined && params.delay !== undefined) {
            effectiveType = 'Subscriptions';
        } else if (params.answer_number !== undefined) {
            effectiveType = 'Poll';
        } else if (params.groups !== undefined) {
            effectiveType = 'Invites from Groups';
        } else if (params.media !== undefined) {
            effectiveType = 'Mentions Media Likers';
        } else if (params.hashtag !== undefined) {
            effectiveType = 'Mentions Hashtag';
        } else if (params.usernames !== undefined && params.hashtags !== undefined) {
            effectiveType = 'Mentions with Hashtags';
        } else if (params.usernames !== undefined && (params.quantity === undefined || params.quantity === '')) {
            effectiveType = 'Mentions Custom List';
        } else if (params.usernames !== undefined) {
            effectiveType = 'Mentions';
        } else if (params.username !== undefined && params.link !== undefined) {
            effectiveType = 'Comment Likes';
        } else if (params.comments !== undefined && (params.quantity === undefined || params.quantity === '')) {
            effectiveType = 'Custom Comments';
        }
    }

    // Strict integer validation for quantity if supplied (F-09: reject decimals like 1000.9 or 5.5)
    const hasQuantityParam = params.quantity !== undefined && params.quantity !== null && coerceScalarString(params.quantity).trim() !== '';
    let quantity = null;
    if (hasQuantityParam) {
        quantity = parseStrictPositiveInt(params.quantity);
        if (quantity === null) {
            return { error: 'Missing or invalid parameter: quantity', httpStatus: 400 };
        }
    }

    const extraOrderParams = {};
    let rawLink = params.link !== undefined && params.link !== null ? coerceScalarString(params.link).trim() : '';

    switch (effectiveType) {
        case 'Subscriptions': {
            const username = sanitizeTextInput(params.username, false);
            if (!username) return { error: 'Missing required parameter: username', httpStatus: 400 };
            const minVal = parseStrictPositiveInt(params.min);
            const maxVal = parseStrictPositiveInt(params.max);
            if (minVal === null) return { error: 'Invalid or missing parameter: min', httpStatus: 400 };
            if (maxVal === null || maxVal < minVal) return { error: 'Invalid or missing parameter: max', httpStatus: 400 };
            if (params.delay === undefined || params.delay === null || coerceScalarString(params.delay).trim() === '') {
                return { error: 'Missing required parameter: delay', httpStatus: 400 };
            }
            const delayVal = parseStrictNonNegativeInt(params.delay);
            if (delayVal === null || !VALID_SUBSCRIPTION_DELAYS.has(delayVal)) {
                return { error: 'Invalid delay value', httpStatus: 400 };
            }
            extraOrderParams.username = username;
            extraOrderParams.min = minVal;
            extraOrderParams.max = maxVal;
            extraOrderParams.delay = delayVal;
            if (params.posts !== undefined && coerceScalarString(params.posts).trim() !== '') {
                const postsVal = parseStrictPositiveInt(params.posts);
                if (postsVal === null) return { error: 'Invalid parameter: posts', httpStatus: 400 };
                extraOrderParams.posts = postsVal;
            }
            if (params.old_posts !== undefined && coerceScalarString(params.old_posts).trim() !== '') {
                const oldPostsVal = parseStrictNonNegativeInt(params.old_posts);
                if (oldPostsVal === null) return { error: 'Invalid parameter: old_posts', httpStatus: 400 };
                extraOrderParams.old_posts = oldPostsVal;
            }
            if (params.expiry !== undefined && coerceScalarString(params.expiry).trim() !== '') {
                extraOrderParams.expiry = sanitizeTextInput(params.expiry, false);
            }
            if (!rawLink) {
                rawLink = username.startsWith('http') ? username : `https://instagram.com/${username.replace(/^@/, '')}`;
            }
            if (!quantity) {
                const totalPosts = (extraOrderParams.posts || 1) + (extraOrderParams.old_posts || 0);
                quantity = maxVal * Math.max(1, totalPosts);
            }
            break;
        }

        case 'Package': {
            if (!rawLink) return { error: 'Missing required parameter: link', httpStatus: 400 };
            const fixedPackageQty = isPackage
                ? Number(packageRecord.quantity || 1)
                : Number(serviceRecord.min_quantity || 1);
            // F-09: Enforce published min == max bounds on Package services if caller passes quantity
            if (hasQuantityParam && quantity !== fixedPackageQty) {
                if (quantity < fixedPackageQty) {
                    return { error: `Quantity must be at least ${fixedPackageQty}`, httpStatus: 400 };
                }
                return { error: `Quantity cannot exceed ${fixedPackageQty}`, httpStatus: 400 };
            }
            quantity = fixedPackageQty;
            break;
        }

        case 'Custom Comments Package': {
            if (!rawLink) return { error: 'Missing required parameter: link', httpStatus: 400 };
            const cleanComments = sanitizeTextInput(params.comments, true);
            if (!cleanComments || countListLines(cleanComments) === 0) {
                return { error: 'Missing required parameter: comments', httpStatus: 400 };
            }
            extraOrderParams.comments = cleanComments;
            const fixedPkgQty = isPackage
                ? Number(packageRecord.quantity || countListLines(cleanComments))
                : Number(serviceRecord.min_quantity || countListLines(cleanComments));
            if (hasQuantityParam && quantity !== fixedPkgQty) {
                if (quantity < fixedPkgQty) {
                    return { error: `Quantity must be at least ${fixedPkgQty}`, httpStatus: 400 };
                }
                return { error: `Quantity cannot exceed ${fixedPkgQty}`, httpStatus: 400 };
            }
            quantity = fixedPkgQty;
            break;
        }

        case 'Custom Comments': {
            if (!rawLink) return { error: 'Missing required parameter: link', httpStatus: 400 };
            const cleanComments = sanitizeTextInput(params.comments, true);
            const commentCount = countListLines(cleanComments);
            if (commentCount === 0) {
                return { error: 'Missing required parameter: comments', httpStatus: 400 };
            }
            extraOrderParams.comments = cleanComments;
            if (!quantity) {
                quantity = commentCount;
            }
            break;
        }

        case 'Mentions Custom List': {
            if (!rawLink) return { error: 'Missing required parameter: link', httpStatus: 400 };
            const cleanUsernames = sanitizeTextInput(params.usernames, true);
            const usernamesCount = countListLines(cleanUsernames);
            if (usernamesCount === 0) {
                return { error: 'Missing required parameter: usernames', httpStatus: 400 };
            }
            extraOrderParams.usernames = cleanUsernames;
            if (!quantity) {
                quantity = usernamesCount;
            }
            break;
        }

        case 'Mentions': {
            if (!rawLink) return { error: 'Missing required parameter: link', httpStatus: 400 };
            if (!quantity) return { error: 'Missing or invalid parameter: quantity', httpStatus: 400 };
            const cleanUsernames = sanitizeTextInput(params.usernames, true);
            if (countListLines(cleanUsernames) === 0) {
                return { error: 'Missing required parameter: usernames', httpStatus: 400 };
            }
            extraOrderParams.usernames = cleanUsernames;
            break;
        }

        case 'Mentions with Hashtags': {
            if (!rawLink) return { error: 'Missing required parameter: link', httpStatus: 400 };
            if (!quantity) return { error: 'Missing or invalid parameter: quantity', httpStatus: 400 };
            const cleanUsernames = sanitizeTextInput(params.usernames, true);
            const cleanHashtags = sanitizeTextInput(params.hashtags, true);
            if (countListLines(cleanUsernames) === 0) {
                return { error: 'Missing required parameter: usernames', httpStatus: 400 };
            }
            if (countListLines(cleanHashtags) === 0) {
                return { error: 'Missing required parameter: hashtags', httpStatus: 400 };
            }
            extraOrderParams.usernames = cleanUsernames;
            extraOrderParams.hashtags = cleanHashtags;
            break;
        }

        case 'Mentions Hashtag': {
            if (!rawLink) return { error: 'Missing required parameter: link', httpStatus: 400 };
            if (!quantity) return { error: 'Missing or invalid parameter: quantity', httpStatus: 400 };
            const cleanHashtag = sanitizeTextInput(params.hashtag, false);
            if (!cleanHashtag) {
                return { error: 'Missing required parameter: hashtag', httpStatus: 400 };
            }
            extraOrderParams.hashtag = cleanHashtag;
            break;
        }

        case 'Mentions User Followers': {
            if (!rawLink) return { error: 'Missing required parameter: link', httpStatus: 400 };
            if (!quantity) return { error: 'Missing or invalid parameter: quantity', httpStatus: 400 };
            const cleanUsername = sanitizeTextInput(params.username, false);
            if (!cleanUsername) {
                return { error: 'Missing required parameter: username', httpStatus: 400 };
            }
            extraOrderParams.username = cleanUsername;
            break;
        }

        case 'Mentions Media Likers': {
            if (!rawLink) return { error: 'Missing required parameter: link', httpStatus: 400 };
            if (!quantity) return { error: 'Missing or invalid parameter: quantity', httpStatus: 400 };
            const cleanMedia = sanitizeTextInput(params.media, false);
            if (!cleanMedia) {
                return { error: 'Missing required parameter: media', httpStatus: 400 };
            }
            extraOrderParams.media = cleanMedia;
            break;
        }

        case 'Comment Likes': {
            if (!rawLink) return { error: 'Missing required parameter: link', httpStatus: 400 };
            if (!quantity) return { error: 'Missing or invalid parameter: quantity', httpStatus: 400 };
            const cleanUsername = sanitizeTextInput(params.username, false);
            if (!cleanUsername) {
                return { error: 'Missing required parameter: username', httpStatus: 400 };
            }
            extraOrderParams.username = cleanUsername;
            break;
        }

        case 'Poll': {
            if (!rawLink) return { error: 'Missing required parameter: link', httpStatus: 400 };
            if (!quantity) return { error: 'Missing or invalid parameter: quantity', httpStatus: 400 };
            const cleanAnswer = sanitizeTextInput(params.answer_number, false);
            if (!cleanAnswer) {
                return { error: 'Missing required parameter: answer_number', httpStatus: 400 };
            }
            extraOrderParams.answer_number = cleanAnswer;
            break;
        }

        case 'Invites from Groups': {
            if (!rawLink) return { error: 'Missing required parameter: link', httpStatus: 400 };
            if (!quantity) return { error: 'Missing or invalid parameter: quantity', httpStatus: 400 };
            const cleanGroups = sanitizeTextInput(params.groups, true);
            if (countListLines(cleanGroups) === 0) {
                return { error: 'Missing required parameter: groups', httpStatus: 400 };
            }
            extraOrderParams.groups = cleanGroups;
            break;
        }

        case 'Web Traffic': {
            if (!rawLink) return { error: 'Missing required parameter: link', httpStatus: 400 };
            if (!quantity) return { error: 'Missing or invalid parameter: quantity', httpStatus: 400 };
            const cleanCountry = sanitizeTextInput(params.country, false);
            if (!cleanCountry) {
                return { error: 'Missing required parameter: country', httpStatus: 400 };
            }
            const deviceVal = parseStrictPositiveInt(params.device);
            if (deviceVal === null || deviceVal < 1 || deviceVal > 5) {
                return { error: 'Invalid or missing parameter: device (must be 1..5)', httpStatus: 400 };
            }
            const trafficType = parseStrictPositiveInt(params.type_of_traffic);
            if (trafficType === null || trafficType < 1 || trafficType > 3) {
                return { error: 'Invalid or missing parameter: type_of_traffic (must be 1..3)', httpStatus: 400 };
            }
            const cleanKeyword = sanitizeTextInput(params.google_keyword, false);
            const cleanReferrer = sanitizeTextInput(params.referring_url, false);
            if (trafficType === 1 && !cleanKeyword) {
                return { error: 'Missing required parameter: google_keyword (required when type_of_traffic = 1)', httpStatus: 400 };
            }
            if (trafficType === 2 && !cleanReferrer) {
                return { error: 'Missing required parameter: referring_url (required when type_of_traffic = 2)', httpStatus: 400 };
            }
            extraOrderParams.country = cleanCountry;
            extraOrderParams.device = deviceVal;
            extraOrderParams.type_of_traffic = trafficType;
            if (cleanKeyword) extraOrderParams.google_keyword = cleanKeyword;
            if (cleanReferrer) extraOrderParams.referring_url = cleanReferrer;
            break;
        }

        case 'Default':
        default: {
            if (!rawLink) return { error: 'Missing required parameter: link', httpStatus: 400 };
            if (!quantity) return { error: 'Missing or invalid parameter: quantity', httpStatus: 400 };
            if (params.comments) {
                const cleanComments = sanitizeTextInput(params.comments, true);
                if (cleanComments) extraOrderParams.comments = cleanComments;
            }
            break;
        }
    }

    // Optional drip-feed runs & interval (strictly validated as integers)
    let runs = null;
    let interval = null;
    if (params.runs !== undefined && params.runs !== null && coerceScalarString(params.runs).trim() !== '') {
        runs = parseStrictPositiveInt(params.runs);
        if (runs === null) return { error: 'Invalid parameter: runs', httpStatus: 400 };
        extraOrderParams.runs = runs;
    }
    if (params.interval !== undefined && params.interval !== null && coerceScalarString(params.interval).trim() !== '') {
        interval = parseStrictNonNegativeInt(params.interval);
        if (interval === null) return { error: 'Invalid parameter: interval', httpStatus: 400 };
        extraOrderParams.interval = interval;
    }

    // Validate and sanitize link (F-05, F-08, N-01)
    const linkCheck = validateAndCleanApiLink(rawLink);
    if (!linkCheck.valid) {
        return { error: linkCheck.error, httpStatus: 400 };
    }
    const cleanedLink = linkCheck.link;

    const serviceUrlType = item.url_type || null;
    if (effectiveType !== 'Subscriptions' && serviceUrlType) {
        const urlValidation = validateUrlForService(cleanedLink, serviceUrlType);
        if (!urlValidation.valid) {
            return { error: urlValidation.message, httpStatus: 400 };
        }
    }

    // Validate min/max quantity across all services (F-09)
    const minQty = isPackage ? Number(packageRecord.quantity || 1) : Number(serviceRecord.min_quantity || 0);
    const maxQty = isPackage ? Number(packageRecord.quantity || 1) : Number(serviceRecord.max_quantity || 0);

    if (effectiveType !== 'Subscriptions') {
        if (minQty > 0 && quantity < minQty) {
            return { error: `Quantity must be at least ${minQty}`, httpStatus: 400 };
        }
        if (maxQty > 0 && quantity > maxQty) {
            return { error: `Quantity cannot exceed ${maxQty}`, httpStatus: 400 };
        }
    }

    const effectiveQuantity = runs && runs > 1 ? quantity * runs : quantity;

    // Calculate authoritative cost in GHS
    let calculatedTotalCost = 0;
    if (isPackage) {
        const basePkgPrice = Number(packageRecord.price);
        calculatedTotalCost = Math.round(basePkgPrice * (runs && runs > 1 ? runs : 1) * 100) / 100;
    } else {
        const ratePerUnit = Number(serviceRecord.rate);
        const rateUnit = Number(serviceRecord.rate_unit) || 1000;
        calculatedTotalCost = Math.round(((ratePerUnit * Number(effectiveQuantity)) / rateUnit) * 100) / 100;
    }

    if (isNaN(calculatedTotalCost) || calculatedTotalCost <= 0) {
        return { error: 'Invalid calculated cost for service', httpStatus: 400 };
    }

    // Rate limit check for order placement (max 30 API orders/min per user)
    const orderRl = await consumeRateLimit(`smm:ratelimit:apiv2:orders:${user.id}`, ORDER_RATE_LIMIT_PER_MIN, 60);
    if (!orderRl.allowed) {
        return { error: 'Too many requests. Please slow down.', httpStatus: 429, rateLimit: orderRl };
    }

    const hashData = `apiv2-${user.id}-${item.id}-${cleanedLink}-${effectiveQuantity}-${Math.floor(Date.now() / 15000)}`;
    const idempotencyHash = crypto.createHash('md5').update(hashData).digest('hex');

    // Atomic balance deduction and order creation
    const { data: rpcResult, error: rpcError } = await supabase.rpc('create_secure_order', {
        p_user_id: user.id,
        p_service_id: serviceRecord ? serviceRecord.id : null,
        p_package_id: packageRecord ? packageRecord.id : null,
        p_link: cleanedLink,
        p_quantity: parseInt(effectiveQuantity, 10),
        p_total_cost: calculatedTotalCost,
        p_idempotency_key: idempotencyHash
    });

    if (rpcError || !rpcResult?.success) {
        const rawErrMsg = rpcError?.message || rpcResult?.message || 'Failed to place order';
        // Never leak raw PostgreSQL driver errors
        const safeErrMsg = /unicode|syntax error|postgres|violates|relation/i.test(rawErrMsg)
            ? 'Bad link'
            : rawErrMsg;
        const isConflict = /insufficient balance|duplicate order|active order/i.test(safeErrMsg);
        return {
            error: safeErrMsg,
            httpStatus: isConflict ? 409 : 400
        };
    }

    const order_id = rpcResult.order_id;
    let api_order_id = rpcResult.api_order_id;
    if (!api_order_id) {
        const { data: ordRow } = await supabase.from('orders').select('api_order_id').eq('id', order_id).maybeSingle();
        api_order_id = ordRow?.api_order_id;
    }

    const serviceItemName = item.name || 'SMM Service';
    const commentsValue = extraOrderParams.comments || null;
    const autoCompleteAt = resolveAutoCompleteAt(item);
    const orderQuantityMax = isPackage ? resolvePackageQuantityMax(item, effectiveQuantity) : null;

    // Persist API order metadata (fallback if quantity_max is not migrated yet)
    await updateOrderWithAutoCompleteFallback(
        (payload) => supabase.from('orders').update(payload).eq('id', order_id).eq('user_id', user.id),
        {
            service_name: serviceItemName,
            comments: commentsValue,
            runs: runs,
            interval: interval,
            api_order_params: {
                source: 'api_v2',
                order_type: effectiveType,
                ...extraOrderParams
            },
            ...(orderQuantityMax ? { quantity_max: orderQuantityMax } : {})
        }
    );

    // Record transaction for the order
    try {
        await supabase.from('transactions').insert({
            user_id: user.id,
            type: 'order',
            amount: -calculatedTotalCost,
            status: 'approved',
            description: `API Order #${api_order_id || order_id} (${serviceItemName})`,
            order_id: String(order_id)
        });
    } catch {
        // Non-critical if transaction already logged
    }

    // 1. Check PC Automation routing
    const isPcRouted =
        Boolean(item.send_to_pc) ||
        item.provider === 'tiktok_motion' ||
        item.custom_provider_service_ids?.tiktok_motion !== undefined ||
        String(item.service_type || '').toLowerCase().startsWith('tiktok_motion');

    if (isPcRouted) {
        let pcAction = 'like';
        if (item.custom_provider_service_ids?.tiktok_motion) {
            pcAction = item.custom_provider_service_ids.tiktok_motion;
        } else if (
            String(item.service_type || '').toLowerCase().includes('save') ||
            String(item.name || '').toLowerCase().includes('save') ||
            String(item.name || '').toLowerCase().includes('favorite')
        ) {
            pcAction = 'save';
        }

        await updateOrderWithAutoCompleteFallback(
            (payload) => supabase.from('orders').update(payload).eq('id', order_id).eq('user_id', user.id),
            {
                status: 'processing',
                dynamic_provider: 'tiktok_motion',
                dynamic_order_id: `motion_${order_id}`,
                submitted_at: new Date().toISOString(),
                comments: pcAction,
                last_status_check: new Date().toISOString(),
                ...(autoCompleteAt ? { auto_complete_at: autoCompleteAt } : {})
            }
        );

        try {
            await dispatchMotionOrder({
                order_id: String(order_id),
                service_name: serviceItemName,
                action: pcAction,
                link: cleanedLink,
                quantity: parseInt(effectiveQuantity, 10),
                total_cost: calculatedTotalCost
            });
        } catch (err) {
            console.error('[API v2] TikTok Motion dispatch error:', err.message);
        }

        return { order: Number(api_order_id) };
    }

    // 2. Check Telegram Worker routing
    const isTelegramRouted =
        Boolean(item.send_to_telegram) ||
        String(item.service_type || '').toLowerCase().includes('comment') ||
        String(item.name || '').toLowerCase().includes('comment');

    if (isTelegramRouted) {
        await updateOrderWithAutoCompleteFallback(
            (payload) => supabase.from('orders').update(payload).eq('id', order_id).eq('user_id', user.id),
            {
                status: 'processing',
                submitted_at: new Date().toISOString(),
                last_status_check: new Date().toISOString(),
                ...(autoCompleteAt ? { auto_complete_at: autoCompleteAt } : {})
            }
        );

        try {
            await broadcastCommentOrder({
                order_id: String(order_id),
                service_name: serviceItemName,
                platform: item.platform || 'social',
                link: cleanedLink,
                quantity: parseInt(effectiveQuantity, 10),
                comments: commentsValue || ''
            });
        } catch (err) {
            console.error('[API v2] Telegram broadcast error:', err.message);
        }

        return { order: Number(api_order_id) };
    }

    // 3. Resolve Upstream Provider(s)
    const activeDynamicProviders = await getActiveDynamicProviders().catch(() => []);
    let comboComponents = [];

    if (item.is_combo) {
        if (Array.isArray(item.combo_smmgen_service_ids) && item.combo_smmgen_service_ids.length > 0) {
            comboComponents = item.combo_smmgen_service_ids.map(sid => ({
                provider: 'smmgen',
                service_id: String(sid)
            }));
        } else if (Array.isArray(item.combo_service_ids) && item.combo_service_ids.length > 0) {
            const compIds = item.combo_service_ids.map(c => (typeof c === 'object' && c !== null ? c.id : c)).filter(Boolean);
            const { data: compServices } = await supabase
                .from('services')
                .select('id, smmgen_service_id, smmcost_service_id, jbsmmpanel_service_id, worldofsmm_service_id, g1618_service_id, oldsmm_service_id, apiowner_service_id, tiksta_service_id, smmraja_service_id, smmtake_service_id, quickmedia_service_id, custom_provider_service_ids')
                .in('id', compIds);

            for (const cid of compIds) {
                const cs = (compServices || []).find(s => s.id === cid);
                if (cs) {
                    const resolved = resolveItemProvider(cs, activeDynamicProviders);
                    if (resolved.provider && resolved.provider_service_id) {
                        comboComponents.push({
                            provider: resolved.provider,
                            service_id: String(resolved.provider_service_id)
                        });
                    }
                }
            }
        }
    } else {
        const resolved = resolveItemProvider(item, activeDynamicProviders);
        if (resolved.provider && resolved.provider_service_id) {
            comboComponents = [{ provider: resolved.provider, service_id: String(resolved.provider_service_id) }];
        }
    }

    if (comboComponents.length > 0) {
        await supabase.from('orders').update({
            status: 'processing',
            submitted_at: new Date().toISOString()
        }).eq('id', order_id).eq('user_id', user.id);

        const componentResults = [];
        let someSuccess = false;
        let allFailed = true;
        let lastError = null;
        let lastErrorDetails = null;

        for (const component of comboComponents) {
            try {
                const providerResponse = await placeProviderOrderExtended(component.provider, {
                    service: component.service_id,
                    link: cleanedLink,
                    quantity,
                    ...extraOrderParams
                });

                const extId = extractOrderId(providerResponse);
                if (extId) {
                    someSuccess = true;
                    allFailed = false;
                    componentResults.push({
                        provider: component.provider,
                        service_id: component.service_id,
                        provider_order_id: String(extId),
                        status: 'success'
                    });
                } else {
                    const errMsg = providerResponse?.error || providerResponse?.message || 'Unknown provider error';
                    lastError = errMsg;
                    lastErrorDetails = providerResponse;
                    componentResults.push({
                        provider: component.provider,
                        service_id: component.service_id,
                        provider_order_id: null,
                        status: 'failed',
                        error: errMsg
                    });
                }
            } catch (provErr) {
                lastError = provErr.message;
                lastErrorDetails = provErr.providerDetails || null;
                componentResults.push({
                    provider: component.provider,
                    service_id: component.service_id,
                    provider_order_id: null,
                    status: 'failed',
                    error: provErr.message
                });
            }
        }

        const updateData = {
            submitted_at: new Date().toISOString(),
            component_provider_order_ids: componentResults,
            last_status_check: new Date().toISOString()
        };

        for (const resItem of componentResults) {
            if (resItem.status === 'success' && resItem.provider_order_id) {
                const p = resItem.provider;
                const pid = resItem.provider_order_id;
                if (PROVIDER_ID_FIELDS[p]) {
                    updateData[PROVIDER_ID_FIELDS[p]] = p === 'jbsmmpanel' ? parseInt(pid, 10) || null : pid;
                } else {
                    updateData.dynamic_provider = p;
                    updateData.dynamic_order_id = pid;
                }
            }
        }

        if (allFailed) {
            const errorType = classifyProviderError(lastError, lastErrorDetails);
            updateData.status = 'failed';
            updateData.last_provider_error = lastError || errorType;
            updateData.provider_error_details = {
                error_classification: errorType,
                error: lastError,
                details: lastErrorDetails
            };
            await supabase.from('orders').update(updateData).eq('id', order_id).eq('user_id', user.id);

            // Auto-refund failed upstream placement
            await supabase.rpc('process_automatic_refund', {
                p_order_id: String(order_id),
                p_refund_amount: calculatedTotalCost,
                p_refund_type: 'full',
                p_remains: 0,
                p_provider_error: lastError || 'Provider failed to place order',
                p_error_details: JSON.stringify({
                    components: componentResults,
                    error: lastError,
                    details: lastErrorDetails
                })
            });

            return {
                error: lastError || 'Failed to place order with upstream provider',
                httpStatus: 400
            };
        }

        const failedComponents = componentResults.filter(r => r.status === 'failed');
        if (someSuccess && failedComponents.length > 0) {
            updateData.status = 'partial';
            const failedFraction = failedComponents.length / comboComponents.length;
            const partialRefundAmount = Math.round((calculatedTotalCost * failedFraction + Number.EPSILON) * 100) / 100;
            if (partialRefundAmount > 0) {
                await supabase.rpc('process_automatic_refund', {
                    p_order_id: String(order_id),
                    p_refund_amount: partialRefundAmount,
                    p_refund_type: 'partial',
                    p_remains: 0,
                    p_provider_error: lastError || 'Partial combo component placement failure'
                });
            }
        } else {
            updateData.status = 'processing';
        }

        if (autoCompleteAt) {
            updateData.auto_complete_at = autoCompleteAt;
        }

        await updateOrderWithAutoCompleteFallback(
            (payload) => supabase.from('orders').update(payload).eq('id', order_id).eq('user_id', user.id),
            updateData
        );
    } else if (autoCompleteAt) {
        const nowIso = new Date().toISOString();
        await updateOrderWithAutoCompleteFallback(
            (payload) => supabase.from('orders').update(payload).eq('id', order_id).eq('user_id', user.id),
            {
                status: 'processing',
                submitted_at: nowIso,
                last_status_check: nowIso,
                last_provider_error: null,
                auto_complete_at: autoCompleteAt
            }
        );
    }

    await logUserAction({
        user_id: user.id,
        action_type: 'api_v2_order_placed',
        entity_type: 'order',
        entity_id: String(order_id),
        description: `SMM v2 API order #${api_order_id} placed (${effectiveType})`,
        metadata: {
            api_order_id,
            service_id: item.id,
            api_service_id: item.api_service_id,
            order_type: effectiveType,
            quantity: effectiveQuantity,
            total_cost: calculatedTotalCost
        },
        req
    }).catch(() => {});

    return { order: Number(api_order_id) };
}

/* ========================================================================= *
 * ACTION 3: status (Single `order` & Multiple `orders`)
 * ========================================================================= */
async function syncOrderLiveStatus(supabase, order) {
    const currentStatus = String(order.status || 'pending').toLowerCase();
    if (!['pending', 'processing', 'in progress'].includes(currentStatus)) {
        return order;
    }

    if (order.auto_complete_at && new Date(order.auto_complete_at).getTime() <= Date.now()) {
        const completedRows = await completeDueOrders(supabase, {
            orderIds: [order.id],
            userId: order.user_id
        }).catch(() => []);
        if (completedRows.length > 0) {
            order.status = 'completed';
            order.completed_at = completedRows[0].completed_at;
            return order;
        }
    }

    // Respect recent status checks (<25s) in DB to prevent upstream & cache churn on repeated polls
    if (order.last_status_check && (Date.now() - new Date(order.last_status_check).getTime()) < 25000) {
        return order;
    }

    const target = resolveOrderUpstreamTarget(order);
    if (!target) return order;

    const cacheKey = `smm:apiv2:status:${target.provider}:${target.provider_order_id}`;
    let statusInfo = getMemoryCached(cacheKey);

    if (!statusInfo) {
        try {
            const { apiUrl, apiKey, isJson } = await resolveProviderConnection(target.provider);
            if (!apiKey || String(apiKey).includes('PLACEHOLDER')) return order;

            const payload = {
                key: apiKey,
                action: 'status',
                order: String(target.provider_order_id)
            };

            const controller = new AbortController();
            const timeoutId = setTimeout(() => controller.abort(), 6000);
            const response = await fetch(apiUrl, {
                method: 'POST',
                headers: { 'Content-Type': isJson ? 'application/json' : 'application/x-www-form-urlencoded' },
                body: isJson ? JSON.stringify(payload) : new URLSearchParams(payload).toString(),
                signal: controller.signal
            });
            clearTimeout(timeoutId);

            if (response.ok) {
                statusInfo = await response.json().catch(() => null);
                if (statusInfo && !statusInfo.error) {
                    setMemoryCached(cacheKey, statusInfo, 30);
                }
            }
        } catch {
            return order;
        }
    }

    if (!statusInfo || statusInfo.error) return order;

    const rawStatus = statusInfo.status || statusInfo.Status;
    const mapper = STATUS_MAPPERS[target.provider] || mapSMMGenStatus;
    const mappedStatus = rawStatus ? mapper(rawStatus) : order.status;

    const parsedStartCount = statusInfo.start_count !== undefined && statusInfo.start_count !== null
        ? parseInt(statusInfo.start_count, 10)
        : order.start_count;
    const parsedRemains = statusInfo.remains !== undefined && statusInfo.remains !== null
        ? parseInt(statusInfo.remains, 10)
        : order.remains;

    const updateFields = {
        last_status_check: new Date().toISOString()
    };

    if (!isNaN(parsedStartCount) && parsedStartCount !== null) {
        updateFields.start_count = parsedStartCount;
        order.start_count = parsedStartCount;
    }
    if (!isNaN(parsedRemains) && parsedRemains !== null) {
        updateFields.remains = parsedRemains;
        order.remains = parsedRemains;
    }

    if (mappedStatus && mappedStatus !== order.status) {
        const shouldRefund = ['canceled', 'cancelled', 'refunded', 'refunds', 'partial'].includes(mappedStatus) &&
            order.status !== 'refunded' &&
            String(order.refund_status || '').toLowerCase() !== 'succeeded';

        let refundSucceeded = false;
        if (shouldRefund) {
            let refundAmount = 0;
            let refundType = 'full';
            const remainsVal = !isNaN(parsedRemains) && parsedRemains !== null ? parsedRemains : 0;

            if (['canceled', 'cancelled', 'refunded', 'refunds'].includes(mappedStatus)) {
                refundAmount = Number(order.total_cost || 0);
                refundType = 'full';
            } else if (mappedStatus === 'partial') {
                const qty = parseInt(order.quantity || 1, 10);
                const cost = parseFloat(order.total_cost || 0);
                if (remainsVal > 0 && qty > 0) {
                    refundAmount = Math.min(cost, Math.round(((cost / qty) * remainsVal + Number.EPSILON) * 100) / 100);
                    refundType = 'partial';
                }
            }

            if (refundAmount > 0) {
                const { data: refData } = await supabase.rpc('process_automatic_refund', {
                    p_order_id: order.id,
                    p_refund_amount: refundAmount,
                    p_refund_type: refundType,
                    p_remains: remainsVal
                });
                refundSucceeded = Boolean(refData?.success);
            }
        }

        if (!refundSucceeded) {
            updateFields.status = mappedStatus;
        }
        order.status = mappedStatus;
    }

    await supabase.from('orders').update(updateFields).eq('id', order.id).eq('user_id', order.user_id);
    return order;
}

function buildOrderStatusPayload(order) {
    const statusStr = formatSmmStatus(order.status);
    const qty = parseInt(order.quantity || 0, 10);
    let remainsVal = order.remains;
    if (remainsVal === undefined || remainsVal === null) {
        if (statusStr === 'Completed') remainsVal = 0;
        else remainsVal = qty;
    }

    return {
        charge: String(Number(order.total_cost || 0)),
        start_count: String(order.start_count ?? 0),
        status: statusStr,
        remains: String(remainsVal),
        currency: 'GHS'
    };
}

async function handleStatusAction(supabase, user, params) {
    const ordersParamStr = coerceScalarString(params.orders).trim();
    const orderParamStr = coerceScalarString(params.order).trim();
    const hasBulkOrders = ordersParamStr !== '';
    const hasSingleOrder = orderParamStr !== '';

    if (!hasBulkOrders && !hasSingleOrder) {
        return { error: 'Incorrect order ID', httpStatus: 400 };
    }

    if (hasBulkOrders) {
        const allIds = ordersParamStr
            .split(',')
            .map(s => s.trim())
            .filter(Boolean);

        if (allIds.length === 0) {
            return { error: 'Incorrect order ID', httpStatus: 400 };
        }
        // F-06: Reject batch requests exceeding 100 IDs instead of silently truncating
        if (allIds.length > MAX_BULK_IDS) {
            return { error: `Maximum ${MAX_BULK_IDS} IDs allowed per request`, httpStatus: 400 };
        }

        const ordersMap = await fetchOrdersByFlexibleIds(supabase, user, allIds);
        const uniqueOrders = [...new Set(ordersMap.values())];

        await Promise.all(uniqueOrders.slice(0, 25).map(o => syncOrderLiveStatus(supabase, o)));

        const responseObj = {};
        for (const reqId of allIds) {
            const ord = ordersMap.get(reqId);
            if (!ord || ord.user_id !== user.id) {
                responseObj[reqId] = { error: 'Incorrect order ID' };
            } else {
                responseObj[reqId] = buildOrderStatusPayload(ord);
            }
        }
        return responseObj;
    }

    // Single order status
    const ordersMap = await fetchOrdersByFlexibleIds(supabase, user, [orderParamStr]);
    const order = ordersMap.get(orderParamStr);

    if (!order || order.user_id !== user.id) {
        return { error: 'Incorrect order ID', httpStatus: 404 };
    }

    const syncedOrder = await syncOrderLiveStatus(supabase, order);
    return buildOrderStatusPayload(syncedOrder);
}

/* ========================================================================= *
 * ACTION 4: refill (Single `order` & Multiple `orders`)
 * ========================================================================= */
async function processSingleOrderRefill(supabase, user, order) {
    if (!order || order.user_id !== user.id) {
        return { error: 'Incorrect order ID', httpStatus: 404 };
    }

    const target = resolveOrderUpstreamTarget(order);
    let providerRefillId = null;

    if (target) {
        try {
            const rawResp = await createProviderRefill(target.provider, target.provider_order_id);
            const normalized = normalizeRefillCreateResponse(rawResp, [target.provider_order_id]);
            const outcome = normalized.get(String(target.provider_order_id));
            if (outcome?.error) {
                return { error: outcome.error, httpStatus: 409 };
            }
            providerRefillId = outcome?.refillId || null;
        } catch (err) {
            return { error: err.message || 'Refill is not available for this order', httpStatus: 409 };
        }
    }

    const { data: refillRow, error: insertError } = await supabase
        .from('order_refills')
        .insert({
            order_id: order.id,
            api_order_id: order.api_order_id || null,
            user_id: user.id,
            provider: target?.provider || null,
            provider_order_id: target?.provider_order_id || null,
            provider_refill_id: providerRefillId,
            status: 'Pending'
        })
        .select('id')
        .single();

    if (insertError || !refillRow) {
        return { error: 'Failed to create refill', httpStatus: 400 };
    }

    return { refillId: refillRow.id };
}

async function handleRefillAction(supabase, user, params) {
    const ordersParamStr = coerceScalarString(params.orders).trim();
    const orderParamStr = coerceScalarString(params.order).trim();
    const hasBulkOrders = ordersParamStr !== '';
    const hasSingleOrder = orderParamStr !== '';

    if (!hasBulkOrders && !hasSingleOrder) {
        return { error: 'Incorrect order ID', httpStatus: 400 };
    }

    if (hasBulkOrders) {
        const requestedIds = ordersParamStr
            .split(',')
            .map(s => s.trim())
            .filter(Boolean);

        if (requestedIds.length === 0) {
            return { error: 'Incorrect order ID', httpStatus: 400 };
        }
        if (requestedIds.length > MAX_BULK_IDS) {
            return { error: `Maximum ${MAX_BULK_IDS} IDs allowed per request`, httpStatus: 400 };
        }

        const ordersMap = await fetchOrdersByFlexibleIds(supabase, user, requestedIds);
        const results = [];

        for (const reqId of requestedIds) {
            const parsedOrderKey = /^\d+$/.test(reqId) ? Number(reqId) : reqId;
            const order = ordersMap.get(reqId);
            if (!order || order.user_id !== user.id) {
                results.push({ order: parsedOrderKey, refill: { error: 'Incorrect order ID' } });
                continue;
            }
            const outcome = await processSingleOrderRefill(supabase, user, order);
            if (outcome.error) {
                results.push({ order: parsedOrderKey, refill: { error: outcome.error } });
            } else {
                results.push({ order: parsedOrderKey, refill: Number(outcome.refillId) });
            }
        }
        return results;
    }

    // Single order refill
    const ordersMap = await fetchOrdersByFlexibleIds(supabase, user, [orderParamStr]);
    const order = ordersMap.get(orderParamStr);
    if (!order || order.user_id !== user.id) {
        return { error: 'Incorrect order ID', httpStatus: 404 };
    }

    const outcome = await processSingleOrderRefill(supabase, user, order);
    if (outcome.error) {
        return { error: outcome.error, httpStatus: outcome.httpStatus || 400 };
    }

    return { refill: String(outcome.refillId) };
}

/* ========================================================================= *
 * ACTION 5: refill_status (Single `refill` & Multiple `refills`)
 * ========================================================================= */
async function syncRefillStatusIfNeeded(supabase, refillRow) {
    if (!refillRow) return null;
    const currentStatus = String(refillRow.status || 'Pending').toLowerCase();
    if (['completed', 'rejected', 'canceled', 'cancelled'].includes(currentStatus)) {
        return refillRow.status;
    }

    if (refillRow.provider && refillRow.provider_refill_id) {
        try {
            const raw = await fetchProviderRefillStatus(refillRow.provider, refillRow.provider_refill_id);
            const newStatus = raw?.status || (Array.isArray(raw) && raw[0]?.status) || null;
            if (newStatus && typeof newStatus === 'string' && newStatus !== refillRow.status) {
                await supabase
                    .from('order_refills')
                    .update({ status: newStatus, updated_at: new Date().toISOString() })
                    .eq('id', refillRow.id)
                    .eq('user_id', refillRow.user_id);
                return newStatus;
            }
        } catch {
            // Keep existing status if upstream fails
        }
    }

    return refillRow.status || 'Pending';
}

async function handleRefillStatusAction(supabase, user, params) {
    const refillsParamStr = coerceScalarString(params.refills).trim();
    const refillParamStr = coerceScalarString(params.refill).trim();
    const hasBulkRefills = refillsParamStr !== '';
    const hasSingleRefill = refillParamStr !== '';

    if (!hasBulkRefills && !hasSingleRefill) {
        return { error: 'Refill not found', httpStatus: 400 };
    }

    if (hasBulkRefills) {
        const requestedIds = refillsParamStr
            .split(',')
            .map(s => s.trim())
            .filter(Boolean);

        if (requestedIds.length === 0) {
            return { error: 'Refill not found', httpStatus: 400 };
        }
        if (requestedIds.length > MAX_BULK_IDS) {
            return { error: `Maximum ${MAX_BULK_IDS} IDs allowed per request`, httpStatus: 400 };
        }

        const numericIds = requestedIds
            .filter(id => /^\d+$/.test(id))
            .map(id => Number(id))
            .filter(n => Number.isSafeInteger(n) && n > 0 && n <= PG_INT4_MAX);
        let rows = [];
        if (numericIds.length > 0) {
            // Strictly scoped to user.id (F-01 / F-02)
            const { data } = await supabase
                .from('order_refills')
                .select('*')
                .in('id', numericIds)
                .eq('user_id', user.id);
            rows = data || [];
        }

        const byId = new Map(rows.filter(r => r.user_id === user.id).map(r => [String(r.id), r]));
        const responseArr = [];

        for (const reqId of requestedIds) {
            const parsedKey = /^\d+$/.test(reqId) ? Number(reqId) : reqId;
            const row = byId.get(reqId);
            if (!row) {
                responseArr.push({ refill: parsedKey, status: { error: 'Refill not found' } });
            } else {
                const liveStatus = await syncRefillStatusIfNeeded(supabase, row);
                responseArr.push({ refill: parsedKey, status: liveStatus });
            }
        }

        return responseArr;
    }

    // Single refill status (strictly scoped to user.id)
    const singleRefillId = parseStrictPositiveInt(refillParamStr);
    if (singleRefillId === null) {
        return { error: 'Refill not found', httpStatus: 404 };
    }

    const { data: row } = await supabase
        .from('order_refills')
        .select('*')
        .eq('id', singleRefillId)
        .eq('user_id', user.id)
        .maybeSingle();

    if (!row || row.user_id !== user.id) {
        return { error: 'Refill not found', httpStatus: 404 };
    }

    const liveStatus = await syncRefillStatusIfNeeded(supabase, row);
    return { status: liveStatus };
}

/* ========================================================================= *
 * ACTION 6: cancel (`orders` or `order`, up to 100 IDs)
 * ========================================================================= */
function sanitizeProviderCancelError(errMsg) {
    const str = String(errMsg || '').trim();
    if (!str || /^\d+$/.test(str)) {
        return 'Cancel unavailable. Try again later.';
    }
    // Strip any 5+ digit numbers so upstream order/ticket IDs are never disclosed (F-11)
    return str.replace(/\b\d{5,}\b/g, '').replace(/\s{2,}/g, ' ').trim() || 'Cancel unavailable. Try again later.';
}

async function handleCancelAction(supabase, user, params) {
    const rawOrdersParam = params.orders !== undefined && coerceScalarString(params.orders).trim() !== ''
        ? params.orders
        : params.order;
    const ordersParamStr = coerceScalarString(rawOrdersParam).trim();

    if (!ordersParamStr) {
        return { error: 'Incorrect order ID', httpStatus: 400 };
    }

    const requestedIds = ordersParamStr
        .split(',')
        .map(s => s.trim())
        .filter(Boolean);

    if (requestedIds.length === 0) {
        return { error: 'Incorrect order ID', httpStatus: 400 };
    }
    // F-06: Reject batch requests exceeding 100 IDs
    if (requestedIds.length > MAX_BULK_IDS) {
        return { error: `Maximum ${MAX_BULK_IDS} IDs allowed per request`, httpStatus: 400 };
    }

    const ordersMap = await fetchOrdersByFlexibleIds(supabase, user, requestedIds);
    const cancellableStatuses = new Set(['pending', 'processing', 'in progress']);

    // Group upstream cancel targets by provider (only for owned orders)
    const providerGroups = new Map();
    const orderTargetMap = new Map();

    for (const reqId of requestedIds) {
        const order = ordersMap.get(reqId);
        if (!order || order.user_id !== user.id) continue;
        const st = String(order.status || '').toLowerCase().trim();
        if (!cancellableStatuses.has(st)) continue;

        const target = resolveOrderUpstreamTarget(order);
        if (target) {
            orderTargetMap.set(order.id, target);
            if (!providerGroups.has(target.provider)) {
                providerGroups.set(target.provider, []);
            }
            providerGroups.get(target.provider).push(target.provider_order_id);
        }
    }

    const providerOutcomes = new Map();
    await Promise.all(
        [...providerGroups.entries()].map(async ([provider, ids]) => {
            const uniqueIds = [...new Set(ids)];
            try {
                const payload = await cancelProviderOrders(provider, uniqueIds);
                const normalized = normalizeCancelResponse(payload, uniqueIds);
                for (const id of uniqueIds) {
                    const rawOutcome = normalized.get(String(id));
                    // F-11: If upstream returned a positive numeric reference inside `error` (e.g. "804042", "15911665"),
                    // treat it as an accepted cancellation (`cancel: 1`) and never expose the upstream reference ID.
                    if (rawOutcome && !rawOutcome.accepted && rawOutcome.error && /^[1-9]\d*$/.test(String(rawOutcome.error).trim())) {
                        providerOutcomes.set(`${provider}:${id}`, { accepted: true, error: null });
                    } else if (rawOutcome?.accepted) {
                        providerOutcomes.set(`${provider}:${id}`, { accepted: true, error: null });
                    } else {
                        providerOutcomes.set(`${provider}:${id}`, {
                            accepted: false,
                            error: sanitizeProviderCancelError(rawOutcome?.error)
                        });
                    }
                }
            } catch (err) {
                for (const id of uniqueIds) {
                    providerOutcomes.set(`${provider}:${id}`, {
                        accepted: false,
                        error: sanitizeProviderCancelError(err.message)
                    });
                }
            }
        })
    );

    const responseList = [];

    for (const reqId of requestedIds) {
        const parsedKey = /^\d+$/.test(reqId) ? Number(reqId) : reqId;
        const order = ordersMap.get(reqId);

        if (!order || order.user_id !== user.id) {
            responseList.push({ order: parsedKey, cancel: { error: 'Incorrect order ID' } });
            continue;
        }

        const st = String(order.status || '').toLowerCase().trim();
        if (!cancellableStatuses.has(st)) {
            responseList.push({ order: parsedKey, cancel: { error: `Order is already ${order.status}` } });
            continue;
        }

        const target = orderTargetMap.get(order.id);
        if (!target) {
            // Order was never submitted upstream — cancel locally and refund immediately
            const refundAmount = Math.round((Number(order.total_cost || 0) + Number.EPSILON) * 100) / 100;
            if (refundAmount > 0 && String(order.refund_status || '').toLowerCase() !== 'succeeded') {
                await supabase.rpc('process_automatic_refund', {
                    p_order_id: order.id,
                    p_refund_amount: refundAmount,
                    p_refund_type: 'full',
                    p_remains: 0,
                    p_provider_error: 'Cancelled via SMM v2 API before upstream submission'
                });
            } else {
                await supabase
                    .from('orders')
                    .update({
                        status: 'canceled',
                        last_status_check: new Date().toISOString()
                    })
                    .eq('id', order.id)
                    .eq('user_id', user.id);
            }
            responseList.push({ order: parsedKey, cancel: 1 });
            continue;
        }

        const outcome = providerOutcomes.get(`${target.provider}:${target.provider_order_id}`);
        if (outcome?.accepted) {
            const log = Array.isArray(order.reconciliation_log) ? order.reconciliation_log : [];
            await supabase
                .from('orders')
                .update({
                    reconciliation_log: [
                        ...log,
                        {
                            action: 'cancel_requested',
                            source: 'api_v2',
                            timestamp: new Date().toISOString(),
                            provider_orders: [{ provider: target.provider, id: target.provider_order_id }]
                        }
                    ]
                })
                .eq('id', order.id)
                .eq('user_id', user.id);

            responseList.push({ order: parsedKey, cancel: 1 });
        } else {
            responseList.push({
                order: parsedKey,
                cancel: { error: sanitizeProviderCancelError(outcome?.error) }
            });
        }
    }

    return responseList;
}

/* ========================================================================= *
 * ACTION 7: balance
 * ========================================================================= */
async function handleBalanceAction(supabase, user) {
    const { data: profile, error } = await supabase
        .from('profiles')
        .select('balance')
        .eq('id', user.id)
        .maybeSingle();

    if (error || !profile) {
        return { error: 'Unable to fetch balance', httpStatus: 500 };
    }

    return {
        balance: String(Number(profile.balance || 0)),
        currency: 'GHS'
    };
}

/**
 * Send JSON response with ETag / If-None-Match (304) and HEAD support (F-07, F-13).
 */
function sendApiResponse(req, res, payload, statusCode = 200) {
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Cache-Control', 'private, no-cache, must-revalidate');

    const bodyStr = JSON.stringify(payload);
    const etagHash = crypto.createHash('sha1').update(bodyStr).digest('hex').slice(0, 20);
    const etag = `W/"${etagHash}"`;
    res.setHeader('ETag', etag);

    const ifNoneMatch = req.headers?.['if-none-match'];
    if (
        statusCode === 200 &&
        ifNoneMatch &&
        typeof ifNoneMatch === 'string' &&
        ifNoneMatch.split(',').map(s => s.trim()).includes(etag)
    ) {
        return res.status(304).end();
    }

    if (req.method === 'HEAD') {
        return res.status(statusCode).end();
    }

    return res.status(statusCode).json(payload);
}

/* ========================================================================= *
 * MAIN HANDLER
 * ========================================================================= */
export default async function handler(req, res) {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, HEAD, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, If-None-Match');

    if (req.method === 'OPTIONS') {
        res.setHeader('Allow', 'GET, POST, HEAD, OPTIONS');
        return res.status(200).end();
    }

    if (req.method !== 'POST' && req.method !== 'GET' && req.method !== 'HEAD') {
        res.setHeader('Allow', 'GET, POST, HEAD, OPTIONS');
        return res.status(405).json({ error: 'Method not allowed' });
    }

    try {
        // 1. Parse and validate request body / query parameters (F-04, F-05, F-12)
        const { params, parseError, isJsonClient } = parseRequestParams(req);
        if (parseError) {
            return sendApiResponse(req, res, { error: parseError }, 400);
        }

        const supabase = getServiceRoleClient();
        const clientIp = getClientIp(req);

        // 2. Authenticate API key with per-IP failed auth rate limit (F-03, F-10)
        const authResult = await authenticateApiKey(params.key, supabase);
        if (authResult.error) {
            const failRl = await consumeRateLimit(`smm:ratelimit:apiv2:authfail:${clientIp}`, AUTH_FAIL_LIMIT_PER_MIN, 60);
            setRateLimitHeaders(res, failRl);
            if (!failRl.allowed) {
                return sendApiResponse(
                    req,
                    res,
                    { error: 'Too many failed authentication attempts. Please try again later.' },
                    429
                );
            }
            return sendApiResponse(
                req,
                res,
                { error: authResult.error },
                isJsonClient ? 401 : 200
            );
        }

        const user = authResult.user;

        // 3. Per-key general request rate limit (in-memory per-container for read actions -> 0 Redis commands)
        const generalRl = await consumeRateLimit(`smm:ratelimit:apiv2:req:${user.id}`, GENERAL_RATE_LIMIT_PER_MIN, 60, { memoryOnly: true });
        setRateLimitHeaders(res, generalRl);
        if (!generalRl.allowed) {
            return sendApiResponse(
                req,
                res,
                { error: 'Too many requests. Please slow down.' },
                429
            );
        }

        // 4. Dispatch by action
        const action = coerceScalarString(params.action).toLowerCase().trim();
        if (!action) {
            return sendApiResponse(
                req,
                res,
                { error: 'Missing action parameter' },
                isJsonClient ? 400 : 200
            );
        }

        let result;
        switch (action) {
            case 'services':
                result = await handleServicesAction(supabase, user);
                break;
            case 'add':
                result = await handleAddOrderAction(req, supabase, user, params);
                break;
            case 'status':
                result = await handleStatusAction(supabase, user, params);
                break;
            case 'refill':
                result = await handleRefillAction(supabase, user, params);
                break;
            case 'refill_status':
                result = await handleRefillStatusAction(supabase, user, params);
                break;
            case 'cancel':
                result = await handleCancelAction(supabase, user, params);
                break;
            case 'balance':
                result = await handleBalanceAction(supabase, user);
                break;
            default:
                return sendApiResponse(
                    req,
                    res,
                    { error: 'Invalid action' },
                    isJsonClient ? 400 : 200
                );
        }

        if (result && typeof result === 'object' && !Array.isArray(result) && result.error) {
            if (result.rateLimit) {
                setRateLimitHeaders(res, result.rateLimit);
            }
            const semanticStatus = result.httpStatus || 400;
            const statusCode = semanticStatus === 429 ? 429 : (isJsonClient ? semanticStatus : 200);
            return sendApiResponse(req, res, { error: result.error }, statusCode);
        }

        return sendApiResponse(req, res, result, 200);
    } catch (error) {
        if (error?.statusCode === 400 || error?.type === 'entity.parse.failed' || /Invalid JSON/i.test(error?.message || '')) {
            return res.status(400).json({ error: 'Invalid JSON body' });
        }
        console.error('[API v2] Unexpected error:', error);
        return res.status(500).json({ error: 'Internal server error' });
    }
}
