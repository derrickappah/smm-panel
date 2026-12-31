/**
 * Telegram Webhook / Updates Handler
 * 
 * Routes incoming worker updates (commands, callbacks, comment quantity text replies)
 */

import { getServiceRoleClient } from '../utils/auth.js';
import {
    sendTelegramMessage,
    editTelegramMessage,
    isValidTelegramUrl,
    answerTelegramCallbackQuery,
    trackOrderMessage,
    updateOrderMessagesToFinal
} from '../utils/telegramBot.js';
import { redis } from '../utils/redisClient.js';

// Cache key prefix for pending reply states
const PENDING_INPUT_KEY = 'tg_worker_pending:';
const PENDING_SEARCH_KEY = 'tg_worker_pending_search:';
const ORDER_ACTION_LOCK_KEY = 'tg_order_lock:';

export default async function handler(req, res) {
    if (req.method !== 'POST') {
        return res.status(200).json({ status: 'Telegram webhook receiver ready' });
    }

    const update = req.body;
    if (!update) {
        return res.status(200).end();
    }

    const supabase = getServiceRoleClient();

    try {
        // ── Case 1: Callback Query (Button Press) ─────────────────────────────
        if (update.callback_query) {
            const cq = update.callback_query;
            const chatId = cq.message.chat.id;
            const fromUser = cq.from;
            const data = cq.data || '';

            const ack = (text = null, showAlert = false) =>
                answerTelegramCallbackQuery(cq.id, text, showAlert);

            // Finalized button — never run any action again
            if (data.startsWith('order_final:')) {
                await ack('This order is already finalized.', false);
                return res.status(200).json({ ok: true });
            }

            if (data.startsWith('comment_done:')) {
                await ack();
                const orderId = data.split(':')[1];

                // Fetch current order status
                const { data: order } = await supabase
                    .from('orders')
                    .select('id, quantity, status, refund_status, service_name, link')
                    .eq('id', orderId)
                    .single();

                if (!order) {
                    await sendTelegramMessage(chatId, `❌ Order not found or expired.`);
                    return res.status(200).json({ ok: true });
                }

                const statusLower = String(order.status || '').toLowerCase();
                if (String(order.refund_status || '').toLowerCase() === 'succeeded' || statusLower === 'refunded' || statusLower === 'refunds') {
                    await sendTelegramMessage(chatId, `⛔ Order <code>#${orderId.substring(0, 8)}</code> has been refunded and cannot be marked as completed.`);
                    return res.status(200).json({ ok: true });
                }
                if (statusLower === 'canceled' || statusLower === 'cancelled') {
                    await sendTelegramMessage(chatId, `⛔ Order <code>#${orderId.substring(0, 8)}</code> is canceled and cannot be marked as completed.`);
                    return res.status(200).json({ ok: true });
                }

                if (statusLower === 'completed') {
                    await sendTelegramMessage(chatId, `🎉 Order <code>#${orderId.substring(0, 8)}</code> is already fully completed! Thanks for checking.`);
                    return res.status(200).json({ ok: true });
                }

                // Calculate remaining
                const { data: tasks } = await supabase
                    .from('worker_order_tasks')
                    .select('comments_done')
                    .eq('order_id', orderId);

                const currentDone = (tasks || []).reduce((acc, t) => acc + (t.comments_done || 0), 0);
                const remaining = Math.max(0, order.quantity - currentDone);

                if (remaining <= 0) {
                    await sendTelegramMessage(chatId, `🎉 Order <code>#${orderId.substring(0, 8)}</code> has reached its target of ${order.quantity} comments!`);
                    return res.status(200).json({ ok: true });
                }

                // If only 1 comment remaining or total quantity is 1, give quick 1-click option
                if (remaining === 1) {
                    // Record directly as 1 comment
                    const { data: result, error: rpcErr } = await supabase.rpc('record_worker_comment_completion', {
                        p_order_id: orderId,
                        p_telegram_user_id: fromUser.id,
                        p_comments_done: 1,
                        p_telegram_username: fromUser.username || null,
                        p_first_name: fromUser.first_name || null
                    });

                    if (rpcErr || !result?.success) {
                        await sendTelegramMessage(chatId, `⚠️ ${rpcErr?.message || result?.error || 'Failed to record task'}`);
                    } else {
                        await sendTelegramMessage(chatId, `✅ <b>Logged 1 comment for Order #${orderId.substring(0, 8)}!</b>\n\n🎯 <b>Progress:</b> ${result.total_comments_done}/${result.order_quantity} comments complete!${result.order_completed ? '\n🏆 <b>Order is now fully fulfilled!</b>' : ''}`);
                    }
                    return res.status(200).json({ ok: true });
                }

                // Save state waiting for user to send number of comments
                if (redis) {
                    await redis.set(`${PENDING_INPUT_KEY}${fromUser.id}`, JSON.stringify({
                        order_id: orderId,
                        order_short_id: orderId.substring(0, 8),
                        remaining
                    }), { ex: 300 }); // 5 minutes TTL
                }

                await sendTelegramMessage(
                    chatId,
                    `💬 <b>How many comments did you leave for Order #${orderId.substring(0, 8)}?</b>\n\nRemaining needed: <b>${remaining}</b>\n\n👉 <i>Reply to this chat with just the number (e.g. 1, 2, 5):</i>`
                );
                return res.status(200).json({ ok: true });
            }

            // Complete override handler — marks order 100% completed and edits buttons in-place
            if (data.startsWith('complete_override:')) {
                const orderId = data.split(':')[1];
                const lockKey = `${ORDER_ACTION_LOCK_KEY}${orderId}`;

                // Clear any pending comments question prompt state in Redis
                if (redis) {
                    await redis.del(`${PENDING_INPUT_KEY}${fromUser.id}`).catch(() => {});
                    const locked = await redis.set(lockKey, '1', { nx: true, ex: 10 }).catch(() => 'OK');
                    if (!locked) {
                        await ack('Action already in progress. Please wait.', true);
                        return res.status(200).json({ ok: true });
                    }
                }

                try {
                    const { data: order } = await supabase
                        .from('orders')
                        .select('id, status, refund_status, link')
                        .eq('id', orderId)
                        .single();

                    if (!order) {
                        await ack('Order not found.', true);
                        return res.status(200).json({ ok: true });
                    }

                    const statusLower = String(order.status || '').toLowerCase();
                    if (String(order.refund_status || '').toLowerCase() === 'succeeded' || statusLower === 'refunded' || statusLower === 'refunds') {
                        await updateOrderMessagesToFinal(orderId, order.link, 'refunded', chatId, cq.message?.message_id);
                        await ack('Order is already refunded and cannot be completed.', true);
                        return res.status(200).json({ ok: true });
                    }
                    if (statusLower === 'canceled' || statusLower === 'cancelled') {
                        await ack('Order is canceled and cannot be completed.', true);
                        return res.status(200).json({ ok: true });
                    }
                    if (statusLower === 'completed') {
                        await updateOrderMessagesToFinal(orderId, order.link, 'completed', chatId, cq.message?.message_id);
                        await ack('Order is already completed.', false);
                        return res.status(200).json({ ok: true });
                    }

                    const { data: result, error: rpcErr } = await supabase.rpc('override_worker_order_completion', {
                        p_order_id: orderId,
                        p_telegram_user_id: fromUser.id,
                        p_telegram_username: fromUser.username || null,
                        p_first_name: fromUser.first_name || null
                    });

                    if (rpcErr || !result?.success) {
                        await ack(rpcErr?.message || result?.error || 'Failed to complete order.', true);
                        return res.status(200).json({ ok: true });
                    }

                    await updateOrderMessagesToFinal(orderId, order.link, 'completed', chatId, cq.message?.message_id);
                    await ack('✅ Completed', false);
                    return res.status(200).json({ ok: true });
                } finally {
                    if (redis) {
                        await redis.del(lockKey).catch(() => {});
                    }
                }
            }

            // Refund order handler — refunds directly and edits buttons in-place (no new status message)
            if (data.startsWith('refund_order:')) {
                const orderId = data.split(':')[1];
                const lockKey = `${ORDER_ACTION_LOCK_KEY}${orderId}`;

                if (redis) {
                    await redis.del(`${PENDING_INPUT_KEY}${fromUser.id}`).catch(() => {});
                    const locked = await redis.set(lockKey, '1', { nx: true, ex: 10 }).catch(() => 'OK');
                    if (!locked) {
                        await ack('Action already in progress. Please wait.', true);
                        return res.status(200).json({ ok: true });
                    }
                }

                try {
                    const { data: order } = await supabase
                        .from('orders')
                        .select('id, quantity, total_cost, status, refund_status, service_name, link')
                        .eq('id', orderId)
                        .single();

                    if (!order) {
                        await ack('Order not found.', true);
                        return res.status(200).json({ ok: true });
                    }

                    const statusLower = String(order.status || '').toLowerCase();
                    if (String(order.refund_status || '').toLowerCase() === 'succeeded' || statusLower === 'refunded' || statusLower === 'refunds') {
                        await updateOrderMessagesToFinal(orderId, order.link, 'refunded', chatId, cq.message?.message_id);
                        await ack('Order is already refunded.', false);
                        return res.status(200).json({ ok: true });
                    }
                    if (statusLower === 'completed') {
                        await updateOrderMessagesToFinal(orderId, order.link, 'completed', chatId, cq.message?.message_id);
                        await ack('Order is already completed and cannot be refunded.', true);
                        return res.status(200).json({ ok: true });
                    }
                    if (statusLower === 'canceled' || statusLower === 'cancelled') {
                        await ack('Order is already canceled.', true);
                        return res.status(200).json({ ok: true });
                    }

                    const { data: tasks } = await supabase
                        .from('worker_order_tasks')
                        .select('comments_done')
                        .eq('order_id', orderId);

                    const currentDone = (tasks || []).reduce((acc, t) => acc + (t.comments_done || 0), 0);
                    const quantity = Number(order.quantity || 0);
                    const totalCost = Number(order.total_cost || 0);
                    const remaining = Math.max(0, quantity - currentDone);

                    if (remaining <= 0 || quantity <= 0) {
                        await ack('No remaining comments to refund.', true);
                        return res.status(200).json({ ok: true });
                    }

                    const refundType = currentDone > 0 ? 'partial' : 'full';
                    const refundAmount = currentDone > 0
                        ? Math.round((((totalCost * remaining) / quantity) + Number.EPSILON) * 100) / 100
                        : Math.round((totalCost + Number.EPSILON) * 100) / 100;

                    if (!(refundAmount > 0)) {
                        await ack('Calculated refund amount is 0.', true);
                        return res.status(200).json({ ok: true });
                    }

                    const workerName = fromUser.first_name || (fromUser.username ? `@${fromUser.username}` : `Worker ${fromUser.id}`);
                    const reason = `Refunded from Telegram bot by ${workerName} (${refundType}, ${remaining} remaining)`;

                    const { data: result, error: rpcErr } = await supabase.rpc('process_automatic_refund', {
                        p_order_id: orderId,
                        p_refund_amount: refundAmount,
                        p_refund_type: refundType,
                        p_remains: remaining,
                        p_provider_error: reason
                    });

                    if (rpcErr || !result?.success) {
                        await ack(rpcErr?.message || result?.error || 'Refund failed.', true);
                        return res.status(200).json({ ok: true });
                    }

                    await updateOrderMessagesToFinal(orderId, order.link, 'refunded', chatId, cq.message?.message_id);
                    await ack('✅ Refunded', false);
                    return res.status(200).json({ ok: true });
                } finally {
                    if (redis) {
                        await redis.del(lockKey).catch(() => {});
                    }
                }
            }

            // Cancel refund prompt
            if (data.startsWith('cancel_refund_prompt:')) {
                await ack();
                const orderId = data.split(':')[1];
                const shortId = orderId.substring(0, 8);
                await editTelegramMessage(chatId, cq.message?.message_id, `ℹ️ Refund cancelled for Order <code>#${shortId}</code>.`);
                return res.status(200).json({ ok: true });
            }

            // Execute confirmed refund
            if (data.startsWith('confirm_refund:')) {
                const orderId = data.split(':')[1];
                const shortId = orderId.substring(0, 8);

                const { data: order } = await supabase
                    .from('orders')
                    .select('id, quantity, total_cost, status, refund_status, service_name')
                    .eq('id', orderId)
                    .single();

                if (!order) {
                    await sendTelegramMessage(chatId, `❌ Order not found.`);
                    return res.status(200).json({ ok: true });
                }

                const statusLower = String(order.status || '').toLowerCase();
                if (String(order.refund_status || '').toLowerCase() === 'succeeded' || statusLower === 'refunded') {
                    await sendTelegramMessage(chatId, `ℹ️ Order <code>#${shortId}</code> is already refunded.`);
                    return res.status(200).json({ ok: true });
                }
                if (['completed', 'canceled', 'cancelled'].includes(statusLower)) {
                    await sendTelegramMessage(chatId, `⚠️ Order <code>#${shortId}</code> is ${order.status} and cannot be refunded.`);
                    return res.status(200).json({ ok: true });
                }

                const { data: tasks } = await supabase
                    .from('worker_order_tasks')
                    .select('comments_done')
                    .eq('order_id', orderId);

                const currentDone = (tasks || []).reduce((acc, t) => acc + (t.comments_done || 0), 0);
                const quantity = Number(order.quantity || 0);
                const totalCost = Number(order.total_cost || 0);
                const remaining = Math.max(0, quantity - currentDone);

                if (remaining <= 0 || quantity <= 0) {
                    await sendTelegramMessage(chatId, `⚠️ Order <code>#${shortId}</code> has no remaining comments to refund.`);
                    return res.status(200).json({ ok: true });
                }

                const refundType = currentDone > 0 ? 'partial' : 'full';
                const refundAmount = currentDone > 0
                    ? Math.round((((totalCost * remaining) / quantity) + Number.EPSILON) * 100) / 100
                    : Math.round((totalCost + Number.EPSILON) * 100) / 100;

                if (!(refundAmount > 0)) {
                    await sendTelegramMessage(chatId, `⚠️ Nothing to refund for Order <code>#${shortId}</code>.`);
                    return res.status(200).json({ ok: true });
                }

                const workerName = fromUser.first_name || (fromUser.username ? `@${fromUser.username}` : `Worker ${fromUser.id}`);
                const reason = `Refunded from Telegram bot by ${workerName} (${refundType}, ${remaining} remaining)`;

                const { data: result, error: rpcErr } = await supabase.rpc('process_automatic_refund', {
                    p_order_id: orderId,
                    p_refund_amount: refundAmount,
                    p_refund_type: refundType,
                    p_remains: remaining,
                    p_provider_error: reason
                });

                if (rpcErr || !result?.success) {
                    await sendTelegramMessage(chatId, `⚠️ Refund failed for <code>#${shortId}</code>: ${rpcErr?.message || result?.error || 'Unknown error'}`);
                    return res.status(200).json({ ok: true });
                }

                const refundedValue = Number(result.amount_refunded ?? refundAmount).toFixed(2);
                const msg =
                    `💸 <b>ORDER REFUNDED (${refundType.toUpperCase()})!</b>\n\n` +
                    `🆔 <b>Order ID:</b> <code>#${shortId}</code>\n` +
                    `👤 <b>Refunded By:</b> ${workerName}\n` +
                    `💰 <b>Amount Refunded:</b> <b>${refundedValue}</b>\n` +
                    `⏳ <b>Remaining Unfulfilled:</b> ${remaining} / ${quantity}\n\n` +
                    `<i>Customer wallet has been credited automatically.</i>`;

                const editRes = cq.message?.message_id
                    ? await editTelegramMessage(chatId, cq.message.message_id, msg)
                    : null;
                if (!editRes || !editRes.ok) {
                    await sendTelegramMessage(chatId, msg);
                }
                return res.status(200).json({ ok: true });
            }

            // Pagination for /orders command
            if (data.startsWith('orders_page:')) {
                await ack();
                const page = Math.max(1, parseInt(data.split(':')[1], 10) || 1);
                await sendActiveOrders(chatId, supabase, page, cq.message?.message_id);
                return res.status(200).json({ ok: true });
            }

            if (data.startsWith('order_status:')) {
                await ack();
                const orderId = data.split(':')[1];
                const { data: order } = await supabase
                    .from('orders')
                    .select('id, quantity, status, service_name, created_at')
                    .eq('id', orderId)
                    .single();

                if (!order) {
                    await sendTelegramMessage(chatId, `❌ Order not found.`);
                    return res.status(200).json({ ok: true });
                }

                const { data: tasks } = await supabase
                    .from('worker_order_tasks')
                    .select('comments_done')
                    .eq('order_id', orderId);

                const currentDone = (tasks || []).reduce((acc, t) => acc + (t.comments_done || 0), 0);
                const remaining = Math.max(0, order.quantity - currentDone);

                await sendTelegramMessage(
                    chatId,
                    `📊 <b>Order Status: #${orderId.substring(0, 8)}</b>\n\n` +
                    `📦 <b>Service:</b> ${order.service_name || 'Comments'}\n` +
                    `⚡ <b>Status:</b> <code>${order.status.toUpperCase()}</code>\n` +
                    `🔢 <b>Completed:</b> ${currentDone} / ${order.quantity}\n` +
                    `⏳ <b>Remaining:</b> ${remaining}`
                );
                return res.status(200).json({ ok: true });
            }

            return res.status(200).json({ ok: true });
        }

        // ── Case 2: Text Messages & Commands ─────────────────────────────────
        if (update.message) {
            const msg = update.message;
            const chatId = msg.chat.id;
            const fromUser = msg.from;
            const text = (msg.text || '').trim();

            // Check if user is sending a number response to a pending prompt
            if (redis) {
                const pendingRaw = await redis.get(`${PENDING_INPUT_KEY}${fromUser.id}`);
                if (pendingRaw) {
                    let pendingData = null;
                    try {
                        pendingData = typeof pendingRaw === 'string' ? JSON.parse(pendingRaw) : pendingRaw;
                    } catch (e) {}

                    if (pendingData && pendingData.order_id) {
                        const count = parseInt(text, 10);
                        if (!isNaN(count) && count > 0) {
                            // Clear pending state
                            await redis.del(`${PENDING_INPUT_KEY}${fromUser.id}`);

                            const { data: result, error: rpcErr } = await supabase.rpc('record_worker_comment_completion', {
                                p_order_id: pendingData.order_id,
                                p_telegram_user_id: fromUser.id,
                                p_comments_done: count,
                                p_telegram_username: fromUser.username || null,
                                p_first_name: fromUser.first_name || null
                            });

                            if (rpcErr || !result?.success) {
                                await sendTelegramMessage(chatId, `⚠️ ${rpcErr?.message || result?.error || 'Failed to record task'}`);
                            } else {
                                await sendTelegramMessage(
                                    chatId,
                                    `🎉 <b>Great job, ${fromUser.first_name}!</b>\n\n` +
                                    `✅ Logged: <b>${result.comments_recorded}</b> comment(s) for Order #${pendingData.order_short_id}\n` +
                                    `📈 Order Total: <b>${result.total_comments_done} / ${result.order_quantity}</b> completed` +
                                    `${result.order_completed ? '\n\n🏆 <b>Order is now 100% completed!</b>' : ''}`
                                );
                            }
                            return res.status(200).json({ ok: true });
                        }
                    }
                }

                // Check if user is replying to a pending search prompt
                const isPendingSearch = await redis.get(`${PENDING_SEARCH_KEY}${fromUser.id}`).catch(() => null);
                if (isPendingSearch) {
                    await redis.del(`${PENDING_SEARCH_KEY}${fromUser.id}`).catch(() => null);
                    await handleSearchOrders(chatId, supabase, text);
                    return res.status(200).json({ ok: true });
                }
            }

            // Normalize button taps to commands
            let command = text.toLowerCase().trim();
            if (command === '🔍 search order' || command === 'search order' || command.startsWith('/search') || command.startsWith('/find')) {
                command = '/search';
            } else if (command.includes('active orders') || command.startsWith('/orders') || command.startsWith('/tasks')) {
                command = '/orders';
            } else if (command.includes('my stats') || command.startsWith('/stats') || command.startsWith('/myorders')) {
                command = '/stats';
            } else if (command.includes('leaderboard') || command.startsWith('/leaderboard')) {
                command = '/leaderboard';
            } else if (command.includes('help') || command.startsWith('/help')) {
                command = '/help';
            }

            // Command: /start
            if (text === '/start' || text.startsWith('/start ')) {
                // Register worker in DB
                await supabase.rpc('register_telegram_worker', {
                    p_telegram_user_id: fromUser.id,
                    p_telegram_username: fromUser.username || null,
                    p_first_name: fromUser.first_name || null,
                    p_last_name: fromUser.last_name || null
                });

                const welcomeMsg = 
                    `👋 <b>Welcome to the Comment Tasks Bot, ${fromUser.first_name || 'Worker'}!</b>\n\n` +
                    `You are registered to receive manual comment orders in real time. 🚀\n\n` +
                    `<b>How it works:</b>\n` +
                    `1. When a customer orders comments, you'll receive a message here with the target link.\n` +
                    `2. Open the link and leave your comments.\n` +
                    `3. Press <b>'✅ I Commented'</b> and enter how many comments you posted.\n` +
                    `4. Your completed orders and stats are tracked automatically!\n\n` +
                    `<b>Commands & Quick Tap:</b>\n` +
                    `• /orders - View active non-completed orders (chunks of 5)\n` +
                    `• /search - Search for any order by ID or post link\n` +
                    `• /stats - View your personal performance & completed comments\n` +
                    `• /leaderboard - View top active workers\n` +
                    `• /help - Instructions and support`;

                const quickKeyboard = {
                    keyboard: [
                        [{ text: '📋 Active Orders' }, { text: '🔍 Search Order' }],
                        [{ text: '📊 My Stats' }, { text: '🏆 Leaderboard' }],
                        [{ text: 'ℹ️ Help' }]
                    ],
                    resize_keyboard: true,
                    is_persistent: true
                };

                await sendTelegramMessage(chatId, welcomeMsg, quickKeyboard);
                return res.status(200).json({ ok: true });
            }

            // Command: /search [query] or tapping "🔍 Search Order"
            if (command === '/search') {
                let searchQuery = '';
                // Only treat text as a direct query if user sent `/search <query>` or `/find <query>`
                if (text.startsWith('/search ') || text.startsWith('/find ')) {
                    const firstSpace = text.indexOf(' ');
                    searchQuery = text.substring(firstSpace + 1).trim();
                }

                if (searchQuery) {
                    await handleSearchOrders(chatId, supabase, searchQuery);
                    return res.status(200).json({ ok: true });
                }

                // If user tapped "🔍 Search Order" or sent bare `/search`, prompt them and set pending state
                if (redis) {
                    await redis.set(`${PENDING_SEARCH_KEY}${fromUser.id}`, '1', { ex: 300 }).catch(() => {});
                }

                await sendTelegramMessage(
                    chatId,
                    `🔍 <b>SEARCH ORDERS</b>\n\n` +
                    `Please reply with the <b>Order ID</b> (e.g. <code>#0c842f7d</code>) or paste the <b>Target Post Link</b> (e.g. TikTok / IG / FB link):`
                );
                return res.status(200).json({ ok: true });
            }

            // Command: /orders [page]
            if (command === '/orders' || text.startsWith('/orders ') || text.startsWith('/tasks ')) {
                const parts = text.split(' ');
                const page = Math.max(1, parseInt(parts[1], 10) || 1);
                await sendActiveOrders(chatId, supabase, page);
                return res.status(200).json({ ok: true });
            }

            // Command: /stats or /myorders
            if (command === '/stats') {
                const { data: worker } = await supabase
                    .from('telegram_workers')
                    .select('total_comments_completed, total_orders_completed, created_at')
                    .eq('telegram_user_id', fromUser.id)
                    .single();

                if (!worker) {
                    await sendTelegramMessage(chatId, `⚠️ You are not registered yet. Send /start to get started!`);
                    return res.status(200).json({ ok: true });
                }

                // Fetch recent tasks
                const { data: recentTasks } = await supabase
                    .from('worker_order_tasks')
                    .select('comments_done, submitted_at, order_id')
                    .eq('telegram_user_id', fromUser.id)
                    .order('submitted_at', { ascending: false })
                    .limit(5);

                let statsMsg = 
                    `📊 <b>YOUR WORKER STATS</b>\n\n` +
                    `👤 <b>Worker:</b> ${fromUser.first_name} (@${fromUser.username || 'N/A'})\n` +
                    `💬 <b>Total Comments Completed:</b> <b>${worker.total_comments_completed}</b>\n` +
                    `📦 <b>Total Tasks Logged:</b> <b>${worker.total_orders_completed}</b>\n` +
                    `📅 <b>Member Since:</b> ${new Date(worker.created_at).toLocaleDateString()}\n\n`;

                if (recentTasks && recentTasks.length > 0) {
                    statsMsg += `🕒 <b>Recent Contributions:</b>\n`;
                    recentTasks.forEach((t, i) => {
                        statsMsg += `${i + 1}. #${t.order_id.substring(0, 8)}: +${t.comments_done} comment(s) (${new Date(t.submitted_at).toLocaleDateString()})\n`;
                    });
                } else {
                    statsMsg += `<i>No tasks logged yet. Orders will arrive here when placed!</i>`;
                }

                await sendTelegramMessage(chatId, statsMsg);
                return res.status(200).json({ ok: true });
            }

            // Command: /leaderboard
            if (command === '/leaderboard') {
                const { data: topWorkers } = await supabase
                    .from('telegram_workers')
                    .select('first_name, telegram_username, total_comments_completed, total_orders_completed')
                    .order('total_comments_completed', { ascending: false })
                    .limit(10);

                let lbMsg = `🏆 <b>WORKER LEADERBOARD - TOP COMMENTERS</b>\n\n`;
                if (topWorkers && topWorkers.length > 0) {
                    topWorkers.forEach((w, idx) => {
                        const medal = idx === 0 ? '🥇' : idx === 1 ? '🥈' : idx === 2 ? '🥉' : `${idx + 1}.`;
                        const name = w.first_name || (w.telegram_username ? `@${w.telegram_username}` : 'Worker');
                        lbMsg += `${medal} <b>${name}</b>: ${w.total_comments_completed} comments (${w.total_orders_completed} orders)\n`;
                    });
                } else {
                    lbMsg += `<i>No worker records yet!</i>`;
                }

                await sendTelegramMessage(chatId, lbMsg);
                return res.status(200).json({ ok: true });
            }

            // Command: /help
            if (command === '/help') {
                const helpMsg = 
                    `ℹ️ <b>BOT HELP & GUIDE</b>\n\n` +
                    `• Each time a comment order is placed on BoostUp, you'll receive a message.\n` +
                    `• Tap <b>'🔗 Open Post'</b> to navigate straight to the TikTok / IG / FB post.\n` +
                    `• Post the comments adhering to any instructions.\n` +
                    `• Tap <b>'✅ I Commented'</b> to submit the amount of comments you left.\n` +
                    `• Tap <b>'⚡ Mark Completed'</b> to instantly mark an order 100% completed.\n` +
                    `• Tap <b>'💸 Refund'</b> to issue a full or partial refund for an order.\n` +
                    `• Type /orders to see active orders in chunks of 5.\n` +
                    `• Type /search [id/link] or tap '🔍 Search Order' to look up any order.\n` +
                    `• Type /stats anytime to see your total comments and orders!`;

                await sendTelegramMessage(chatId, helpMsg);
                return res.status(200).json({ ok: true });
            }

            // Auto-detect link or Order ID sent as plain message
            const trimmed = text.trim();
            const looksLikeUrl = trimmed.startsWith('http://') || 
                                 trimmed.startsWith('https://') || 
                                 trimmed.includes('tiktok.com') || 
                                 trimmed.includes('instagram.com') || 
                                 trimmed.includes('facebook.com') || 
                                 trimmed.includes('youtu');
            const looksLikeOrderId = trimmed.startsWith('#') || /^[0-9a-f-]{6,36}$/i.test(trimmed);

            if (looksLikeUrl || looksLikeOrderId) {
                await handleSearchOrders(chatId, supabase, trimmed);
                return res.status(200).json({ ok: true });
            }
        }

        return res.status(200).json({ ok: true });
    } catch (err) {
        console.error('[TelegramWebhook] Unexpected error:', err);
        return res.status(200).json({ ok: false, error: err.message });
    }
}

/**
 * Search orders by Order ID or target post link
 */
export async function handleSearchOrders(chatId, supabase, query) {
    const cleanQuery = (query || '').trim();
    if (!cleanQuery) {
        await sendTelegramMessage(chatId, '🔍 Please provide an Order ID or post link to search.');
        return;
    }

    try {
        const { data: results, error: rpcErr } = await supabase.rpc('search_telegram_orders', {
            p_query: cleanQuery,
            p_limit: 5
        });

        if (rpcErr) {
            console.error('[TelegramWebhook] Search error:', rpcErr);
            await sendTelegramMessage(chatId, `⚠️ Error searching orders: ${rpcErr.message}`);
            return;
        }

        const orders = results || [];
        if (orders.length === 0) {
            await sendTelegramMessage(
                chatId,
                `❌ <b>No orders found</b> matching:\n<code>${cleanQuery}</code>\n\n` +
                `💡 <i>Make sure the Order ID (e.g. #0c842f7d) or post link is correct.</i>`
            );
            return;
        }

        await sendTelegramMessage(
            chatId,
            `🔍 <b>Found ${orders.length} order${orders.length > 1 ? 's' : ''} matching your search:</b>`
        );

        for (const ord of orders) {
            const shortId = ord.id.substring(0, 8);
            const platformEmoji = ord.platform === 'tiktok' ? '🎵' : ord.platform === 'instagram' ? '📸' : ord.platform === 'facebook' ? '📘' : '💬';
            const statusEmoji = ord.status === 'completed' ? '✅' : ord.status === 'processing' ? '⚡' : '⏳';
            const validUrl = isValidTelegramUrl(ord.link);
            
            let card = `${platformEmoji} <b>Order #${shortId}</b>\n`;
            card += `📦 <b>Service:</b> ${ord.service_title}\n`;
            card += `${statusEmoji} <b>Status:</b> <code>${ord.status.toUpperCase()}</code>\n`;
            card += `🎯 <b>Progress:</b> <b>${ord.comments_done}</b> / <b>${ord.quantity}</b> comments (<b>${ord.comments_remaining} remaining</b>)\n`;
            card += `📅 <b>Created:</b> ${new Date(ord.created_at).toLocaleString()}\n`;
            
            if (validUrl) {
                card += `🔗 <b>Target Post:</b>\n<a href="${ord.link}">${ord.link}</a>\n`;
            } else {
                card += `🔗 <b>Target Post:</b>\n<code>${ord.link || 'No link'}</code> (⚠️ <i>Invalid/Corrupted Link</i>)\n`;
            }

            if (ord.comments && String(ord.comments).trim().length > 0) {
                card += `\n📝 <b>Required text:</b>\n<blockquote>${ord.comments}</blockquote>\n`;
            }

            const inlineKeyboard = [];

            const firstRow = [];
            if (validUrl) {
                firstRow.push({ text: '🔗 Open Post', url: ord.link });
            }
            if (ord.status !== 'completed' && ord.comments_remaining > 0) {
                firstRow.push({ text: '✅ I Commented', callback_data: `comment_done:${ord.id}` });
            }
            if (firstRow.length > 0) {
                inlineKeyboard.push(firstRow);
            }

            const isClosedStatus = ['completed', 'refunded', 'canceled', 'cancelled'].includes(String(ord.status || '').toLowerCase());
            if (!isClosedStatus && ord.comments_remaining > 0) {
                inlineKeyboard.push([
                    { text: '⚡ Mark Completed', callback_data: `complete_override:${ord.id}` },
                    { text: '💸 Refund', callback_data: `refund_order:${ord.id}` }
                ]);
                inlineKeyboard.push([
                    { text: '📊 Order Status', callback_data: `order_status:${ord.id}` }
                ]);
            } else {
                inlineKeyboard.push([
                    { text: '📊 Order Status', callback_data: `order_status:${ord.id}` }
                ]);
            }

            const sent = await sendTelegramMessage(chatId, card, { inline_keyboard: inlineKeyboard });
            if (sent?.result?.message_id) {
                await trackOrderMessage(ord.id, chatId, sent.result.message_id);
            }
        }
    } catch (err) {
        console.error('[TelegramWebhook] Unexpected search error:', err);
        await sendTelegramMessage(chatId, `⚠️ Search failed: ${err.message}`);
    }
}

/**
 * Send or update paginated active orders list in chunks of 5
 */
export async function sendActiveOrders(chatId, supabase, page = 1, messageIdToEdit = null) {
    try {
        const { data: rpcData, error: rpcErr } = await supabase.rpc('get_active_telegram_orders', {
            p_page: page,
            p_page_size: 5
        });

        if (rpcErr || !rpcData) {
            console.error('[TelegramWebhook] Error fetching active orders:', rpcErr);
            await sendTelegramMessage(chatId, `⚠️ Could not load active orders at this time. Please try again.`);
            return;
        }

        const { orders = [], total_count = 0, total_pages = 1 } = rpcData;

        if (orders.length === 0) {
            const emptyMsg = `🎉 <b>NO ACTIVE ORDERS AWAITING COMMENTS!</b>\n\nAll current comment orders are 100% completed or none are open.\n\n🔔 <i>You will get a direct notification here as soon as a new order arrives!</i>`;
            const keyboard = {
                inline_keyboard: [
                    [{ text: '🔄 Refresh Orders', callback_data: 'orders_page:1' }]
                ]
            };
            if (messageIdToEdit) {
                await editTelegramMessage(chatId, messageIdToEdit, emptyMsg, keyboard);
            } else {
                await sendTelegramMessage(chatId, emptyMsg, keyboard);
            }
            return;
        }

        let msg = `📋 <b>ACTIVE COMMENT ORDERS</b> (Page <b>${page}</b> of <b>${total_pages}</b>)\n`;
        msg += `<i>${total_count} total orders awaiting fulfillment • 5 per page</i>\n\n`;

        const inlineKeyboard = [];

        orders.forEach((ord, idx) => {
            const itemNumber = (page - 1) * 5 + (idx + 1);
            const shortId = ord.id.substring(0, 8);
            const platformEmoji = ord.platform === 'tiktok' ? '🎵' : ord.platform === 'instagram' ? '📸' : ord.platform === 'facebook' ? '📘' : '💬';
            const validUrl = isValidTelegramUrl(ord.link);
            
            msg += `<b>${itemNumber}.</b> ${platformEmoji} <b>Order #${shortId}</b>\n`;
            msg += `📦 <b>Service:</b> ${ord.service_title}\n`;
            msg += `🎯 <b>Progress:</b> ${ord.comments_done}/${ord.quantity} comments (<b>${ord.comments_remaining} remaining</b>)\n`;
            if (validUrl) {
                msg += `🔗 <b>Target Post:</b> <a href="${ord.link}">Open Post Link</a>\n`;
            } else {
                msg += `🔗 <b>Target Post:</b> <code>${ord.link || 'None'}</code> (⚠️ <i>Invalid Link</i>)\n`;
            }
            
            if (ord.comments && String(ord.comments).trim().length > 0) {
                const cleanComments = String(ord.comments).trim();
                const preview = cleanComments.length > 80 ? cleanComments.substring(0, 77) + '...' : cleanComments;
                msg += `📝 <i>Required text:</i> <blockquote>${preview}</blockquote>\n`;
            }
            msg += `\n`;

            // Action rows for this order
            const postRow = [];
            if (validUrl) {
                postRow.push({ text: `🔗 Post #${itemNumber}`, url: ord.link });
            }
            postRow.push({ text: `✅ I Commented`, callback_data: `comment_done:${ord.id}` });
            inlineKeyboard.push(postRow);

            inlineKeyboard.push([
                { text: `⚡ Mark Completed #${shortId}`, callback_data: `complete_override:${ord.id}` },
                { text: `💸 Refund #${shortId}`, callback_data: `refund_order:${ord.id}` }
            ]);
        });

        msg += `<i>Tap '✅ I Commented' next to any order above once you post comments!</i>`;

        // Pagination buttons row
        const paginationRow = [];
        if (page > 1) {
            paginationRow.push({ text: '⬅️ Prev 5', callback_data: `orders_page:${page - 1}` });
        }
        paginationRow.push({ text: `📄 ${page}/${total_pages}`, callback_data: `orders_page:${page}` });
        if (page < total_pages) {
            paginationRow.push({ text: 'Next 5 ➡️', callback_data: `orders_page:${page + 1}` });
        }
        inlineKeyboard.push(paginationRow);

        // Refresh row
        inlineKeyboard.push([
            { text: '🔄 Refresh Orders', callback_data: `orders_page:${page}` }
        ]);

        const replyMarkup = { inline_keyboard: inlineKeyboard };

        if (messageIdToEdit) {
            const editRes = await editTelegramMessage(chatId, messageIdToEdit, msg, replyMarkup);
            if (!editRes || !editRes.ok) {
                await sendTelegramMessage(chatId, msg, replyMarkup);
            }
        } else {
            await sendTelegramMessage(chatId, msg, replyMarkup);
        }
    } catch (err) {
        console.error('[TelegramWebhook] Error in sendActiveOrders:', err);
        await sendTelegramMessage(chatId, `⚠️ Error loading orders: ${err.message}`);
    }
}
