/**
 * User API: Cancel Order(s)
 *
 * Lets a signed-in customer cancel their own order(s) at the upstream provider
 * and refunds whatever the provider accepted back to the wallet.
 *
 * Provider contract (standard SMM panel API):
 *   key    - provider API key
 *   action - "cancel"
 *   orders - provider order IDs, comma separated (max 100)
 *
 * Response: [{ "order": 2, "cancel": 1 }, { "order": 9, "cancel": { "error": "..." } }]
 *
 * Behaviour:
 *  - Only orders owned by the caller (admins may cancel any order) are touched.
 *  - Only orders that are pending / processing / in progress can be cancelled.
 *  - An accepted cancellation does NOT refund straight away. The request is
 *    recorded and the order keeps its status; the status sync (user "Check",
 *    background sync or the cron) is what flips the order to Canceled and
 *    releases the refund through the existing automatic-refund path.
 *  - Orders that never reached a provider cannot be flipped by anyone, so
 *    those are cancelled locally and refunded immediately.
 *  - Rejected cancellations leave the order untouched and the reason is returned.
 *
 * Body: { order_ids: string[] } or { order_id: string }
 */

import { verifyAuth, getServiceRoleClient, getUserRole } from '../utils/auth.js';
import { cancelProviderOrders, normalizeCancelResponse } from '../utils/providers.js';
import { processComboBuilderRefund } from '../utils/comboRefundHelper.js';
import { setCorsHeaders } from '../utils/corsHeaders.js';

const MAX_ORDERS_PER_REQUEST = 100;

const CANCELLABLE_STATUSES = ['pending', 'processing', 'in progress'];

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

const ORDER_COLUMNS = [
    'id',
    'user_id',
    'status',
    'quantity',
    'total_cost',
    'refund_status',
    'reconciliation_log',
    'component_provider_order_ids',
    'dynamic_provider',
    'dynamic_order_id',
    ...Object.values(PROVIDER_ID_FIELDS)
].join(', ');

function isCancellableStatus(status) {
    return CANCELLABLE_STATUSES.includes(String(status || '').toLowerCase().trim());
}

function normalizeProviderId(provider, value) {
    if (value === undefined || value === null) return null;
    const text = String(value).trim();
    if (!text) return null;
    if (text.toLowerCase().startsWith('order not placed')) return null;
    if (provider === 'jbsmmpanel' && !(Number(text) > 0)) return null;
    return text;
}

/**
 * Every provider order that makes up this order row (combo components included).
 */
function resolveCancelTargets(order) {
    const targets = [];
    const seen = new Set();

    const push = (provider, rawId) => {
        const slug = String(provider || '').toLowerCase().trim();
        if (!slug) return;
        const id = normalizeProviderId(slug, rawId);
        if (!id) return;
        // smmgen_order_id defaults to the internal order UUID when nothing was placed
        if (slug === 'smmgen' && id === String(order.id)) return;
        const key = `${slug}:${id}`;
        if (seen.has(key)) return;
        seen.add(key);
        targets.push({ provider: slug, provider_order_id: id });
    };

    if (Array.isArray(order.component_provider_order_ids)) {
        for (const component of order.component_provider_order_ids) {
            if (!component || !component.provider) continue;
            const componentStatus = String(component.status || 'pending').toLowerCase();
            if (!isCancellableStatus(componentStatus)) continue;
            push(component.provider, component.provider_order_id ?? component.id ?? component.order_id);
        }
    }

    for (const [provider, field] of Object.entries(PROVIDER_ID_FIELDS)) {
        push(provider, order[field]);
    }

    if (order.dynamic_provider) push(order.dynamic_provider, order.dynamic_order_id);

    return targets;
}

function round2(value) {
    return Math.round((Number(value || 0) + Number.EPSILON) * 100) / 100;
}

/**
 * Credits the wallet for an order via the atomic refund RPC.
 */
async function refundOrder(supabase, order, amount, refundType, reason) {
    const refundAmount = round2(amount);

    if (!(refundAmount > 0)) {
        return { success: false, error: 'Nothing to refund' };
    }

    if (String(order.refund_status || '').toLowerCase() === 'succeeded') {
        return { success: false, error: 'Order already refunded' };
    }

    const { data, error } = await supabase.rpc('process_automatic_refund', {
        p_order_id: order.id,
        p_refund_amount: refundAmount,
        p_refund_type: refundType,
        p_remains: 0,
        p_provider_error: reason
    });

    if (error) {
        console.error(`[Cancel] Refund RPC error for order ${order.id}:`, error.message);
        return { success: false, error: error.message };
    }

    return data || { success: false, error: 'Refund failed' };
}

/**
 * Bumps the order into a cancelled/pending-refund state when no refund could be issued.
 */
async function markOrderCancelled(supabase, order, extra = {}) {
    await supabase
        .from('orders')
        .update({
            status: 'canceled',
            last_status_check: new Date().toISOString(),
            ...extra
        })
        .eq('id', order.id);
}

/**
 * Records an accepted cancellation without touching the order status.
 *
 * The provider has only queued the cancel at this point — the order stays
 * pending/processing until the status sync sees the panel report "Canceled",
 * which is also what releases the refund.
 */
async function markCancelRequested(supabase, order, acceptedTargets) {
    const log = Array.isArray(order.reconciliation_log) ? order.reconciliation_log : [];
    const entry = {
        action: 'cancel_requested',
        timestamp: new Date().toISOString(),
        provider_orders: acceptedTargets.map(t => ({ provider: t.provider, id: t.provider_order_id }))
    };

    await supabase
        .from('orders')
        .update({ reconciliation_log: [...log, entry] })
        .eq('id', order.id);
}

/**
 * Clears a pending "cancel requested" marker when the provider says no.
 */
async function markCancelRejected(supabase, order, error) {
    const log = Array.isArray(order.reconciliation_log) ? order.reconciliation_log : [];

    await supabase
        .from('orders')
        .update({
            reconciliation_log: [...log, { action: 'cancel_rejected', timestamp: new Date().toISOString(), error }]
        })
        .eq('id', order.id);
}

async function handleStandardOrder(supabase, order, targetResults) {
    const totalTargets = targetResults.length;
    const accepted = targetResults.filter(t => t.accepted);
    const rejected = targetResults.filter(t => !t.accepted);

    // Nothing was ever submitted upstream: no panel can flip these, so cancel
    // locally and refund in full right away.
    if (totalTargets === 0) {
        if (!isCancellableStatus(order.status)) {
            if (['completed', 'refunded', 'partial'].includes(String(order.status || '').toLowerCase())) {
                return { status: 'skipped', message: `Order is already ${order.status}` };
            }
            if (['canceled', 'cancelled'].includes(String(order.status || '').toLowerCase())) {
                return { status: 'skipped', message: 'Order is already canceled' };
            }
            return { status: 'skipped', message: 'This order can no longer be canceled' };
        }

        const refund = await refundOrder(supabase, order, order.total_cost, 'full', 'Cancelled by customer before submission');
        if (!refund.success) {
            await markOrderCancelled(supabase, order);
        }
        return {
            status: 'canceled',
            message: refund.success ? 'Order cancelled and refunded' : 'Order cancelled',
            refunded: !!refund.success,
            refund_amount: refund.success ? round2(refund.amount_refunded ?? order.total_cost) : 0,
            refund_error: refund.success ? null : refund.error
        };
    }

    if (accepted.length === 0) {
        const firstError = rejected[0]?.error || 'Provider rejected the cancellation';
        await markCancelRejected(supabase, order, firstError);
        return { status: 'rejected', message: firstError, refunded: false, refund_amount: 0 };
    }

    // Provider accepted: record the request and wait for the status sync.
    // Combo components keep their current status and flip individually as the
    // panel reports them, so the proportional refund lands with each one.
    await markCancelRequested(supabase, order, accepted);

    return {
        status: 'cancel_requested',
        message: rejected.length === 0
            ? 'Cancel requested — we will refund once the provider confirms'
            : `${accepted.length} of ${totalTargets} parts requested for cancellation — ${rejected[0].error}`,
        refunded: false,
        refund_amount: 0,
        awaiting_provider: true
    };
}

function childOwnerId(child) {
    const parent = Array.isArray(child.combo_parent_orders)
        ? child.combo_parent_orders[0]
        : child.combo_parent_orders;
    return parent?.user_id || null;
}

async function handleLegacyComboChild(supabase, child, ownerId) {
    const status = String(child.status || '').toLowerCase();

    if (!isCancellableStatus(status)) {
        return { status: 'skipped', message: `Sub-order is already ${child.status}` };
    }

    const providerId = normalizeProviderId(child.provider, child.provider_order_id);
    const cost = round2(child.cost);

    let accepted = false;
    let message = '';

    if (providerId) {
        try {
            const payload = await cancelProviderOrders(child.provider, [providerId]);
            const outcome = normalizeCancelResponse(payload, [providerId]).get(String(providerId));
            accepted = !!outcome?.accepted;
            message = outcome?.error || '';
        } catch (error) {
            return { status: 'error', message: error.message || 'Provider cancel failed' };
        }
    } else {
        // Never made it upstream — safe to cancel locally.
        accepted = true;
    }

    if (!accepted) {
        return { status: 'rejected', message: message || 'Provider rejected the cancellation' };
    }

    const logCancelRequested = async () => {
        try {
            await supabase.from('combo_logs').insert({
                parent_order_id: child.parent_order_id,
                child_order_id: child.id,
                log_type: 'provider_request',
                message: `Cancellation requested by customer for sub-order (${child.service_type || child.id.slice(0, 8)})`,
                details: { provider: child.provider, provider_order_id: providerId, requested_by: ownerId }
            });
        } catch (logError) {
            console.warn('[Cancel] combo_logs insert failed:', logError.message);
        }
    };

    // Never made it upstream: nothing can flip it, so cancel locally and refund now.
    if (!providerId) {
        await supabase
            .from('combo_child_orders')
            .update({ status: 'canceled', completed_at: new Date().toISOString(), updated_at: new Date().toISOString() })
            .eq('id', child.id);

        try {
            await supabase.rpc('update_combo_parent_order_status', { p_parent_order_id: child.parent_order_id });
        } catch (rpcError) {
            console.warn(`[Cancel] Parent status recalculation failed for ${child.parent_order_id}:`, rpcError.message);
        }

        let refund = { success: false, error: null };
        if (cost > 0 && ownerId) {
            refund = await processComboBuilderRefund(supabase, {
                parentOrderId: child.parent_order_id,
                childOrderId: child.id,
                userId: ownerId,
                amount: cost,
                refundType: 'full',
                reason: 'Combo sub-order cancelled by customer'
            });
        }

        return {
            status: 'canceled',
            message: refund.success ? 'Sub-order cancelled and refunded' : 'Sub-order cancelled',
            refunded: !!refund.success,
            refund_amount: refund.success ? cost : 0,
            refund_error: refund.success ? null : refund.error
        };
    }

    // Provider accepted: leave the child as-is so the status check flips it to
    // canceled and releases the refund for that component.
    await logCancelRequested();

    return {
        status: 'cancel_requested',
        message: 'Cancel requested — we will refund once the provider confirms',
        refunded: false,
        refund_amount: 0,
        awaiting_provider: true
    };
}

export default async function handler(req, res) {
    setCorsHeaders(req, res);
    if (req.method === 'OPTIONS') return res.status(200).end();
    if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });

    try {
        let user;
        try {
            const authResult = await verifyAuth(req);
            user = authResult.user;
        } catch (authError) {
            return res.status(401).json({ error: 'Authentication required', message: authError.message });
        }

        const body = req.body || {};
        const rawIds = body.order_ids || body.orderIds || (body.order_id ? [body.order_id] : []);
        const orderIds = [...new Set((Array.isArray(rawIds) ? rawIds : [rawIds]).map(id => String(id).trim()).filter(Boolean))];

        if (orderIds.length === 0) {
            return res.status(400).json({ error: 'order_id or order_ids is required' });
        }
        if (orderIds.length > MAX_ORDERS_PER_REQUEST) {
            return res.status(400).json({ error: `A maximum of ${MAX_ORDERS_PER_REQUEST} orders can be cancelled at once` });
        }

        const supabase = getServiceRoleClient();
        const role = await getUserRole(user, null).catch(() => 'user');
        const isAdmin = role === 'admin' || role === 'superadmin';

        // 1. Load the caller's orders
        let orderQuery = supabase.from('orders').select(ORDER_COLUMNS).in('id', orderIds);
        if (!isAdmin) orderQuery = orderQuery.eq('user_id', user.id);
        const { data: orderRows, error: orderError } = await orderQuery;

        if (orderError) throw orderError;

        const orders = orderRows || [];
        const foundIds = new Set(orders.map(o => String(o.id)));
        const missingIds = orderIds.filter(id => !foundIds.has(id));

        // 2. Legacy combo sub-orders live in their own table
        let comboChildren = [];
        if (missingIds.length > 0) {
            const { data: childRows, error: childError } = await supabase
                .from('combo_child_orders')
                .select('id, parent_order_id, provider, provider_order_id, service_type, status, cost, combo_parent_orders!inner(user_id)')
                .in('id', missingIds);

            if (childError) {
                console.warn('[Cancel] combo_child_orders lookup failed:', childError.message);
            } else {
                comboChildren = (childRows || []).filter(row => {
                    if (isAdmin) return true;
                    return childOwnerId(row) === user.id;
                });
            }
        }

        const comboChildIds = new Set(comboChildren.map(c => String(c.id)));
        const inaccessible = missingIds.filter(id => !comboChildIds.has(id));

        if (orders.length === 0 && comboChildren.length === 0) {
            return res.status(404).json({ error: 'No cancellable orders found for this account' });
        }

        // 3. Group provider order IDs per provider so each panel gets one batch call
        const groups = new Map(); // provider -> [{ order, target }]
        const orderTargets = new Map(); // orderId -> [{ provider, provider_order_id }]

        for (const order of orders) {
            const targets = isCancellableStatus(order.status) ? resolveCancelTargets(order) : [];
            orderTargets.set(order.id, targets);
            for (const target of targets) {
                if (!groups.has(target.provider)) groups.set(target.provider, []);
                groups.get(target.provider).push({ order, target });
            }
        }

        // 4. Fire the cancel requests
        const providerOutcomes = new Map(); // `${provider}:${id}` -> { accepted, error }
        await Promise.all([...groups.entries()].map(async ([provider, entries]) => {
            const ids = entries.map(e => e.target.provider_order_id);
            try {
                const payload = await cancelProviderOrders(provider, ids);
                const normalized = normalizeCancelResponse(payload, ids);
                for (const id of ids) {
                    providerOutcomes.set(`${provider}:${id}`, normalized.get(String(id)) || { accepted: false, error: 'No cancel result' });
                }
            } catch (error) {
                for (const id of ids) {
                    providerOutcomes.set(`${provider}:${id}`, { accepted: false, error: error.message || 'Provider cancel failed' });
                }
            }
        }));

        // 5. Apply the outcome per order
        const results = [];

        for (const order of orders) {
            const targets = (orderTargets.get(order.id) || []).map(target => {
                const outcome = providerOutcomes.get(`${target.provider}:${target.provider_order_id}`);
                return { ...target, accepted: !!outcome?.accepted, error: outcome?.error || null };
            });

            try {
                const outcome = await handleStandardOrder(supabase, order, targets);
                results.push({ order_id: order.id, ...outcome });
            } catch (error) {
                console.error(`[Cancel] Failed to cancel order ${order.id}:`, error);
                results.push({ order_id: order.id, status: 'error', message: error.message || 'Failed to cancel order' });
            }
        }

        for (const child of comboChildren) {
            try {
                const outcome = await handleLegacyComboChild(supabase, child, childOwnerId(child));
                results.push({ order_id: child.id, ...outcome });
            } catch (error) {
                console.error(`[Cancel] Failed to cancel combo sub-order ${child.id}:`, error);
                results.push({ order_id: child.id, status: 'error', message: error.message || 'Failed to cancel sub-order' });
            }
        }

        for (const id of inaccessible) {
            results.push({ order_id: id, status: 'skipped', message: 'Order not found for this account' });
        }

        const summary = {
            requested: orderIds.length,
            cancel_requested: results.filter(r => r.status === 'cancel_requested').length,
            canceled: results.filter(r => r.status === 'canceled').length,
            rejected: results.filter(r => r.status === 'rejected' || r.status === 'error').length,
            skipped: results.filter(r => r.status === 'skipped').length,
            refunded_total: round2(results.reduce((sum, r) => sum + (r.refund_amount || 0), 0))
        };

        console.log(`[Cancel] User ${user.id}: ${summary.cancel_requested} cancel request(s) sent, ${summary.canceled} cancelled locally, ${summary.rejected} rejected (refunded ₵${summary.refunded_total})`);

        return res.status(200).json({ success: true, results, summary });
    } catch (error) {
        console.error('Order cancel error:', error);
        return res.status(error.status || 500).json({ error: error.message || 'Internal server error' });
    }
}
