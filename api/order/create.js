import { verifyAuth, getServiceRoleClient, getUserRole } from '../utils/auth.js';
import { placeProviderOrder, extractOrderId } from '../utils/providers.js';
import { getConfig } from '../utils/config.js';
import { getActiveDynamicProviders } from '../utils/dynamicProviderClient.js';
import comboHandler from './place-combo-order.js';
import { broadcastCommentOrder } from '../utils/telegramBot.js';
import { dispatchMotionOrder } from '../utils/tiktokMotionDispatcher.js';
import {
    cleanUrl,
    validateUrlForService,
    classifyProviderError,
    shouldAutoRefund,
    isInvalidServiceError,
    PROVIDER_ERROR_TYPES,
} from '../utils/orderValidation.js';
import crypto from 'crypto';
import { setCorsHeaders } from '../utils/corsHeaders.js';
import { getOrCreateRequestId, logStructured, recordIncident } from '../utils/monitoring.js';
import { redis, evalRateLimit } from '../utils/redisClient.js';
import { resolveAndCreatePostOrderVideo } from '../utils/postOrderVideo.js';
import {
    resolveAutoCompleteAt,
    resolvePackageQuantityMax,
    updateOrderWithAutoCompleteFallback,
} from '../utils/autoCompleteOrder.js';

function resolveItemProvider(item, activeDynamicProviders = []) {
    if (!item) return { provider: null, provider_service_id: null };

    // 1. Check dynamic providers with priority < 100 (higher priority)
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

    // 2. Built-in providers (default priority ~ 100)
    if (item.smmcost_service_id) return { provider: 'smmcost', provider_service_id: item.smmcost_service_id };
    if (item.jbsmmpanel_service_id) return { provider: 'jbsmmpanel', provider_service_id: item.jbsmmpanel_service_id };
    if (item.smmgen_service_id) return { provider: 'smmgen', provider_service_id: item.smmgen_service_id };
    if (item.worldofsmm_service_id) return { provider: 'worldofsmm', provider_service_id: item.worldofsmm_service_id };
    if (item.g1618_service_id) return { provider: 'g1618', provider_service_id: item.g1618_service_id };
    if (item.oldsmm_service_id) return { provider: 'oldsmm', provider_service_id: item.oldsmm_service_id };
    if (item.apiowner_service_id) return { provider: 'apiowner', provider_service_id: item.apiowner_service_id };
    if (item.tiksta_service_id) return { provider: 'tiksta', provider_service_id: item.tiksta_service_id };
    if (item.smmraja_service_id) return { provider: 'smmraja', provider_service_id: item.smmraja_service_id };
    if (item.smmtake_service_id) return { provider: 'smmtake', provider_service_id: item.smmtake_service_id };
    if (item.quickmedia_service_id) return { provider: 'quickmedia', provider_service_id: item.quickmedia_service_id };

    // 3. Dynamic providers with priority >= 100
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

export default async function handler(req, res) {
    setCorsHeaders(req, res);
    const requestId = getOrCreateRequestId(req, res);

    if (req.method === 'OPTIONS') return res.status(200).end();
    if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });

    try {
        // ── Authentication ────────────────────────────────────────────────────
        let user;
        try {
            const authResult = await verifyAuth(req);
            user = authResult.user;
        } catch (authError) {
            return res.status(401).json({
                error: 'Authentication required',
                message: authError.message,
            });
        }

        const { service_id, package_id, link: rawLink, quantity: rawQuantity, total_cost, comments } = req.body;

        // Clean & parse quantity (supports numbers or comma-formatted strings e.g. "1,000")
        const quantity = typeof rawQuantity === 'string'
            ? parseInt(rawQuantity.replace(/,/g, '').trim(), 10)
            : parseInt(rawQuantity, 10);

        // ── Basic field validation ────────────────────────────────────────────
        if (!rawLink || typeof rawLink !== 'string' || rawLink.trim() === '') {
            return res.status(400).json({ error: 'Missing required fields' });
        }
        if (!quantity || isNaN(quantity) || quantity <= 0 || (!service_id && !package_id)) {
            return res.status(400).json({ error: 'Missing or invalid required fields' });
        }

        const supabase = getServiceRoleClient();

        // ── STEP 1: Clean URL ─────────────────────────────────────────────────
        // Extract the first valid http(s):// URL from the raw input.
        // This handles cases like: "Check this https://vt.tiktok.com/ZSCup9dfB/ 😂"
        if (rawLink.includes('(null)')) {
            return res.status(400).json({
                error: 'Your TikTok app generated a corrupted link (https://(null)/...). Please close and reopen TikTok, copy the link again, and paste.'
            });
        }

        const cleanedLink = cleanUrl(rawLink.trim());
        if (!cleanedLink) {
            return res.status(400).json({ error: 'Enter a valid link.' });
        }

        console.log('[ORDER] URL cleaned:', { raw: rawLink.trim(), cleaned: cleanedLink });

        // ── Rate Limit Check (1-command atomic Lua with DB fallback) ───────────
        let isRateLimited = false;
        let recentOrderCount = 0;
        if (redis) {
            try {
                const orderRateKey = `smm:ratelimit:orders:${user.id}`;
                const count = await evalRateLimit(orderRateKey, 60);
                if (count !== null) {
                    recentOrderCount = count;
                    if (recentOrderCount > 10) {
                        isRateLimited = true;
                    }
                }
            } catch (redisErr) {
                // Fall back to database query if Redis operation fails
            }
        }

        if (!redis || (!isRateLimited && recentOrderCount === 0)) {
            const { count } = await supabase
                .from('orders')
                .select('*', { count: 'exact', head: true })
                .eq('user_id', user.id)
                .gte('created_at', new Date(Date.now() - 60000).toISOString());
            recentOrderCount = count || 0;
            if (recentOrderCount > 10) {
                isRateLimited = true;
            }
        }

        if (isRateLimited) {
            await supabase.rpc('log_system_event', {
                p_type: 'rate_limit_exceeded',
                p_severity: 'warning',
                p_source: 'order-create',
                p_description: `User ${user.id} exceeded order rate limit (${recentOrderCount} in last min)`,
                p_metadata: { user_id: user.id, count: recentOrderCount },
            });
            return res.status(429).json({ error: 'Too many orders. Please wait a minute.' });
        }
        let calculatedTotalCost = 0;

        // ── Resolve service / package ─────────────────────────────────────────
        const activeDynamicProviders = await getActiveDynamicProviders().catch(() => []);

        let provider = null;
        let provider_service_id = null;
        let is_combo = false;
        let combo_components = [];
        let serviceUrlType = null;
        let serviceItemName = 'SMM Service';
        let serviceRecord = null;
        let effectiveQuantity = quantity;
        let orderQuantityMax = null;

        if (service_id) {
            const { data: service, error: sErr } = await supabase
                .from('services')
                .select('*')
                .eq('id', service_id)
                .single();

            if (sErr || !service || !service.enabled) {
                return res.status(400).json({ error: 'Service not found or disabled' });
            }

            serviceRecord = service;
            serviceItemName = service.name || 'SMM Service';
            serviceUrlType = service.url_type || null;

            // Calculate authoritative cost server-side
            const ratePerUnit = Number(service.rate);
            const rateUnit = Number(service.rate_unit) || 1000;
            calculatedTotalCost = Math.round(((ratePerUnit * Number(quantity)) / rateUnit) * 100) / 100;
            if (isNaN(calculatedTotalCost) || calculatedTotalCost <= 0) {
                return res.status(400).json({ error: 'Invalid calculated cost for service' });
            }

            // Enforce seller_only role restrictions (using 15m Redis role cache)
            const userRole = await getUserRole(user, supabase);

            if (userRole === 'seller' && !service.seller_only) {
                return res.status(403).json({ error: 'Sellers can only order seller services' });
            }
            if (userRole !== 'seller' && userRole !== 'admin' && service.seller_only) {
                return res.status(403).json({ error: 'This service is only available to sellers' });
            }

            // If this is a combo service, delegate directly to place-combo-order engine for independent order splitting
            if (service.is_combo || service.combo_service_id) {
                req.body.combo_service_id = service.combo_service_id || service.id;
                return comboHandler(req, res);
            }

            is_combo = service.is_combo || false;

            if (is_combo) {
                if (service.combo_smmgen_service_ids && Array.isArray(service.combo_smmgen_service_ids) && service.combo_smmgen_service_ids.length > 0) {
                    combo_components = service.combo_smmgen_service_ids.map(sid => ({
                        provider: 'smmgen',
                        service_id: sid,
                    }));
                } else if (service.combo_service_ids && Array.isArray(service.combo_service_ids)) {
                    const componentIds = service.combo_service_ids.map(item => typeof item === 'object' && item !== null ? item.id : item);
                    const { data: compServices, error: compErr } = await supabase
                        .from('services')
                        .select('id, smmgen_service_id, smmcost_service_id, jbsmmpanel_service_id, worldofsmm_service_id, g1618_service_id, oldsmm_service_id, apiowner_service_id, tiksta_service_id, smmraja_service_id, smmtake_service_id, quickmedia_service_id, custom_provider_service_ids')
                        .in('id', componentIds);

                    if (!compErr && compServices) {
                        const orderedServices = componentIds.map(id => compServices.find(s => s.id === id)).filter(Boolean);
                        for (const s of orderedServices) {
                            const resolved = resolveItemProvider(s, activeDynamicProviders);
                            if (resolved.provider && resolved.provider_service_id) {
                                combo_components.push({
                                    provider: resolved.provider,
                                    service_id: String(resolved.provider_service_id)
                                });
                            }
                        }
                    }
                }
            } else {
                const resolved = resolveItemProvider(service, activeDynamicProviders);
                provider = resolved.provider;
                provider_service_id = resolved.provider_service_id;

                if (provider && provider_service_id) {
                    combo_components = [{ provider, service_id: provider_service_id }];
                }
            }

            const minQty = Number(service.min_quantity || 0);
            const maxQty = Number(service.max_quantity || 0);
            if ((minQty > 0 && quantity < minQty) || (maxQty > 0 && quantity > maxQty)) {
                return res.status(400).json({
                    error: `Quantity must be between ${minQty.toLocaleString()} and ${maxQty.toLocaleString()}`,
                });
            }

            console.log('[ORDER] Service provider detection:', {
                service_id: service.id,
                service_name: service.name,
                url_type: serviceUrlType,
                is_combo,
                provider,
                provider_service_id,
                calculatedCost: calculatedTotalCost,
                combo_components_count: combo_components.length,
            });
        } else if (package_id) {
            const { data: pkg, error: pErr } = await supabase
                .from('promotion_packages')
                .select('*')
                .eq('id', package_id)
                .single();

            if (pErr || !pkg) return res.status(400).json({ error: 'Package not found' });

            serviceRecord = pkg;
            serviceItemName = pkg.name || 'SMM Package';
            effectiveQuantity = parseInt(pkg.quantity, 10) || quantity;
            orderQuantityMax = resolvePackageQuantityMax(pkg, effectiveQuantity);

            // Calculate authoritative cost for packages server-side
            calculatedTotalCost = Math.round(Number(pkg.price) * 100) / 100;
            if (isNaN(calculatedTotalCost) || calculatedTotalCost <= 0) {
                return res.status(400).json({ error: 'Invalid calculated cost for package' });
            }

            // Capture url_type for packages
            serviceUrlType = pkg.url_type || null;
            is_combo = pkg.is_combo || false;

            if (is_combo) {
                req.body.package_id = pkg.id;
                return comboHandler(req, res);
            }

            const resolved = resolveItemProvider(pkg, activeDynamicProviders);
            provider = resolved.provider;
            provider_service_id = resolved.provider_service_id;

            if (provider && provider_service_id) {
                combo_components = [{ provider, service_id: provider_service_id }];
            }

            console.log('[ORDER] Package provider detection:', {
                package_id: pkg.id,
                package_name: pkg.name,
                url_type: serviceUrlType,
                is_combo,
                provider,
                provider_service_id,
                calculatedCost: calculatedTotalCost,
                combo_components_count: combo_components.length,
            });
        }

        // ── STEP 2: URL Type Validation ───────────────────────────────────────
        const urlValidation = validateUrlForService(cleanedLink, serviceUrlType);
        if (!urlValidation.valid) {
            console.log('[ORDER] URL type validation failed:', {
                url: cleanedLink,
                required: serviceUrlType,
                message: urlValidation.message,
            });
            return res.status(400).json({ error: urlValidation.message });
        }

        // ── STEP 3: Duplicate Active Order Check ──────────────────────────────
        if (service_id) {
            const { data: activeOrders, error: dupErr } = await supabase
                .from('orders')
                .select('id, status, created_at')
                .eq('user_id', user.id)
                .eq('service_id', service_id)
                .eq('link', cleanedLink)
                .in('status', ['pending', 'processing', 'in progress'])
                .limit(1);

            if (!dupErr && activeOrders && activeOrders.length > 0) {
                return res.status(409).json({ error: 'Active order already exists.' });
            }
        }

        // ── STEP 4: Idempotency Check & Concurrency Mutex ─────────────────────
        const hashData = `${user.id}-${service_id || package_id}-${cleanedLink}-${effectiveQuantity}-${Math.floor(Date.now() / 60000)}`;
        const idempotencyHash = crypto.createHash('md5').update(hashData).digest('hex');

        // Distributed lock to serialize concurrent identical order submissions
        const lockKey = `smm:order:lock:${user.id}:${idempotencyHash}`;
        let lockAcquired = true;
        if (redis) {
            try {
                const setRes = await redis.set(lockKey, 'locked', { nx: true, ex: 10 });
                lockAcquired = (setRes === 'OK' || setRes === true);
            } catch (redisLockErr) {
                console.warn('[ORDER CREATE] Redis lock warning:', redisLockErr.message);
            }
        }

        if (!lockAcquired) {
            return res.status(409).json({
                error: 'Order in progress',
                message: 'This order is currently being placed. Please wait a few seconds.',
            });
        }

        const { data: existingOrder } = await supabase
            .from('orders')
            .select('id, smmgen_order_id')
            .eq('user_id', user.id)
            .eq('idempotency_key', idempotencyHash)
            .maybeSingle();

        if (existingOrder) {
            return res.status(409).json({
                error: 'Duplicate order detected',
                message: 'A similar order was placed in the last minute.',
                order_id: existingOrder.id,
            });
        }

        // ── STEP 6: Atomic Balance Deduction & Order Creation ─────────────────
        const { data: rpcResult, error: rpcError } = await supabase.rpc('create_secure_order', {
            p_user_id: user.id,
            p_service_id: service_id || null,
            p_package_id: package_id || null,
            p_link: cleanedLink,
            p_quantity: parseInt(effectiveQuantity, 10),
            p_total_cost: calculatedTotalCost,
            p_idempotency_key: idempotencyHash,
        });

        if (rpcError || !rpcResult?.success) {
            return res.status(400).json({
                error: rpcError?.message || rpcResult?.message || 'Failed to process order',
            });
        }

        const order_id = rpcResult.order_id;
        const autoCompleteAt = resolveAutoCompleteAt(serviceRecord);

        // ── STEP 6.4: Route to PC Automation (send_to_pc / TikTok Motion) ──────
        const isPcRouted = 
            Boolean(serviceRecord?.send_to_pc) ||
            serviceRecord?.provider === 'tiktok_motion' ||
            serviceRecord?.custom_provider_service_ids?.tiktok_motion !== undefined ||
            (serviceRecord && String(serviceRecord.service_type || '').toLowerCase().startsWith('tiktok_motion'));

        if (isPcRouted) {
            console.log(`[ORDER] Order #${order_id} flagged for PC automation fulfillment. Routing to PC.`);
            
            // Determine action (like or save, default like)
            let pcAction = 'like';
            if (serviceRecord?.custom_provider_service_ids?.tiktok_motion) {
                pcAction = serviceRecord.custom_provider_service_ids.tiktok_motion;
            } else if (
                String(serviceRecord?.service_type || '').toLowerCase().includes('save') ||
                String(serviceRecord?.name || '').toLowerCase().includes('save') ||
                String(serviceRecord?.name || '').toLowerCase().includes('favorite')
            ) {
                pcAction = 'save';
            }

            await updateOrderWithAutoCompleteFallback(
                (payload) => supabase.from('orders').update(payload).eq('id', order_id),
                {
                    status: 'processing',
                    dynamic_provider: 'tiktok_motion',
                    dynamic_order_id: `motion_${order_id}`,
                    service_name: serviceItemName,
                    submitted_at: new Date().toISOString(),
                    comments: pcAction,
                    last_status_check: new Date().toISOString(),
                    ...(autoCompleteAt ? { auto_complete_at: autoCompleteAt } : {}),
                    ...(orderQuantityMax ? { quantity_max: orderQuantityMax } : {}),
                }
            );

            // Broadcast to PC Motion Telegram Bot / chat (must await)
            try {
                const motionDispatchResult = await dispatchMotionOrder({
                    order_id: String(order_id),
                    service_name: serviceItemName,
                    action: pcAction,
                    link: cleanedLink,
                    quantity: parseInt(effectiveQuantity, 10),
                    total_cost: calculatedTotalCost
                });
                console.log('[ORDER] TikTok Motion dispatch result:', JSON.stringify(motionDispatchResult));
            } catch (dispatchErr) {
                console.error('[ORDER] TikTok Motion dispatch error:', dispatchErr.message);
            }

            const post_order_video = await resolveAndCreatePostOrderVideo({
                supabase,
                userId: user.id,
                orderId: order_id,
                serviceRecord: service_id ? serviceRecord : null,
                packageRecord: package_id ? serviceRecord : null,
            });

            return res.status(200).json({
                success: true,
                order_id,
                new_balance: rpcResult.new_balance,
                message: `Order placed successfully (${pcAction.toUpperCase()}) and routed to PC automation.`,
                post_order_video,
            });
        }

        // ── STEP 6.5: Route to Telegram Workers (Admin selected / Comment services) ──
        const isTelegramRouted = 
            Boolean(serviceRecord?.send_to_telegram) ||
            (serviceRecord && (
                String(serviceRecord.service_type || '').toLowerCase().includes('comment') ||
                String(serviceRecord.name || '').toLowerCase().includes('comment')
            )) ||
            (serviceItemName && String(serviceItemName).toLowerCase().includes('comment'));

        if (isTelegramRouted) {
            console.log(`[ORDER] Order #${order_id} flagged for Telegram worker fulfillment. Routing to Telegram.`);
            await updateOrderWithAutoCompleteFallback(
                (payload) => supabase.from('orders').update(payload).eq('id', order_id),
                {
                    status: 'processing',
                    service_name: serviceItemName,
                    submitted_at: new Date().toISOString(),
                    comments: comments || null,
                    last_status_check: new Date().toISOString(),
                    ...(autoCompleteAt ? { auto_complete_at: autoCompleteAt } : {}),
                    ...(orderQuantityMax ? { quantity_max: orderQuantityMax } : {}),
                }
            );

            // Broadcast to registered Telegram workers (must await — Vercel kills function after res.send)
            try {
                const broadcastResult = await broadcastCommentOrder({
                    order_id: String(order_id),
                    service_name: serviceItemName,
                    platform: serviceRecord?.platform || 'social',
                    link: cleanedLink,
                    quantity: parseInt(effectiveQuantity, 10),
                    comments: comments || ''
                });
                console.log('[ORDER] Telegram broadcast result:', JSON.stringify(broadcastResult));
            } catch (broadcastErr) {
                console.error('[ORDER] Telegram broadcast error:', broadcastErr.message);
            }

            const post_order_video = await resolveAndCreatePostOrderVideo({
                supabase,
                userId: user.id,
                orderId: order_id,
                serviceRecord: service_id ? serviceRecord : null,
                packageRecord: package_id ? serviceRecord : null,
            });

            return res.status(200).json({
                success: true,
                order_id,
                new_balance: rpcResult.new_balance,
                message: 'Comment order placed successfully and routed to manual fulfillment workers.',
                post_order_video,
            });
        }

        // ── STEP 7: Call Provider API(s) ──────────────────────────────────────
        if (combo_components.length > 0) {
            // Write-ahead: record that dispatch has started before the provider call.
            // If this function is killed (timeout / client disconnect) after the
            // provider accepted the order, the row still shows it was handed off
            // instead of looking like it was never sent.
            await supabase.from('orders').update({
                status: 'processing',
                submitted_at: new Date().toISOString(),
            }).eq('id', order_id);

            const componentResults = [];
            let someSuccess = false;
            let allFailed = true;
            let lastError = null;
            let lastErrorDetails = null;

            for (const component of combo_components) {
                try {
                    const providerResponse = await placeProviderOrder(component.provider, {
                        service: component.service_id,
                        link: cleanedLink,
                        quantity: effectiveQuantity,
                        comments: comments || undefined,
                    });

                    console.log(`[ORDER] Provider response (${component.provider}):`, providerResponse);

                    const extId = extractOrderId(providerResponse);

                    if (extId) {
                        someSuccess = true;
                        allFailed = false;
                        componentResults.push({
                            provider: component.provider,
                            service_id: component.service_id,
                            provider_order_id: String(extId),
                            status: 'success',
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
                            error: errMsg,
                        });
                    }
                } catch (provErr) {
                    console.error(`[ORDER] Provider error (${component.provider}):`, provErr.message);
                    lastError = provErr.message;
                    lastErrorDetails = provErr.response?.data || null;
                    componentResults.push({
                        provider: component.provider,
                        service_id: component.service_id,
                        provider_order_id: null,
                        status: 'failed',
                        error: provErr.message,
                    });
                }
            }

            // ── Update Order Record with Provider IDs ─────────────────────────
            const updateData = {
                submitted_at: new Date().toISOString(),
                component_provider_order_ids: componentResults,
                last_status_check: new Date().toISOString(),
            };

            for (const resItem of componentResults) {
                if (resItem.status === 'success' && resItem.provider_order_id) {
                    const p = resItem.provider;
                    const pid = resItem.provider_order_id;
                    if (p === 'smmgen')          updateData.smmgen_order_id     = pid;
                    else if (p === 'smmcost')    updateData.smmcost_order_id   = pid;
                    else if (p === 'jbsmmpanel') updateData.jbsmmpanel_order_id = pid;
                    else if (p === 'worldofsmm') updateData.worldofsmm_order_id = pid;
                    else if (p === 'g1618')      updateData.g1618_order_id      = pid;
                    else if (p === 'oldsmm')     updateData.oldsmm_order_id     = pid;
                    else if (p === 'apiowner')   updateData.apiowner_order_id   = pid;
                    else if (p === 'tiksta')     updateData.tiksta_order_id     = pid;
                    else if (p === 'smmraja')    updateData.smmraja_order_id    = pid;
                    else if (p === 'smmtake')    updateData.smmtake_order_id    = pid;
                    else if (p === 'quickmedia') updateData.quickmedia_order_id = pid;
                    else {
                        updateData.dynamic_provider = p;
                        updateData.dynamic_order_id = pid;
                    }
                }
            }

            if (allFailed) {
                updateData.status = 'failed';
                updateData.last_provider_error = lastError;
                updateData.provider_error_details = lastErrorDetails;
            } else if (someSuccess && componentResults.some(r => r.status === 'failed')) {
                updateData.status = 'partial';
                if (autoCompleteAt) updateData.auto_complete_at = autoCompleteAt;
                if (orderQuantityMax) updateData.quantity_max = orderQuantityMax;
            } else {
                updateData.status = 'processing';
                if (autoCompleteAt) updateData.auto_complete_at = autoCompleteAt;
                if (orderQuantityMax) updateData.quantity_max = orderQuantityMax;
            }

            await updateOrderWithAutoCompleteFallback(
                (payload) => supabase.from('orders').update(payload).eq('id', order_id),
                updateData
            );

            // Update transaction description with provider order ID
            try {
                const primaryProviderOrderId = updateData.quickmedia_order_id || updateData.smmtake_order_id || updateData.smmraja_order_id || updateData.tiksta_order_id || updateData.apiowner_order_id || updateData.oldsmm_order_id || updateData.smmgen_order_id || updateData.smmcost_order_id || updateData.jbsmmpanel_order_id || updateData.worldofsmm_order_id || updateData.g1618_order_id || updateData.dynamic_order_id;
                if (primaryProviderOrderId) {
                    await supabase.from('transactions').update({
                        description: `Order #${primaryProviderOrderId} (${serviceItemName})`
                    }).eq('order_id', order_id).eq('type', 'order');
                }
            } catch (txDescErr) {
                console.warn('[ORDER] Non-critical: Failed to update transaction description with provider ID:', txDescErr.message);
            }

            // ── Handle Success & Partial Failures ─────────────────────────────
            if (someSuccess) {
                let currentBalance = rpcResult.new_balance;
                const failedComponents = componentResults.filter(r => r.status === 'failed');

                // If some components failed in a combo order, automatically issue a partial refund
                if (failedComponents.length > 0 && combo_components.length > 0) {
                    const failedFraction = failedComponents.length / combo_components.length;
                    const partialRefundAmount = Math.round((calculatedTotalCost * failedFraction + Number.EPSILON) * 100) / 100;

                    if (partialRefundAmount > 0) {
                        console.log(`[ORDER] Processing partial auto-refund for order ${order_id}: ${partialRefundAmount} GHS (${failedComponents.length}/${combo_components.length} components failed)`);

                        const partialRefundResult = await supabase.rpc('process_automatic_refund', {
                            p_order_id:       String(order_id),
                            p_refund_amount:  partialRefundAmount,
                            p_refund_type:    'partial',
                            p_remains:        0,
                            p_provider_error: lastError || 'Partial combo component placement failure',
                            p_error_details:  JSON.stringify({
                                components: componentResults,
                                failed_count: failedComponents.length,
                                total_count: combo_components.length,
                                refund_amount: partialRefundAmount,
                            }),
                        });

                        if (partialRefundResult.data?.success) {
                            currentBalance = partialRefundResult.data.new_balance;
                            console.log('[ORDER] Partial auto-refund successful for combo order:', {
                                order_id,
                                amount: partialRefundAmount,
                                new_balance: currentBalance,
                            });
                        } else {
                            console.error('[ORDER] Partial auto-refund failed for combo order:', {
                                order_id,
                                error: partialRefundResult.data?.error || partialRefundResult.error,
                            });
                        }
                    }
                }

                const post_order_video = await resolveAndCreatePostOrderVideo({
                    supabase,
                    userId: user.id,
                    orderId: order_id,
                    serviceRecord: service_id ? serviceRecord : null,
                    packageRecord: package_id ? serviceRecord : null,
                });

                return res.status(200).json({
                    success: true,
                    order_id,
                    components: componentResults,
                    new_balance: currentBalance,
                    post_order_video,
                });
            }

            // ── Handle Total Failure & Auto-Refund ────────────────────────────
            if (allFailed) {
                // Classify error
                const errorType = classifyProviderError(lastError, lastErrorDetails);
                const isUserLinkOrInputError =
                    errorType === 'PROVIDER_INVALID_LINK' ||
                    /active order with this link|bad link|invalid link|private account/i.test(String(lastError || ''));

                if (isUserLinkOrInputError) {
                    console.warn('[ORDER] Provider rejected order input/link:', {
                        order_id,
                        errorType,
                        lastError,
                    });
                } else {
                    console.error('[ORDER] All providers failed for order:', {
                        order_id,
                        lastError,
                        lastErrorDetails,
                    });
                }

                // Update order with classification
                await supabase.from('orders').update({
                    last_provider_error: lastError || errorType,
                    provider_error_details: {
                        error_classification: errorType,
                        error: lastError,
                        details: lastErrorDetails,
                    },
                }).eq('id', order_id);

                // Auto-refund
                const refundResult = await supabase.rpc('process_automatic_refund', {
                    p_order_id:       String(order_id),
                    p_refund_amount:  calculatedTotalCost,
                    p_refund_type:    'full',
                    p_remains:        0,
                    p_provider_error: lastError || 'Provider failed to place order',
                    p_error_details:  JSON.stringify({
                        components: componentResults,
                        error: lastError,
                        details: lastErrorDetails,
                    }),
                });

                if (refundResult.data?.success) {
                    console.log('[ORDER] Auto-refund successful:', {
                        order_id,
                        amount: calculatedTotalCost,
                        new_balance: refundResult.data.new_balance,
                    });
                    return res.status(200).json({
                        success: false,
                        refunded: true,
                        message: 'Refunded automatically.',
                        order_id,
                    });
                } else {
                    console.error('[ORDER] CRITICAL: Auto-refund failed!', {
                        order_id,
                        refundError: refundResult.data?.error || refundResult.error,
                    });
                    try {
                        await supabase.rpc('log_system_event', {
                            p_type:        'auto_refund_failed',
                            p_severity:    'critical',
                            p_source:      'order-create',
                            p_description: `Auto-refund failed for order ${order_id}. MANUAL REFUND REQUIRED.`,
                            p_metadata:    {
                                order_id,
                                user_id: user.id,
                                amount: calculatedTotalCost,
                                provider_error: lastError,
                                refund_error: refundResult.data?.error,
                            },
                        });
                    } catch {}

                    return res.status(502).json({
                        error: 'Provider temporarily unavailable.',
                        message: 'Your order could not be placed. Please contact support if your balance was deducted.',
                        order_id,
                    });
                }
            }
        }

        // ── No provider configured ─────────────────────────────────────────────
        const noProviderNowIso = new Date().toISOString();
        await updateOrderWithAutoCompleteFallback(
            (payload) => supabase.from('orders').update(payload).eq('id', order_id),
            autoCompleteAt
                ? {
                    status: 'processing',
                    submitted_at: noProviderNowIso,
                    last_status_check: noProviderNowIso,
                    last_provider_error: null,
                    auto_complete_at: autoCompleteAt,
                    ...(orderQuantityMax ? { quantity_max: orderQuantityMax } : {}),
                }
                : {
                    status: 'pending',
                    submitted_at: noProviderNowIso,
                    last_provider_error: 'No provider configured for this service',
                    ...(orderQuantityMax ? { quantity_max: orderQuantityMax } : {}),
                }
        );

        const post_order_video = await resolveAndCreatePostOrderVideo({
            supabase,
            userId: user.id,
            orderId: order_id,
            serviceRecord: service_id ? serviceRecord : null,
            packageRecord: package_id ? serviceRecord : null,
        });

        return res.status(200).json({
            success: true,
            order_id,
            new_balance: rpcResult.new_balance,
            ...(autoCompleteAt
                ? {
                    auto_complete_at: autoCompleteAt,
                    message: 'Order placed and scheduled for automatic completion.',
                }
                : { warning: 'No provider configured for this service' }),
            post_order_video,
        });

    } catch (error) {
        console.error('[ORDER] Unexpected error:', error);
        return res.status(500).json({ error: 'Internal server error' });
    }
}

// ─────────────────────────────────────────────────────────────────────────────
// Provider Service Validation Helper
//
// Returns:
//   true   — service exists and is valid
//   false  — service explicitly not found / invalid (provider confirmed)
//   null   — inconclusive (network error, API unavailable, format unknown)
// ─────────────────────────────────────────────────────────────────────────────
async function validateProviderService(provider, providerServiceId) {
    try {
        const apiConfig = await getProviderApiConfig(provider);
        if (!apiConfig) return null; // Unknown provider — skip

        const { url, key, useJson } = apiConfig;
        if (!key) return null; // API key not configured — skip

        let response;
        if (useJson) {
            response = await fetch(url, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ key, action: 'services' }),
                signal: AbortSignal.timeout(10000), // 10-second timeout
            });
        } else {
            const params = new URLSearchParams({ key, action: 'services' });
            response = await fetch(url, {
                method: 'POST',
                headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
                body: params,
                signal: AbortSignal.timeout(10000),
            });
        }

        if (!response.ok) return null; // Provider API error — fail open

        const data = await response.json();
        if (!Array.isArray(data)) return null; // Unexpected format — fail open

        // Check if the service ID exists in the list
        const serviceIdStr = String(providerServiceId).trim();
        const found = data.some(s => {
            const sid = String(s.service || s.id || '').trim();
            return sid === serviceIdStr;
        });

        console.log(`[ORDER] Provider service validation [${provider}] service ${providerServiceId}:`, found ? 'FOUND' : 'NOT FOUND');
        return found; // true = valid, false = not found

    } catch (err) {
        // Network timeout, parse error, etc. — fail open (do not block order)
        console.warn(`[ORDER] Provider service validation inconclusive [${provider}]:`, err.message);
        return null;
    }
}

const PROVIDER_CONFIG_MAP = {
    smmgen: { urlKey: 'SMMGEN_API_URL', keyKey: 'SMMGEN_API_KEY', defaultUrl: 'https://smmgen.com/api/v2', useJson: true },
    smmcost: { urlKey: 'SMMCOST_API_URL', keyKey: 'SMMCOST_API_KEY', defaultUrl: 'https://api.smmcost.com', useJson: false },
    jbsmmpanel: { urlKey: 'JBSMMPANEL_API_URL', keyKey: 'JBSMMPANEL_API_KEY', defaultUrl: 'https://jbsmmpanel.com/api/v2', useJson: false },
    worldofsmm: { urlKey: 'WORLDOFSMM_API_URL', keyKey: 'WORLDOFSMM_API_KEY', defaultUrl: 'https://worldofsmm.com/api/v2', useJson: false },
    g1618: { urlKey: 'G1618_API_URL', keyKey: 'G1618_API_KEY', defaultUrl: 'https://g1618.com/api/v2', useJson: false },
    oldsmm: { urlKey: 'OLDSMM_API_URL', keyKey: 'OLDSMM_API_KEY', defaultUrl: 'https://oldsmm.com/api/v2', useJson: false },
    apiowner: { urlKey: 'APIOWNER_API_URL', keyKey: 'APIOWNER_API_KEY', defaultUrl: 'https://apiowner.com/api/v2', useJson: false },
    tiksta: { urlKey: 'TIKSTA_API_URL', keyKey: 'TIKSTA_API_KEY', defaultUrl: 'https://tiksta.com/api/v2', useJson: false },
    smmraja: { urlKey: 'SMMRAJA_API_URL', keyKey: 'SMMRAJA_API_KEY', defaultUrl: 'https://www.smmraja.com/api/v3', useJson: false },
    smmtake: { urlKey: 'SMMTAKE_API_URL', keyKey: 'SMMTAKE_API_KEY', defaultUrl: 'https://smmtake.com/api/v2', useJson: false },
    quickmedia: { urlKey: 'QUICKMEDIA_API_URL', keyKey: 'QUICKMEDIA_API_KEY', defaultUrl: 'https://thequickmediasoft.com/api/v2', useJson: false },
};

/**
 * Returns API config for a given provider, or null if unknown.
 */
async function getProviderApiConfig(provider) {
    const spec = PROVIDER_CONFIG_MAP[String(provider || '').toLowerCase()];
    if (!spec) return null;
    const [url, key] = await Promise.all([
        getConfig(spec.urlKey, spec.defaultUrl),
        getConfig(spec.keyKey),
    ]);
    return { url, key, useJson: spec.useJson };
}

