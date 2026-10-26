/**
 * Telegram Webhook / Updates Handler
 * 
 * Routes incoming worker updates (commands, callbacks, comment quantity text replies)
 */

import { getServiceRoleClient } from '../utils/auth.js';
import { sendTelegramMessage } from '../utils/telegramBot.js';
import { redis } from '../utils/redisClient.js';

// Cache key prefix for pending reply states
const PENDING_INPUT_KEY = 'tg_worker_pending:';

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

            // Acknowledge callback query immediately to stop the Telegram loading wheel
            const token = process.env.TELEGRAM_BOT_TOKEN;
            if (token) {
                fetch(`https://api.telegram.org/bot${token}/answerCallbackQuery`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ callback_query_id: cq.id })
                }).catch(() => {});
            }

            if (data.startsWith('comment_done:')) {
                const orderId = data.split(':')[1];

                // Fetch current order status
                const { data: order } = await supabase
                    .from('orders')
                    .select('id, quantity, status, service_name, link')
                    .eq('id', orderId)
                    .single();

                if (!order) {
                    await sendTelegramMessage(chatId, `❌ Order not found or expired.`);
                    return res.status(200).json({ ok: true });
                }

                if (order.status === 'completed') {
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

            if (data.startsWith('order_status:')) {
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
                    `You are now registered to receive manual comment orders in real time. 🚀\n\n` +
                    `<b>How it works:</b>\n` +
                    `1. When a customer orders comments, you'll receive a message here with the target link.\n` +
                    `2. Open the link and leave your comments.\n` +
                    `3. Press <b>'✅ I Commented'</b> and enter how many comments you posted.\n` +
                    `4. Your completed orders and stats are tracked automatically!\n\n` +
                    `<b>Commands:</b>\n` +
                    `• /stats - View your personal performance & completed comments\n` +
                    `• /leaderboard - View top active workers\n` +
                    `• /help - Instructions and support`;

                await sendTelegramMessage(chatId, welcomeMsg);
                return res.status(200).json({ ok: true });
            }

            // Command: /stats or /myorders
            if (text === '/stats' || text === '/myorders') {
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
            if (text === '/leaderboard') {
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
            if (text === '/help') {
                const helpMsg = 
                    `ℹ️ <b>BOT HELP & GUIDE</b>\n\n` +
                    `• Each time a comment order is placed on BoostUp, you'll receive a message.\n` +
                    `• Tap <b>'🔗 Open Post'</b> to navigate straight to the TikTok / IG / FB post.\n` +
                    `• Post the comments adhering to any instructions.\n` +
                    `• Tap <b>'✅ I Commented'</b> to submit the amount of comments you left.\n` +
                    `• Type /stats anytime to see your total comments and orders!`;

                await sendTelegramMessage(chatId, helpMsg);
                return res.status(200).json({ ok: true });
            }
        }

        return res.status(200).json({ ok: true });
    } catch (err) {
        console.error('[TelegramWebhook] Unexpected error:', err);
        return res.status(200).json({ ok: false, error: err.message });
    }
}
