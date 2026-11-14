/**
 * Standard SMM Panel API v2 Endpoint
 *
 * Route: POST /api/v2 (also supports GET query parameters and form-urlencoded / JSON bodies)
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
import { calculatePackageComboRefund } from './utils/comboRefundHelper.js';
import { broadcastCommentOrder } from './utils/telegramBot.js';
import { dispatchMotionOrder } from './utils/tiktokMotionDispatcher.js';
import { redis, getCached, setCached } from './utils/redisClient.js';
import { logUserAction } from './utils/activityLogger.js';

const MAX_BULK_IDS = 100;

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
 * Parse request parameters from body (JSON, urlencoded, or raw string) and query string.
 */
function parseRequestParams(req) {
    let bodyParams = {};
    if (req.body) {
        if (typeof req.body === 'object') {
            bodyParams = req.body;
        } else if (typeof req.body === 'string') {
            const trimmed = req.body.trim();
            if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
                try {
                    bodyParams = JSON.parse(trimmed);
                } catch {
                    bodyParams = Object.fromEntries(new URLSearchParams(trimmed));
                }
            } else {
                bodyParams = Object.fromEntries(new URLSearchParams(trimmed));
            }
        }
    }
    return {
        ...(req.query || {}),
        ...bodyParams
    };
}

/**
 * Authenticate user via API key (`key` parameter).
 */
async function authenticateApiKey(rawKey, supabase) {
    if (!rawKey || typeof rawKey !== 'string' || rawKey.trim().length < 16) {
        return { error: 'Invalid API key' };
    }
    const cleanKey = rawKey.trim();
    const cacheKey = `smm:apikey:${cleanKey}`;

    let cachedUser = await getCached(cacheKey);
    if (!cachedUser) {
        const { data: profile, error } = await supabase
            .from('profiles')
            .select('id, email, name, role, balance, api_key')
            .eq('api_key', cleanKey)
            .maybeSingle();

        if (error || !profile) {
            return { error: 'Invalid API key' };
        }

        cachedUser = {
            id: profile.id,
            email: profile.email,
            name: profile.name,
            role: profile.role || 'user'
        };
        await setCached(cacheKey, cachedUser, 300);
    }

    // Check if user is banned
    const banCacheKey = `smm:user:${cachedUser.id}:banned`;
    let isBanned = await getCached(banCacheKey);
    if (isBanned === null || isBanned === undefined) {
        const { data: bannedEntry } = await supabase
            .from('banned_users')
            .select('user_id')
            .eq('user_id', cachedUser.id)
            .maybeSingle();
        isBanned = bannedEntry ? 'true' : 'false';
        await setCached(banCacheKey, isBanned, 900);
    }

    if (isBanned === true || isBanned === 'true') {
        return { error: 'Invalid API key' };
    }

    return { user: cachedUser };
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

/**
 * Format category label cleanly for `action=services`.
 */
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

/**
 * Format rate string cleanly without trailing zeros unless needed (e.g. "0.90", "8", "12.50").
 */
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

/**
 * Map internal DB order status to standard SMM v2 status string.
 */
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

/**
 * Count non-empty lines separated by \r\n or \n.
 */
function countListLines(rawText) {
    if (!rawText) return 0;
    const lines = Array.isArray(rawText)
        ? rawText
        : String(rawText).split(/\r?\n/);
    return lines.map(l => String(l).trim()).filter(Boolean).length;
}

/**
 * Resolve upstream provider for a service or package.
 */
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

/**
 * Extract the primary upstream provider and provider_order_id from an order row.
 */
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

    const isAdmin = user.role === 'admin' || user.role === 'superadmin';
    const orderCols = 'id, api_order_id, user_id, service_id, promotion_package_id, link, quantity, total_cost, status, start_count, remains, refund_status, reconciliation_log, component_provider_order_ids, dynamic_provider, dynamic_order_id, smmgen_order_id, smmcost_order_id, jbsmmpanel_order_id, worldofsmm_order_id, g1618_order_id, oldsmm_order_id, apiowner_order_id, tiksta_order_id, smmraja_order_id, smmtake_order_id, quickmedia_order_id, last_status_check, created_at';

    const queries = [];
    if (numericIds.length > 0) {
        let q1 = supabase.from('orders').select(orderCols).in('api_order_id', numericIds);
        if (!isAdmin) q1 = q1.eq('user_id', user.id);
        queries.push(q1);
    }
    if (uuidIds.length > 0) {
        let q2 = supabase.from('orders').select(orderCols).in('id', uuidIds);
        if (!isAdmin) q2 = q2.eq('user_id', user.id);
        queries.push(q2);
    }

    const results = await Promise.all(queries);
    const byRequestedId = new Map();

    for (const res of results) {
        for (const row of res.data || []) {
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

        responseList.push({
            service: Number(s.api_service_id),
            name: s.name,
            type: resolveServiceApiType(s, false),
            category: formatCategoryName(s),
            rate: formatRateString(normalizedRatePer1000),
            min: String(s.min_quantity || 10),
            max: String(s.max_quantity || 10000),
            refill: s.refill_enabled !== false,
            cancel: s.cancel_enabled !== false
        });
    }

    for (const p of packagesRes.data || []) {
        responseList.push({
            service: Number(p.api_service_id),
            name: p.name,
            type: resolveServiceApiType(p, true),
            category: `${p.platform ? p.platform.charAt(0).toUpperCase() + p.platform.slice(1) : 'Special'} - Promotion Packages`,
            rate: formatRateString(p.price),
            min: String(p.quantity || 1),
            max: String(p.quantity || 1),
            refill: p.refill_enabled === true,
            cancel: p.cancel_enabled !== false
        });
    }

    return responseList;
}

/* ========================================================================= *
 * ACTION 2: add (Supports all 15 SMM Order Types)
 * ========================================================================= */
async function handleAddOrderAction(req, supabase, user, params) {
    const rawServiceId = params.service;
    if (rawServiceId === undefined || rawServiceId === null || String(rawServiceId).trim() === '') {
        return { error: 'Missing service ID' };
    }

    const serviceKey = String(rawServiceId).trim();
    const isNumericService = /^\d+$/.test(serviceKey);

    let serviceRecord = null;
    let packageRecord = null;

    if (isNumericService) {
        const numId = parseInt(serviceKey, 10);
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
    } else {
        const uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
        if (uuidRegex.test(serviceKey)) {
            const { data: svc } = await supabase
                .from('services')
                .select('*')
                .eq('id', serviceKey)
                .eq('enabled', true)
                .maybeSingle();
            if (svc) {
                serviceRecord = svc;
            } else {
                const { data: pkg } = await supabase
                    .from('promotion_packages')
                    .select('*')
                    .eq('id', serviceKey)
                    .eq('enabled', true)
                    .maybeSingle();
                if (pkg) packageRecord = pkg;
            }
        }
    }

    if (!serviceRecord && !packageRecord) {
        return { error: 'Incorrect service ID' };
    }

    // Enforce seller_only role check on services
    if (serviceRecord) {
        if (user.role === 'seller' && !serviceRecord.seller_only) {
            return { error: 'Incorrect service ID' };
        }
        if (user.role !== 'seller' && user.role !== 'admin' && user.role !== 'superadmin' && serviceRecord.seller_only) {
            return { error: 'Incorrect service ID' };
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
        } else if (params.usernames !== undefined && params.quantity === undefined) {
            effectiveType = 'Mentions Custom List';
        } else if (params.usernames !== undefined) {
            effectiveType = 'Mentions';
        } else if (params.username !== undefined && params.link !== undefined) {
            effectiveType = 'Comment Likes';
        } else if (params.comments !== undefined && params.quantity === undefined) {
            effectiveType = 'Custom Comments';
        }
    }

    // Validate required parameters per order type
    let rawLink = params.link !== undefined && params.link !== null ? String(params.link).trim() : '';
    let quantity = params.quantity !== undefined && params.quantity !== null && String(params.quantity).trim() !== ''
        ? parseInt(String(params.quantity).replace(/,/g, '').trim(), 10)
        : null;

    const extraOrderParams = {};

    switch (effectiveType) {
        case 'Subscriptions': {
            const username = params.username ? String(params.username).trim() : '';
            if (!username) return { error: 'Missing required parameter: username' };
            const minVal = parseInt(params.min, 10);
            const maxVal = parseInt(params.max, 10);
            if (isNaN(minVal) || minVal <= 0) return { error: 'Invalid or missing parameter: min' };
            if (isNaN(maxVal) || maxVal < minVal) return { error: 'Invalid or missing parameter: max' };
            if (params.delay === undefined || params.delay === null || String(params.delay).trim() === '') {
                return { error: 'Missing required parameter: delay' };
            }
            const delayVal = parseInt(params.delay, 10);
            if (isNaN(delayVal) || !VALID_SUBSCRIPTION_DELAYS.has(delayVal)) {
                return { error: 'Invalid delay value' };
            }
            extraOrderParams.username = username;
            extraOrderParams.min = minVal;
            extraOrderParams.max = maxVal;
            extraOrderParams.delay = delayVal;
            if (params.posts !== undefined && String(params.posts).trim() !== '') {
                const postsVal = parseInt(params.posts, 10);
                if (isNaN(postsVal) || postsVal <= 0) return { error: 'Invalid parameter: posts' };
                extraOrderParams.posts = postsVal;
            }
            if (params.old_posts !== undefined && String(params.old_posts).trim() !== '') {
                const oldPostsVal = parseInt(params.old_posts, 10);
                if (isNaN(oldPostsVal) || oldPostsVal < 0) return { error: 'Invalid parameter: old_posts' };
                extraOrderParams.old_posts = oldPostsVal;
            }
            if (params.expiry !== undefined && String(params.expiry).trim() !== '') {
                extraOrderParams.expiry = String(params.expiry).trim();
            }
            if (!rawLink) {
                rawLink = username.startsWith('http') ? username : `https://instagram.com/${username.replace(/^@/, '')}`;
            }
            if (!quantity || isNaN(quantity)) {
                const totalPosts = (extraOrderParams.posts || 1) + (extraOrderParams.old_posts || 0);
                quantity = maxVal * Math.max(1, totalPosts);
            }
            break;
        }

        case 'Package': {
            if (!rawLink) return { error: 'Missing required parameter: link' };
            quantity = isPackage ? Number(packageRecord.quantity || 1) : Number(serviceRecord.min_quantity || 1);
            break;
        }

        case 'Custom Comments Package': {
            if (!rawLink) return { error: 'Missing required parameter: link' };
            if (!params.comments || countListLines(params.comments) === 0) {
                return { error: 'Missing required parameter: comments' };
            }
            extraOrderParams.comments = String(params.comments).trim();
            quantity = isPackage
                ? Number(packageRecord.quantity || countListLines(params.comments))
                : Number(serviceRecord.min_quantity || countListLines(params.comments));
            break;
        }

        case 'Custom Comments': {
            if (!rawLink) return { error: 'Missing required parameter: link' };
            const commentCount = countListLines(params.comments);
            if (commentCount === 0) {
                return { error: 'Missing required parameter: comments' };
            }
            extraOrderParams.comments = String(params.comments).trim();
            if (!quantity || isNaN(quantity)) {
                quantity = commentCount;
            }
            break;
        }

        case 'Mentions Custom List': {
            if (!rawLink) return { error: 'Missing required parameter: link' };
            const usernamesCount = countListLines(params.usernames);
            if (usernamesCount === 0) {
                return { error: 'Missing required parameter: usernames' };
            }
            extraOrderParams.usernames = String(params.usernames).trim();
            if (!quantity || isNaN(quantity)) {
                quantity = usernamesCount;
            }
            break;
        }

        case 'Mentions': {
            if (!rawLink) return { error: 'Missing required parameter: link' };
            if (!quantity || isNaN(quantity) || quantity <= 0) return { error: 'Missing or invalid parameter: quantity' };
            if (!params.usernames || countListLines(params.usernames) === 0) {
                return { error: 'Missing required parameter: usernames' };
            }
            extraOrderParams.usernames = String(params.usernames).trim();
            break;
        }

        case 'Mentions with Hashtags': {
            if (!rawLink) return { error: 'Missing required parameter: link' };
            if (!quantity || isNaN(quantity) || quantity <= 0) return { error: 'Missing or invalid parameter: quantity' };
            if (!params.usernames || countListLines(params.usernames) === 0) {
                return { error: 'Missing required parameter: usernames' };
            }
            if (!params.hashtags || countListLines(params.hashtags) === 0) {
                return { error: 'Missing required parameter: hashtags' };
            }
            extraOrderParams.usernames = String(params.usernames).trim();
            extraOrderParams.hashtags = String(params.hashtags).trim();
            break;
        }

        case 'Mentions Hashtag': {
            if (!rawLink) return { error: 'Missing required parameter: link' };
            if (!quantity || isNaN(quantity) || quantity <= 0) return { error: 'Missing or invalid parameter: quantity' };
            if (!params.hashtag || String(params.hashtag).trim() === '') {
                return { error: 'Missing required parameter: hashtag' };
            }
            extraOrderParams.hashtag = String(params.hashtag).trim();
            break;
        }

        case 'Mentions User Followers': {
            if (!rawLink) return { error: 'Missing required parameter: link' };
            if (!quantity || isNaN(quantity) || quantity <= 0) return { error: 'Missing or invalid parameter: quantity' };
            if (!params.username || String(params.username).trim() === '') {
                return { error: 'Missing required parameter: username' };
            }
            extraOrderParams.username = String(params.username).trim();
            break;
        }

        case 'Mentions Media Likers': {
            if (!rawLink) return { error: 'Missing required parameter: link' };
            if (!quantity || isNaN(quantity) || quantity <= 0) return { error: 'Missing or invalid parameter: quantity' };
            if (!params.media || String(params.media).trim() === '') {
                return { error: 'Missing required parameter: media' };
            }
            extraOrderParams.media = String(params.media).trim();
            break;
        }

        case 'Comment Likes': {
            if (!rawLink) return { error: 'Missing required parameter: link' };
            if (!quantity || isNaN(quantity) || quantity <= 0) return { error: 'Missing or invalid parameter: quantity' };
            if (!params.username || String(params.username).trim() === '') {
                return { error: 'Missing required parameter: username' };
            }
            extraOrderParams.username = String(params.username).trim();
            break;
        }

        case 'Poll': {
            if (!rawLink) return { error: 'Missing required parameter: link' };
            if (!quantity || isNaN(quantity) || quantity <= 0) return { error: 'Missing or invalid parameter: quantity' };
            if (params.answer_number === undefined || params.answer_number === null || String(params.answer_number).trim() === '') {
                return { error: 'Missing required parameter: answer_number' };
            }
            extraOrderParams.answer_number = String(params.answer_number).trim();
            break;
        }

        case 'Invites from Groups': {
            if (!rawLink) return { error: 'Missing required parameter: link' };
            if (!quantity || isNaN(quantity) || quantity <= 0) return { error: 'Missing or invalid parameter: quantity' };
            if (!params.groups || countListLines(params.groups) === 0) {
                return { error: 'Missing required parameter: groups' };
            }
            extraOrderParams.groups = String(params.groups).trim();
            break;
        }

        case 'Web Traffic': {
            if (!rawLink) return { error: 'Missing required parameter: link' };
            if (!quantity || isNaN(quantity) || quantity <= 0) return { error: 'Missing or invalid parameter: quantity' };
            if (!params.country || String(params.country).trim() === '') {
                return { error: 'Missing required parameter: country' };
            }
            const deviceVal = parseInt(params.device, 10);
            if (isNaN(deviceVal) || deviceVal < 1 || deviceVal > 5) {
                return { error: 'Invalid or missing parameter: device (must be 1..5)' };
            }
            const trafficType = parseInt(params.type_of_traffic, 10);
            if (isNaN(trafficType) || trafficType < 1 || trafficType > 3) {
                return { error: 'Invalid or missing parameter: type_of_traffic (must be 1..3)' };
            }
            if (trafficType === 1 && (!params.google_keyword || String(params.google_keyword).trim() === '')) {
                return { error: 'Missing required parameter: google_keyword (required when type_of_traffic = 1)' };
            }
            if (trafficType === 2 && (!params.referring_url || String(params.referring_url).trim() === '')) {
                return { error: 'Missing required parameter: referring_url (required when type_of_traffic = 2)' };
            }
            extraOrderParams.country = String(params.country).trim();
            extraOrderParams.device = deviceVal;
            extraOrderParams.type_of_traffic = trafficType;
            if (params.google_keyword) extraOrderParams.google_keyword = String(params.google_keyword).trim();
            if (params.referring_url) extraOrderParams.referring_url = String(params.referring_url).trim();
            break;
        }

        case 'Default':
        default: {
            if (!rawLink) return { error: 'Missing required parameter: link' };
            if (!quantity || isNaN(quantity) || quantity <= 0) return { error: 'Missing or invalid parameter: quantity' };
            if (params.comments) extraOrderParams.comments = String(params.comments).trim();
            break;
        }
    }

    // Optional drip-feed runs & interval (for Default and Web Traffic)
    let runs = null;
    let interval = null;
    if (params.runs !== undefined && params.runs !== null && String(params.runs).trim() !== '') {
        runs = parseInt(params.runs, 10);
        if (isNaN(runs) || runs <= 0) return { error: 'Invalid parameter: runs' };
        extraOrderParams.runs = runs;
    }
    if (params.interval !== undefined && params.interval !== null && String(params.interval).trim() !== '') {
        interval = parseInt(params.interval, 10);
        if (isNaN(interval) || interval < 0) return { error: 'Invalid parameter: interval' };
        extraOrderParams.interval = interval;
    }

    // Clean and validate URL (unless Subscriptions where username was converted)
    if (rawLink.includes('(null)')) {
        return { error: 'Corrupted link provided' };
    }
    const cleanedLink = cleanUrl(rawLink) || rawLink;
    if (!cleanedLink) {
        return { error: 'Invalid link format' };
    }

    const serviceUrlType = item.url_type || null;
    if (effectiveType !== 'Subscriptions' && serviceUrlType) {
        const urlValidation = validateUrlForService(cleanedLink, serviceUrlType);
        if (!urlValidation.valid) {
            return { error: urlValidation.message };
        }
    }

    // Validate min/max quantity for non-Package services
    const effectiveQuantity = runs && runs > 1 ? quantity * runs : quantity;
    if (serviceRecord && effectiveType !== 'Package' && effectiveType !== 'Custom Comments Package' && effectiveType !== 'Subscriptions') {
        const minQty = Number(serviceRecord.min_quantity || 0);
        const maxQty = Number(serviceRecord.max_quantity || 0);
        if (minQty > 0 && quantity < minQty) {
            return { error: `Quantity must be at least ${minQty}` };
        }
        if (maxQty > 0 && quantity > maxQty) {
            return { error: `Quantity cannot exceed ${maxQty}` };
        }
    }

    // Calculate authoritative cost in GHS
    let calculatedTotalCost = 0;
    if (isPackage) {
        calculatedTotalCost = Math.round(Number(packageRecord.price) * 100) / 100;
    } else {
        const ratePerUnit = Number(serviceRecord.rate);
        const rateUnit = Number(serviceRecord.rate_unit) || 1000;
        calculatedTotalCost = Math.round(((ratePerUnit * Number(effectiveQuantity)) / rateUnit) * 100) / 100;
    }

    if (isNaN(calculatedTotalCost) || calculatedTotalCost <= 0) {
        return { error: 'Invalid calculated cost for service' };
    }

    // Rate limit check (max 30 API orders/min per user)
    if (redis) {
        try {
            const rateKey = `smm:ratelimit:apiv2:orders:${user.id}`;
            const count = await redis.incr(rateKey);
            if (count === 1) await redis.expire(rateKey, 60);
            if (count > 30) {
                return { error: 'Too many requests. Please slow down.' };
            }
        } catch {
            // Proceed if Redis unavailable
        }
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
        return {
            error: rpcError?.message || rpcResult?.message || 'Failed to place order'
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

    // Persist API order metadata (service_name, runs, interval, comments, api_order_params)
    await supabase.from('orders').update({
        service_name: serviceItemName,
        comments: commentsValue,
        runs: runs,
        interval: interval,
        api_order_params: {
            source: 'api_v2',
            order_type: effectiveType,
            ...extraOrderParams
        }
    }).eq('id', order_id);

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

        await supabase.from('orders').update({
            status: 'processing',
            dynamic_provider: 'tiktok_motion',
            dynamic_order_id: `motion_${order_id}`,
            submitted_at: new Date().toISOString(),
            comments: pcAction,
            last_status_check: new Date().toISOString()
        }).eq('id', order_id);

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
        await supabase.from('orders').update({
            status: 'processing',
            submitted_at: new Date().toISOString(),
            last_status_check: new Date().toISOString()
        }).eq('id', order_id);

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
        }).eq('id', order_id);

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
            await supabase.from('orders').update(updateData).eq('id', order_id);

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

            return { error: lastError || 'Failed to place order with upstream provider' };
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

        await supabase.from('orders').update(updateData).eq('id', order_id);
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

    const target = resolveOrderUpstreamTarget(order);
    if (!target) return order;

    const cacheKey = `smm:apiv2:status:${target.provider}:${target.provider_order_id}`;
    let statusInfo = await getCached(cacheKey);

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
                    await setCached(cacheKey, statusInfo, 30);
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

    await supabase.from('orders').update(updateFields).eq('id', order.id);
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
    const hasBulkOrders = params.orders !== undefined && params.orders !== null && String(params.orders).trim() !== '';
    const hasSingleOrder = params.order !== undefined && params.order !== null && String(params.order).trim() !== '';

    if (!hasBulkOrders && !hasSingleOrder) {
        return { error: 'Incorrect order ID' };
    }

    if (hasBulkOrders) {
        const requestedIds = String(params.orders)
            .split(',')
            .map(s => s.trim())
            .filter(Boolean)
            .slice(0, MAX_BULK_IDS);

        if (requestedIds.length === 0) {
            return { error: 'Incorrect order ID' };
        }

        const ordersMap = await fetchOrdersByFlexibleIds(supabase, user, requestedIds);
        const uniqueOrders = [...new Set(ordersMap.values())];

        // Sync active orders in parallel (bounded)
        await Promise.all(uniqueOrders.slice(0, 25).map(o => syncOrderLiveStatus(supabase, o)));

        const responseObj = {};
        for (const reqId of requestedIds) {
            const ord = ordersMap.get(reqId);
            if (!ord) {
                responseObj[reqId] = { error: 'Incorrect order ID' };
            } else {
                responseObj[reqId] = buildOrderStatusPayload(ord);
            }
        }
        return responseObj;
    }

    // Single order status
    const reqId = String(params.order).trim();
    const ordersMap = await fetchOrdersByFlexibleIds(supabase, user, [reqId]);
    const order = ordersMap.get(reqId);

    if (!order) {
        return { error: 'Incorrect order ID' };
    }

    const syncedOrder = await syncOrderLiveStatus(supabase, order);
    return buildOrderStatusPayload(syncedOrder);
}

/* ========================================================================= *
 * ACTION 4: refill (Single `order` & Multiple `orders`)
 * ========================================================================= */
async function processSingleOrderRefill(supabase, user, order) {
    if (!order) {
        return { error: 'Incorrect order ID' };
    }

    const target = resolveOrderUpstreamTarget(order);
    let providerRefillId = null;

    if (target) {
        try {
            const rawResp = await createProviderRefill(target.provider, target.provider_order_id);
            const normalized = normalizeRefillCreateResponse(rawResp, [target.provider_order_id]);
            const outcome = normalized.get(String(target.provider_order_id));
            if (outcome?.error) {
                return { error: outcome.error };
            }
            providerRefillId = outcome?.refillId || null;
        } catch (err) {
            return { error: err.message || 'Refill is not available for this order' };
        }
    }

    const { data: refillRow, error: insertError } = await supabase
        .from('order_refills')
        .insert({
            order_id: order.id,
            api_order_id: order.api_order_id || null,
            user_id: order.user_id || user.id,
            provider: target?.provider || null,
            provider_order_id: target?.provider_order_id || null,
            provider_refill_id: providerRefillId,
            status: 'Pending'
        })
        .select('id')
        .single();

    if (insertError || !refillRow) {
        return { error: 'Failed to create refill' };
    }

    return { refillId: refillRow.id };
}

async function handleRefillAction(supabase, user, params) {
    const hasBulkOrders = params.orders !== undefined && params.orders !== null && String(params.orders).trim() !== '';
    const hasSingleOrder = params.order !== undefined && params.order !== null && String(params.order).trim() !== '';

    if (!hasBulkOrders && !hasSingleOrder) {
        return { error: 'Incorrect order ID' };
    }

    if (hasBulkOrders) {
        const requestedIds = String(params.orders)
            .split(',')
            .map(s => s.trim())
            .filter(Boolean)
            .slice(0, MAX_BULK_IDS);

        const ordersMap = await fetchOrdersByFlexibleIds(supabase, user, requestedIds);
        const results = [];

        for (const reqId of requestedIds) {
            const parsedOrderKey = /^\d+$/.test(reqId) ? Number(reqId) : reqId;
            const order = ordersMap.get(reqId);
            if (!order) {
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
    const reqId = String(params.order).trim();
    const ordersMap = await fetchOrdersByFlexibleIds(supabase, user, [reqId]);
    const order = ordersMap.get(reqId);
    if (!order) {
        return { error: 'Incorrect order ID' };
    }

    const outcome = await processSingleOrderRefill(supabase, user, order);
    if (outcome.error) {
        return { error: outcome.error };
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
                    .eq('id', refillRow.id);
                return newStatus;
            }
        } catch {
            // Keep existing status if upstream fails
        }
    }

    return refillRow.status || 'Pending';
}

async function handleRefillStatusAction(supabase, user, params) {
    const hasBulkRefills = params.refills !== undefined && params.refills !== null && String(params.refills).trim() !== '';
    const hasSingleRefill = params.refill !== undefined && params.refill !== null && String(params.refill).trim() !== '';

    if (!hasBulkRefills && !hasSingleRefill) {
        return { error: 'Refill not found' };
    }

    const isAdmin = user.role === 'admin' || user.role === 'superadmin';

    if (hasBulkRefills) {
        const requestedIds = String(params.refills)
            .split(',')
            .map(s => s.trim())
            .filter(Boolean)
            .slice(0, MAX_BULK_IDS);

        const numericIds = requestedIds.filter(id => /^\d+$/.test(id)).map(id => Number(id));
        let rows = [];
        if (numericIds.length > 0) {
            let query = supabase.from('order_refills').select('*').in('id', numericIds);
            if (!isAdmin) query = query.eq('user_id', user.id);
            const { data } = await query;
            rows = data || [];
        }

        const byId = new Map(rows.map(r => [String(r.id), r]));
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

    // Single refill status
    const reqId = String(params.refill).trim();
    if (!/^\d+$/.test(reqId)) {
        return { error: 'Refill not found' };
    }

    let query = supabase.from('order_refills').select('*').eq('id', Number(reqId));
    if (!isAdmin) query = query.eq('user_id', user.id);
    const { data: row } = await query.maybeSingle();

    if (!row) {
        return { error: 'Refill not found' };
    }

    const liveStatus = await syncRefillStatusIfNeeded(supabase, row);
    return { status: liveStatus };
}

/* ========================================================================= *
 * ACTION 6: cancel (`orders` or `order`, up to 100 IDs)
 * ========================================================================= */
async function handleCancelAction(supabase, user, params) {
    const rawOrdersParam = params.orders !== undefined ? params.orders : params.order;
    if (rawOrdersParam === undefined || rawOrdersParam === null || String(rawOrdersParam).trim() === '') {
        return { error: 'Incorrect order ID' };
    }

    const requestedIds = String(rawOrdersParam)
        .split(',')
        .map(s => s.trim())
        .filter(Boolean)
        .slice(0, MAX_BULK_IDS);

    if (requestedIds.length === 0) {
        return { error: 'Incorrect order ID' };
    }

    const ordersMap = await fetchOrdersByFlexibleIds(supabase, user, requestedIds);
    const cancellableStatuses = new Set(['pending', 'processing', 'in progress']);

    // Group upstream cancel targets by provider
    const providerGroups = new Map();
    const orderTargetMap = new Map();

    for (const reqId of requestedIds) {
        const order = ordersMap.get(reqId);
        if (!order) continue;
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
                    providerOutcomes.set(`${provider}:${id}`, normalized.get(String(id)) || { accepted: false, error: 'Cannot cancel order' });
                }
            } catch (err) {
                for (const id of uniqueIds) {
                    providerOutcomes.set(`${provider}:${id}`, { accepted: false, error: err.message || 'Provider cancel failed' });
                }
            }
        })
    );

    const responseList = [];

    for (const reqId of requestedIds) {
        const parsedKey = /^\d+$/.test(reqId) ? Number(reqId) : reqId;
        const order = ordersMap.get(reqId);

        if (!order) {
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
                await supabase.from('orders').update({
                    status: 'canceled',
                    last_status_check: new Date().toISOString()
                }).eq('id', order.id);
            }
            responseList.push({ order: parsedKey, cancel: 1 });
            continue;
        }

        const outcome = providerOutcomes.get(`${target.provider}:${target.provider_order_id}`);
        if (outcome?.accepted) {
            const log = Array.isArray(order.reconciliation_log) ? order.reconciliation_log : [];
            await supabase.from('orders').update({
                reconciliation_log: [
                    ...log,
                    {
                        action: 'cancel_requested',
                        source: 'api_v2',
                        timestamp: new Date().toISOString(),
                        provider_orders: [{ provider: target.provider, id: target.provider_order_id }]
                    }
                ]
            }).eq('id', order.id);

            responseList.push({ order: parsedKey, cancel: 1 });
        } else {
            responseList.push({
                order: parsedKey,
                cancel: { error: outcome?.error || 'Order cannot be canceled' }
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
        return { error: 'Unable to fetch balance' };
    }

    return {
        balance: String(Number(profile.balance || 0)),
        currency: 'GHS'
    };
}

/* ========================================================================= *
 * MAIN HANDLER
 * ========================================================================= */
export default async function handler(req, res) {
    // Public API CORS headers (supports server-to-server & browser clients)
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');

    if (req.method === 'OPTIONS') {
        return res.status(200).end();
    }

    if (req.method !== 'POST' && req.method !== 'GET') {
        return res.status(405).json({ error: 'Method not allowed' });
    }

    try {
        const params = parseRequestParams(req);
        const supabase = getServiceRoleClient();

        // 1. Validate API Key
        const authResult = await authenticateApiKey(params.key, supabase);
        if (authResult.error) {
            return res.status(200).json({ error: authResult.error });
        }
        const user = authResult.user;

        // 2. Dispatch by action
        const action = String(params.action || '').toLowerCase().trim();
        if (!action) {
            return res.status(200).json({ error: 'Missing action parameter' });
        }

        switch (action) {
            case 'services': {
                const result = await handleServicesAction(supabase, user);
                return res.status(200).json(result);
            }
            case 'add': {
                const result = await handleAddOrderAction(req, supabase, user, params);
                return res.status(200).json(result);
            }
            case 'status': {
                const result = await handleStatusAction(supabase, user, params);
                return res.status(200).json(result);
            }
            case 'refill': {
                const result = await handleRefillAction(supabase, user, params);
                return res.status(200).json(result);
            }
            case 'refill_status': {
                const result = await handleRefillStatusAction(supabase, user, params);
                return res.status(200).json(result);
            }
            case 'cancel': {
                const result = await handleCancelAction(supabase, user, params);
                return res.status(200).json(result);
            }
            case 'balance': {
                const result = await handleBalanceAction(supabase, user);
                return res.status(200).json(result);
            }
            default:
                return res.status(200).json({ error: 'Invalid action' });
        }
    } catch (error) {
        console.error('[API v2] Unexpected error:', error);
        return res.status(500).json({ error: 'Internal server error' });
    }
}
