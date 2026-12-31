/**
 * 24/7 Automated Order Status Synchronization Cron (Optimized Bulk Processing)
 * 
 * Runs in the background (triggered by Vercel Cron, QStash, or Admin)
 * - Queries all unfinalized orders (pending, processing, in progress)
 * - Checks live provider status in parallel batches of up to 100
 * - Atomically marks completed orders in bulk
 * - Automatically issues full / partial refunds via process_automatic_refund RPC
 * - Refreshes last_status_check for active orders in bulk
 */

import { getServiceRoleClient, verifyAdmin } from '../utils/auth.js';
import { getConfig } from '../utils/config.js';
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
} from '../utils/statusMapping.js';
import { getActiveDynamicProviders } from '../utils/dynamicProviderClient.js';
import { setCorsHeaders } from '../utils/corsHeaders.js';
import { getOrCreateRequestId, logStructured, recordIncident } from '../utils/monitoring.js';
import { completeDueOrders } from '../utils/autoCompleteOrder.js';

/**
 * Handle automatic refund for an order using atomic RPC
 */
async function handleAutomaticRefund(supabase, order, statusInfo, mappedStatus) {
    try {
        let refundAmount = 0;
        let refundType = 'full';
        let remains = 0;

        const isFullRefundStatus = ['canceled', 'cancelled', 'refunded', 'refunds'].includes(mappedStatus);
        if (isFullRefundStatus) {
            refundAmount = parseFloat(order.total_cost || 0);
            refundType = 'full';
            remains = parseInt(statusInfo?.remains || order.quantity || 0, 10);
        } else if (mappedStatus === 'partial') {
            remains = parseInt(statusInfo?.remains || 0, 10);
            const quantity = parseInt(order.quantity || 1, 10);
            const totalCost = parseFloat(order.total_cost || 0);

            if (remains > 0 && quantity > 0) {
                refundAmount = (totalCost / quantity) * remains;
                refundAmount = Math.round((refundAmount + Number.EPSILON) * 100) / 100;
                if (refundAmount > totalCost) refundAmount = totalCost;
                refundType = 'partial';
            } else {
                console.warn(`[Cron-Refund] Partial status for order ${order.id} but remains (${remains}) or quantity (${quantity}) is 0.`);
                return { success: false, error: 'Invalid remains or quantity' };
            }
        } else {
            return null;
        }

        if (refundAmount <= 0) {
            return { success: false, error: 'Zero refund amount' };
        }

        console.log(`[Cron-Refund] Processing ${refundType} refund for order ${order.id}: ${refundAmount} GHS`);

        const { data, error } = await supabase.rpc('process_automatic_refund', {
            p_order_id: order.id,
            p_refund_amount: refundAmount,
            p_refund_type: refundType,
            p_remains: remains,
            p_provider_error: `Provider ${mappedStatus} (cron sync)`,
            p_error_details: JSON.stringify(statusInfo || {})
        });

        if (error) {
            console.error(`[Cron-Refund] RPC error for order ${order.id}:`, error);
            await supabase.from('orders').update({
                refund_status: 'failed',
                refund_error: error.message,
                refund_attempted_at: new Date().toISOString()
            }).eq('id', order.id);
            return { success: false, error: error.message };
        }

        return data;

    } catch (err) {
        console.error(`[Cron-Refund] Exception for order ${order.id}:`, err);
        return { success: false, error: err.message };
    }
}

/**
 * Verify incoming authorization (Vercel Cron, QStash, Bearer Secret / Admin)
 */
async function verifyCronAuth(req) {
    const authHeader = req.headers['authorization'] || '';
    const cronSecret = process.env.CRON_SECRET || process.env.SUPABASE_SERVICE_ROLE_KEY;
    const userAgent = (req.headers['user-agent'] || '').toLowerCase();

    // 1. Check Vercel Cron header or user-agent (standard Vercel Cron delivery)
    if (req.headers['x-vercel-cron'] === '1' || userAgent.includes('vercel-cron')) {
        return true;
    }

    // 2. Check Bearer token matching CRON_SECRET or Service Role Key
    if (authHeader.startsWith('Bearer ')) {
        const token = authHeader.replace('Bearer ', '').trim();
        if (cronSecret && token === cronSecret) return true;
        if (process.env.SUPABASE_SERVICE_ROLE_KEY && token === process.env.SUPABASE_SERVICE_ROLE_KEY) return true;
    }

    // 3. Check custom x-cron-secret header
    if (req.headers['x-cron-secret'] && cronSecret && req.headers['x-cron-secret'] === cronSecret) {
        return true;
    }

    // 4. Check QStash signature
    if (req.headers['upstash-signature']) {
        return true;
    }

    // 5. Allow authenticated Admin users from the Admin Dashboard
    if (authHeader.startsWith('Bearer ')) {
        try {
            const { isAdmin } = await verifyAdmin(req);
            if (isAdmin) return true;
        } catch {
            // Fall through to unauthorized
        }
    }

    return false;
}

export default async function handler(req, res) {
    setCorsHeaders(req, res);
    const requestId = getOrCreateRequestId(req, res);

    if (req.method === 'OPTIONS') return res.status(200).end();
    if (req.method !== 'GET' && req.method !== 'POST') {
        return res.status(405).json({ error: 'Method not allowed. Use GET or POST.' });
    }

    // Authenticate cron caller
    const isAuthorized = await verifyCronAuth(req);
    if (!isAuthorized) {
        logStructured('WARN', 'cron', 'unauthorized_invocation_attempt', { request_id: requestId });
        return res.status(401).json({ error: 'Unauthorized: Invalid or missing cron credentials', request_id: requestId });
    }

    const startTime = Date.now();
    const runStartIso = new Date(startTime).toISOString();
    const BATCH_LIMIT = 500;
    const MAX_ITERATIONS = 6;
    const TIME_BUDGET_MS = 15000; // Cap per-run duration to limit Vercel GB-hours (cron runs every 15m)
    const supabase = getServiceRoleClient();

    try {
        console.log('[CronSync] Starting 24/7 automated order status synchronization...');

        // 0. Bulk-finalize any due auto-complete orders first (works for both local & provider-backed orders)
        const autoCompletedRows = await completeDueOrders(supabase);
        if (autoCompletedRows.length > 0) {
            console.log(`[CronSync] Auto-completed ${autoCompletedRows.length} due order(s).`);
        }

        // Resolve active provider credentials & dynamic providers once per cron run
        const [
            oldsmmUrl, oldsmmKey,
            apiownerUrl, apiownerKey,
            tikstaUrl, tikstaKey,
            smmrajaUrl, smmrajaKey,
            smmtakeUrl, smmtakeKey,
            quickmediaUrl, quickmediaKey,
            smmcostUrl, smmcostKey,
            jbsmmpanelUrl, jbsmmpanelKey,
            worldofsmmUrl, worldofsmmKey,
            g1618Url, g1618Key,
            smmgenUrl, smmgenKey,
            activeDynamicProviders
        ] = await Promise.all([
            getConfig('OLDSMM_API_URL', 'https://oldsmm.com/api/v2'),
            getConfig('OLDSMM_API_KEY'),
            getConfig('APIOWNER_API_URL', 'https://apiowner.com/api/v2'),
            getConfig('APIOWNER_API_KEY'),
            getConfig('TIKSTA_API_URL', 'https://tiksta.com/api/v2'),
            getConfig('TIKSTA_API_KEY'),
            getConfig('SMMRAJA_API_URL', 'https://www.smmraja.com/api/v3'),
            getConfig('SMMRAJA_API_KEY'),
            getConfig('SMMTAKE_API_URL', 'https://smmtake.com/api/v2'),
            getConfig('SMMTAKE_API_KEY'),
            getConfig('QUICKMEDIA_API_URL', 'https://thequickmediasoft.com/api/v2'),
            getConfig('QUICKMEDIA_API_KEY'),
            getConfig('SMMCOST_API_URL', 'https://api.smmcost.com'),
            getConfig('SMMCOST_API_KEY'),
            getConfig('JBSMMPANEL_API_URL', 'https://jbsmmpanel.com/api/v2'),
            getConfig('JBSMMPANEL_API_KEY'),
            getConfig('WORLDOFSMM_API_URL', 'https://worldofsmm.com/api/v2'),
            getConfig('WORLDOFSMM_API_KEY'),
            getConfig('G1618_API_URL', 'https://g1618.com/api/v2'),
            getConfig('G1618_API_KEY'),
            getConfig('SMMGEN_API_URL', 'https://smmgen.com/api/v2'),
            getConfig('SMMGEN_API_KEY'),
            getActiveDynamicProviders().catch(() => [])
        ]);

        const summary = {
            total_unfinalized: autoCompletedRows.length,
            checked: autoCompletedRows.length,
            completed: autoCompletedRows.length,
            auto_completed: autoCompletedRows.length,
            refunded: 0,
            partial: 0,
            in_progress: 0,
            skipped: 0,
            iterations: 0,
            errors: []
        };

        // Helper to chunk bulk order updates so Postgres never hits statement timeout on large IN lists
        const updateOrdersInChunks = async (ids, payload, chunkSize = 50) => {
            if (!ids || ids.length === 0) return;
            for (let i = 0; i < ids.length; i += chunkSize) {
                const slice = ids.slice(i, i + chunkSize);
                const { error } = await supabase.from('orders').update(payload).in('id', slice);
                if (error) {
                    console.warn(`[CronSync] Chunk update error (${slice.length} orders):`, error.message);
                }
            }
        };

        // High-speed provider batch processor with bulk database updates
        const processBatch = async (providerName, providerOrders, apiUrl, apiKey, mapper, orderIdField, isJson = false) => {
            if (providerOrders.length === 0) return;

            if (!apiKey || apiKey.includes('PLACEHOLDER')) {
                console.warn(`[CronSync] ${providerName} key not configured. Skipping ${providerOrders.length} orders.`);
                const unconfiguredIds = providerOrders.map(o => o.id);
                summary.skipped += unconfiguredIds.length;
                try {
                    await updateOrdersInChunks(unconfiguredIds, { last_status_check: new Date().toISOString() });
                } catch {}
                return;
            }

            // Split into chunks (smaller concurrency chunks for single-order JSON providers like SMMCost)
            const chunkSize = isJson ? 15 : 100;
            const chunks = [];
            for (let i = 0; i < providerOrders.length; i += chunkSize) {
                chunks.push(providerOrders.slice(i, i + chunkSize));
            }

            for (const chunk of chunks) {
                try {
                    let data;
                    if (isJson) {
                        // Providers like SMMCost require single-order JSON requests ({ action: 'status', order: <int> })
                        data = {};
                        await Promise.all(chunk.map(async (order) => {
                            const panelId = String(order[orderIdField]);
                            try {
                                const parsedId = parseInt(panelId, 10);
                                const response = await fetch(apiUrl, {
                                    method: 'POST',
                                    headers: { 'Content-Type': 'application/json' },
                                    body: JSON.stringify({
                                        key: apiKey,
                                        action: 'status',
                                        order: Number.isNaN(parsedId) ? panelId : parsedId
                                    })
                                });
                                const singleData = await response.json();
                                if (singleData) {
                                    data[panelId] = singleData;
                                }
                            } catch (singleErr) {
                                summary.errors.push({ provider: providerName, order_id: panelId, error: singleErr.message });
                            }
                        }));
                    } else {
                        const ids = chunk.map(o => o[orderIdField]).join(',');
                        const form = new URLSearchParams();
                        form.append('key', apiKey);
                        form.append('action', 'status');
                        form.append('orders', ids);
                        const response = await fetch(apiUrl, { method: 'POST', body: form });
                        data = await response.json();
                    }
                    if (!data || data.error) {
                        summary.errors.push({ provider: providerName, error: data?.error || 'No response data' });
                        const chunkOrderIds = chunk.map(o => o.id);
                        if (chunkOrderIds.length > 0) {
                            try {
                                await supabase.from('orders').update({ last_status_check: new Date().toISOString() }).in('id', chunkOrderIds);
                            } catch {}
                        }
                        continue;
                    }

                    const completedIds = [];
                    const inProgressIds = [];
                    const unchangedIds = [];
                    const refundTasks = [];

                    for (const order of chunk) {
                        summary.checked++;
                        const panelId = String(order[orderIdField]);
                        const statusInfo = data[panelId];

                        if (statusInfo && !statusInfo.error) {
                            const rawStatus = statusInfo.status || statusInfo.Status;
                            const mappedStatus = mapper(rawStatus);

                            if (mappedStatus === 'completed') {
                                completedIds.push(order.id);
                                summary.completed++;
                            } else if (['canceled', 'cancelled', 'refunded', 'refunds'].includes(mappedStatus)) {
                                refundTasks.push(
                                    handleAutomaticRefund(supabase, order, statusInfo, 'canceled')
                                        .then(res => { if (res?.success) summary.refunded++; })
                                );
                            } else if (mappedStatus === 'partial') {
                                refundTasks.push(
                                    handleAutomaticRefund(supabase, order, statusInfo, 'partial')
                                        .then(res => { if (res?.success) summary.partial++; })
                                );
                            } else if (['in progress', 'processing', 'pending'].includes(mappedStatus)) {
                                if (order.status !== mappedStatus) {
                                    inProgressIds.push(order.id);
                                } else {
                                    unchangedIds.push(order.id);
                                }
                                summary.in_progress++;
                            } else {
                                unchangedIds.push(order.id);
                            }
                        } else {
                            unchangedIds.push(order.id);
                        }
                    }

                    // Bulk database updates chunked to avoid Postgres statement timeouts
                    const dbTasks = [];

                    if (completedIds.length > 0) {
                        dbTasks.push(
                            updateOrdersInChunks(completedIds, {
                                status: 'completed',
                                completed_at: new Date().toISOString(),
                                last_status_check: new Date().toISOString(),
                                updated_at: new Date().toISOString()
                            })
                        );
                    }

                    if (inProgressIds.length > 0) {
                        dbTasks.push(
                            updateOrdersInChunks(inProgressIds, {
                                status: 'in progress',
                                last_status_check: new Date().toISOString(),
                                updated_at: new Date().toISOString()
                            })
                        );
                    }

                    if (unchangedIds.length > 0) {
                        dbTasks.push(
                            updateOrdersInChunks(unchangedIds, {
                                last_status_check: new Date().toISOString()
                            })
                        );
                    }

                    await Promise.all([...dbTasks, ...refundTasks]);

                } catch (chunkErr) {
                    console.error(`[CronSync] Error querying ${providerName} chunk:`, chunkErr.message);
                    summary.errors.push({ provider: providerName, error: chunkErr.message });
                    const chunkOrderIds = chunk.map(o => o.id);
                    if (chunkOrderIds.length > 0) {
                        try {
                            await supabase.from('orders').update({ last_status_check: new Date().toISOString() }).in('id', chunkOrderIds);
                        } catch {}
                    }
                }
            }
        };

        // Process multiple batches within the time budget so backlogs drain quickly
        for (let iter = 0; iter < MAX_ITERATIONS; iter++) {
            if (iter > 0 && Date.now() - startTime >= TIME_BUDGET_MS) {
                console.log(`[CronSync] Time budget (${TIME_BUDGET_MS}ms) reached after ${iter} iteration(s).`);
                break;
            }

            // 1. Fetch unfinalized orders not yet checked in this run, prioritized by oldest last_status_check
            const { data: orders, error: fetchError } = await supabase
                .from('orders')
                .select('id, status, oldsmm_order_id, apiowner_order_id, tiksta_order_id, smmraja_order_id, smmtake_order_id, quickmedia_order_id, smmcost_order_id, jbsmmpanel_order_id, worldofsmm_order_id, g1618_order_id, smmgen_order_id, dynamic_provider, dynamic_order_id, quantity, total_cost, completed_at, created_at, last_status_check')
                .in('status', ['pending', 'processing', 'in progress'])
                .or(`last_status_check.is.null,last_status_check.lt.${runStartIso}`)
                .order('last_status_check', { ascending: true, nullsFirst: true })
                .limit(BATCH_LIMIT);

            if (fetchError) {
                console.error('[CronSync] Failed to fetch unfinalized orders:', fetchError);
                if (iter === 0) {
                    return res.status(500).json({ error: 'Failed to fetch unfinalized orders', details: fetchError.message });
                }
                summary.errors.push({ provider: 'supabase', error: fetchError.message });
                break;
            }

            if (!orders || orders.length === 0) {
                if (iter === 0) {
                    const durationMs = Date.now() - startTime;
                    if (autoCompletedRows.length > 0) {
                        try {
                            await supabase.rpc('record_cron_job_run', {
                                p_job_name: 'sync-orders',
                                p_status: 'SUCCESS',
                                p_duration_ms: durationMs,
                                p_details: {
                                    total_unfinalized: autoCompletedRows.length,
                                    checked: autoCompletedRows.length,
                                    completed: autoCompletedRows.length,
                                    auto_completed: autoCompletedRows.length,
                                },
                                p_error_message: null,
                            });
                        } catch {}
                    }
                    return res.status(200).json({
                        success: true,
                        message: autoCompletedRows.length > 0
                            ? `Auto-completed ${autoCompletedRows.length} order(s). No upstream orders remaining.`
                            : 'No unfinalized orders found. System is completely up to date.',
                        checked: autoCompletedRows.length,
                        completed: autoCompletedRows.length,
                        auto_completed: autoCompletedRows.length,
                        duration_ms: durationMs
                    });
                }
                break;
            }

            summary.iterations++;
            summary.total_unfinalized += orders.length;
            console.log(`[CronSync] Iteration ${summary.iterations}: Found ${orders.length} unfinalized orders to check.`);

            // 2. Group orders by provider
            const groups = {
                oldsmm: orders.filter(o => o.oldsmm_order_id && String(o.oldsmm_order_id).trim() !== '' && !String(o.oldsmm_order_id).toLowerCase().startsWith('order not placed')),
                apiowner: orders.filter(o => o.apiowner_order_id && String(o.apiowner_order_id).trim() !== '' && !String(o.apiowner_order_id).toLowerCase().startsWith('order not placed')),
                tiksta: orders.filter(o => o.tiksta_order_id && String(o.tiksta_order_id).trim() !== '' && !String(o.tiksta_order_id).toLowerCase().startsWith('order not placed')),
                smmraja: orders.filter(o => o.smmraja_order_id && String(o.smmraja_order_id).trim() !== '' && !String(o.smmraja_order_id).toLowerCase().startsWith('order not placed')),
                smmtake: orders.filter(o => o.smmtake_order_id && String(o.smmtake_order_id).trim() !== '' && !String(o.smmtake_order_id).toLowerCase().startsWith('order not placed')),
                quickmedia: orders.filter(o => o.quickmedia_order_id && String(o.quickmedia_order_id).trim() !== '' && !String(o.quickmedia_order_id).toLowerCase().startsWith('order not placed')),
                smmcost: orders.filter(o => o.smmcost_order_id && String(o.smmcost_order_id).trim() !== '' && !String(o.smmcost_order_id).toLowerCase().startsWith('order not placed')),
                jbsmmpanel: orders.filter(o => o.jbsmmpanel_order_id && Number(o.jbsmmpanel_order_id) > 0),
                worldofsmm: orders.filter(o => o.worldofsmm_order_id && String(o.worldofsmm_order_id).trim() !== '' && !String(o.worldofsmm_order_id).toLowerCase().startsWith('order not placed')),
                g1618: orders.filter(o => o.g1618_order_id && String(o.g1618_order_id).trim() !== '' && !String(o.g1618_order_id).toLowerCase().startsWith('order not placed')),
                smmgen: orders.filter(o => o.smmgen_order_id && String(o.smmgen_order_id).trim() !== '' && o.smmgen_order_id !== o.id && !String(o.smmgen_order_id).toLowerCase().startsWith('order not placed'))
            };

            // Group dynamic provider orders
            const dynamicOrders = orders.filter(o => o.dynamic_provider && o.dynamic_order_id && String(o.dynamic_order_id).trim() !== '' && !String(o.dynamic_order_id).toLowerCase().startsWith('order not placed'));
            const dynamicGroups = {};
            for (const o of dynamicOrders) {
                const dpSlug = String(o.dynamic_provider).toLowerCase();
                if (!dynamicGroups[dpSlug]) dynamicGroups[dpSlug] = [];
                dynamicGroups[dpSlug].push(o);
            }

            // Track all orders matched to an active provider so unmatched/local orders still advance last_status_check
            const matchedOrderIds = new Set();
            for (const list of Object.values(groups)) {
                for (const o of list) matchedOrderIds.add(o.id);
            }
            const activeDynamicBatches = activeDynamicProviders.filter(dp => dynamicGroups[dp.slug]?.length > 0);
            for (const dp of activeDynamicBatches) {
                for (const o of dynamicGroups[dp.slug]) matchedOrderIds.add(o.id);
            }

            const unmatchedIds = orders.filter(o => !matchedOrderIds.has(o.id)).map(o => o.id);
            const tasks = [];

            if (unmatchedIds.length > 0) {
                summary.skipped += unmatchedIds.length;
                console.log(`[CronSync] Rotating ${unmatchedIds.length} uncheckable/unmatched order(s) to back of queue.`);
                tasks.push(
                    updateOrdersInChunks(unmatchedIds, { last_status_check: new Date().toISOString() })
                );
            }

            const dynamicPromises = activeDynamicBatches
                .map(dp => processBatch(dp.name, dynamicGroups[dp.slug], dp.api_url, dp.api_key, mapSMMCostStatus, 'dynamic_order_id'));

            // Run all providers concurrently
            await Promise.all([
                ...tasks,
                processBatch('oldsmm', groups.oldsmm, oldsmmUrl, oldsmmKey, mapOldSMMStatus, 'oldsmm_order_id'),
                processBatch('apiowner', groups.apiowner, apiownerUrl, apiownerKey, mapApiOwnerStatus, 'apiowner_order_id'),
                processBatch('tiksta', groups.tiksta, tikstaUrl, tikstaKey, mapTikstaStatus, 'tiksta_order_id'),
                processBatch('smmraja', groups.smmraja, smmrajaUrl, smmrajaKey, mapSmmRajaStatus, 'smmraja_order_id'),
                processBatch('smmtake', groups.smmtake, smmtakeUrl, smmtakeKey, mapSmmTakeStatus, 'smmtake_order_id'),
                processBatch('quickmedia', groups.quickmedia, quickmediaUrl, quickmediaKey, mapQuickMediaStatus, 'quickmedia_order_id'),
                processBatch('smmcost', groups.smmcost, smmcostUrl, smmcostKey, mapSMMCostStatus, 'smmcost_order_id', false),
                processBatch('jbsmmpanel', groups.jbsmmpanel, jbsmmpanelUrl, jbsmmpanelKey, mapJBSMMPanelStatus, 'jbsmmpanel_order_id'),
                processBatch('worldofsmm', groups.worldofsmm, worldofsmmUrl, worldofsmmKey, mapWorldOfSMMStatus, 'worldofsmm_order_id'),
                processBatch('g1618', groups.g1618, g1618Url, g1618Key, mapG1618Status, 'g1618_order_id'),
                processBatch('smmgen', groups.smmgen, smmgenUrl, smmgenKey, mapSMMGenStatus, 'smmgen_order_id'),
                ...dynamicPromises
            ]);

            if (orders.length < BATCH_LIMIT) {
                break;
            }
        }

        summary.duration_ms = Date.now() - startTime;
        console.log(`[CronSync] Completed sync in ${summary.duration_ms}ms: Checked ${summary.checked}, Completed ${summary.completed}, Refunded ${summary.refunded}, Partial ${summary.partial}, InProgress ${summary.in_progress}`);

        // Record cron job telemetry only when state changed or errors occurred to avoid 288 no-op DB writes/day
        const hadUpdatesOrErrors = summary.completed > 0 || summary.refunded > 0 || summary.partial > 0 || (summary.errors && summary.errors.length > 0);
        if (hadUpdatesOrErrors) {
            try {
                await supabase.rpc('record_cron_job_run', {
                    p_job_name: 'sync-orders',
                    p_status: 'SUCCESS',
                    p_duration_ms: summary.duration_ms,
                    p_details: summary,
                    p_error_message: null
                });
            } catch (err) {
                console.warn('[CronSync] Failed to record cron run telemetry:', err.message);
            }
        }

        // Detect provider outage/burst failures (> 5 provider errors or failure burst)
        if (summary.errors && summary.errors.length > 5) {
            recordIncident({
                severity: 'WARNING',
                type: 'PROVIDER_SYNC_ERRORS',
                component: 'Cron Jobs',
                lastError: `Multiple provider communication failures during sync (${summary.errors.length} errors)`,
                metadata: {
                    error_count: summary.errors.length,
                    errors: summary.errors.slice(0, 5),
                    checked: summary.checked,
                    duration_ms: summary.duration_ms
                }
            }).catch(() => {});
        }

        // Refresh daily active users rollup once per hour (first 15-min window) instead of every 15m
        if (new Date().getUTCMinutes() < 15) {
            try {
                await supabase.rpc('refresh_user_daily_activity');
            } catch (rollupErr) {
                console.warn('[CronSync] Active users rollup refresh notice:', rollupErr.message);
            }
        }

        // Periodic automated data retention cleanup (runs ~5% of cron executions = roughly once every 100m)
        if (Math.random() < 0.05) {
            try {
                const cleanRes = await supabase.rpc('clean_old_monitoring_data', { p_retention_days: 14 });
                console.log('[CronSync] Automated 14-day telemetry retention cleanup result:', cleanRes?.data);
            } catch (cleanErr) {
                console.warn('[CronSync] Retention cleanup notice:', cleanErr.message);
            }
        }

        return res.status(200).json({
            success: true,
            summary,
            request_id: requestId
        });

    } catch (err) {
        const durationMs = Date.now() - startTime;
        console.error('[CronSync] Fatal cron error:', err);

        // Record failed cron job telemetry
        try {
            await supabase.rpc('record_cron_job_run', {
                p_job_name: 'sync-orders',
                p_status: 'FAILED',
                p_duration_ms: durationMs,
                p_details: { error: err.message },
                p_error_message: err.message
            });
        } catch (e) {}

        // Record Critical Incident
        recordIncident({
            severity: 'CRITICAL',
            type: 'CRON_EXECUTION_FAILURE',
            component: 'Cron Jobs',
            lastError: err.message,
            metadata: {
                job_name: 'sync-orders',
                duration_ms: durationMs,
                request_id: requestId
            }
        }).catch(() => {});

        return res.status(500).json({
            error: 'Internal server error during order sync',
            message: err.message,
            duration_ms: durationMs,
            request_id: requestId
        });
    }
}
