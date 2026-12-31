/**
 * Telegram Dispatch Service for Manual Comment Orders
 * 
 * Sends 1-on-1 direct messages to all active workers registered in telegram_workers.
 * Can be called with either native fetch or axios.
 */

import { getServiceRoleClient } from './auth.js';
import { redis } from './redisClient.js';

const TELEGRAM_BOT_TOKEN = process.env.TELEGRAM_BOT_TOKEN;
const ORDER_MESSAGES_KEY = 'tg_order_msgs:';
const ORDER_MESSAGES_TTL_SECONDS = 60 * 60 * 24 * 30; // 30 days

/**
 * Validate that a URL is safe and acceptable for Telegram inline keyboard buttons and HTML tags
 */
export function isValidTelegramUrl(url) {
    if (!url || typeof url !== 'string') return false;
    try {
        const fullUrl = url.startsWith('http://') || url.startsWith('https://') ? url : `https://${url}`;
        const parsed = new URL(fullUrl);
        const host = parsed.hostname.toLowerCase();
        if (!host || !host.includes('.') || host.includes('(') || host.includes(')') || host.includes('null')) {
            return false;
        }
        return parsed.protocol === 'http:' || parsed.protocol === 'https:';
    } catch {
        return false;
    }
}

/**
 * Send a message with inline keyboard via Telegram Bot API
 */
export async function sendTelegramMessage(chatId, text, replyMarkup = null) {
    const token = process.env.TELEGRAM_BOT_TOKEN;
    if (!token || token.trim() === '' || token === 'YOUR_TELEGRAM_BOT_TOKEN_HERE') {
        console.warn('[TelegramBot] Skipping message send: TELEGRAM_BOT_TOKEN not configured');
        return { success: false, reason: 'TOKEN_NOT_CONFIGURED' };
    }

    try {
        const url = `https://api.telegram.org/bot${token}/sendMessage`;
        const body = {
            chat_id: chatId,
            text,
            parse_mode: 'HTML',
            disable_web_page_preview: false
        };

        if (replyMarkup) {
            body.reply_markup = replyMarkup;
        }

        const response = await fetch(url, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(body)
        });

        const data = await response.json();
        return data;
    } catch (err) {
        console.error(`[TelegramBot] Failed to send message to ${chatId}:`, err.message);
        return { success: false, error: err.message };
    }
}

/**
 * Edit an existing message in-place via Telegram Bot API
 */
export async function editTelegramMessage(chatId, messageId, text, replyMarkup = null) {
    const token = process.env.TELEGRAM_BOT_TOKEN;
    if (!token || token.trim() === '' || token === 'YOUR_TELEGRAM_BOT_TOKEN_HERE') {
        return { success: false, reason: 'TOKEN_NOT_CONFIGURED' };
    }

    try {
        const url = `https://api.telegram.org/bot${token}/editMessageText`;
        const body = {
            chat_id: chatId,
            message_id: messageId,
            text,
            parse_mode: 'HTML',
            disable_web_page_preview: true
        };

        if (replyMarkup) {
            body.reply_markup = replyMarkup;
        }

        const response = await fetch(url, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(body)
        });

        const data = await response.json();
        return data;
    } catch (err) {
        console.error(`[TelegramBot] Failed to edit message ${messageId} in ${chatId}:`, err.message);
        return { success: false, error: err.message };
    }
}

/**
 * Acknowledge a callback query with optional popup alert
 */
export async function answerTelegramCallbackQuery(callbackQueryId, text = null, showAlert = false) {
    const token = process.env.TELEGRAM_BOT_TOKEN;
    if (!token || token.trim() === '' || token === 'YOUR_TELEGRAM_BOT_TOKEN_HERE') {
        return { success: false, reason: 'TOKEN_NOT_CONFIGURED' };
    }

    try {
        const url = `https://api.telegram.org/bot${token}/answerCallbackQuery`;
        const body = { callback_query_id: callbackQueryId };
        if (text) {
            body.text = String(text).slice(0, 200);
            body.show_alert = Boolean(showAlert);
        }
        const response = await fetch(url, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(body)
        });
        return await response.json();
    } catch (err) {
        console.error('[TelegramBot] Failed to answer callback query:', err.message);
        return { success: false, error: err.message };
    }
}

/**
 * Edit only the inline keyboard of an existing message via editMessageReplyMarkup
 */
export async function editTelegramReplyMarkup(chatId, messageId, replyMarkup) {
    const token = process.env.TELEGRAM_BOT_TOKEN;
    if (!token || token.trim() === '' || token === 'YOUR_TELEGRAM_BOT_TOKEN_HERE') {
        return { success: false, reason: 'TOKEN_NOT_CONFIGURED' };
    }

    try {
        const url = `https://api.telegram.org/bot${token}/editMessageReplyMarkup`;
        const response = await fetch(url, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                chat_id: chatId,
                message_id: messageId,
                reply_markup: replyMarkup
            })
        });
        return await response.json();
    } catch (err) {
        console.error(`[TelegramBot] Failed to edit reply markup for ${messageId} in ${chatId}:`, err.message);
        return { success: false, error: err.message };
    }
}

/**
 * Build the final inline keyboard after an order is completed or refunded in Telegram.
 * Keeps "Open Post" (when valid) and "Order Status", and replaces the action buttons
 * with a single green disabled status button.
 */
export function buildFinalOrderKeyboard(orderId, link, state) {
    const label = state === 'refunded' ? '✅ Refunded' : '✅ Completed';
    const inline_keyboard = [];

    const navRow = [];
    if (isValidTelegramUrl(link)) {
        navRow.push({ text: '🔗 Open Post', url: link });
    }
    navRow.push({ text: '📊 Order Status', callback_data: `order_status:${orderId}` });
    inline_keyboard.push(navRow);

    inline_keyboard.push([
        {
            text: label,
            callback_data: `order_final:${orderId}`,
            style: 'success',
            disabled: true
        }
    ]);

    return { inline_keyboard };
}

/**
 * Record a sent order message so it can be updated across all chats when finalized.
 */
export async function trackOrderMessage(orderId, chatId, messageId) {
    if (!redis || !orderId || !chatId || !messageId) return;
    try {
        const key = `${ORDER_MESSAGES_KEY}${orderId}`;
        const existingRaw = await redis.get(key);
        let list = [];
        if (existingRaw) {
            list = typeof existingRaw === 'string' ? JSON.parse(existingRaw) : existingRaw;
            if (!Array.isArray(list)) list = [];
        }
        const exists = list.some(m => String(m.chat_id) === String(chatId) && Number(m.message_id) === Number(messageId));
        if (!exists) {
            list.push({ chat_id: chatId, message_id: messageId });
            await redis.set(key, JSON.stringify(list), { ex: ORDER_MESSAGES_TTL_SECONDS });
        }
    } catch (err) {
        console.warn(`[TelegramBot] Failed to track order message for ${orderId}:`, err.message);
    }
}

/**
 * Update the inline keyboard for every tracked message of an order across chats.
 */
export async function updateOrderMessagesToFinal(orderId, link, state, currentChatId = null, currentMessageId = null) {
    const replyMarkup = buildFinalOrderKeyboard(orderId, link, state);
    const targets = [];
    const seen = new Set();

    const pushTarget = (chatId, messageId) => {
        if (!chatId || !messageId) return;
        const k = `${chatId}:${messageId}`;
        if (seen.has(k)) return;
        seen.add(k);
        targets.push({ chat_id: chatId, message_id: messageId });
    };

    pushTarget(currentChatId, currentMessageId);

    if (redis) {
        try {
            const raw = await redis.get(`${ORDER_MESSAGES_KEY}${orderId}`);
            if (raw) {
                const list = typeof raw === 'string' ? JSON.parse(raw) : raw;
                if (Array.isArray(list)) {
                    for (const item of list) {
                        pushTarget(item.chat_id, item.message_id);
                    }
                }
            }
        } catch (err) {
            console.warn(`[TelegramBot] Failed reading tracked messages for ${orderId}:`, err.message);
        }
    }

    await Promise.allSettled(
        targets.map(t => editTelegramReplyMarkup(t.chat_id, t.message_id, replyMarkup))
    );
}

/**
 * Broadcast new comment order to all registered active workers
 */
export async function broadcastCommentOrder(orderData) {
    try {
        const supabase = getServiceRoleClient();
        const { data: workers, error } = await supabase
            .from('telegram_workers')
            .select('telegram_user_id, telegram_username, first_name')
            .eq('is_active', true);

        if (error) {
            console.error('[TelegramBot] Error fetching active workers:', error);
            return { success: false, error: error.message };
        }

        if (!workers || workers.length === 0) {
            console.log('[TelegramBot] No registered active workers to notify.');
            return { success: true, count: 0, message: 'No active workers registered' };
        }

        const {
            order_id,
            service_name,
            platform,
            link,
            quantity,
            comments
        } = orderData;

        const shortId = order_id.substring(0, 8);
        const platformEmoji = platform === 'tiktok' ? '🎵' : platform === 'instagram' ? '📸' : platform === 'facebook' ? '📘' : '💬';
        const validUrl = isValidTelegramUrl(link);

        let message = `🚀 <b>NEW COMMENT TASK AVAILABLE!</b>\n\n`;
        message += `🆔 <b>Order ID:</b> <code>#${shortId}</code>\n`;
        message += `${platformEmoji} <b>Service:</b> ${service_name || 'Comment Service'}\n`;
        message += `🔢 <b>Total Needed:</b> <b>${quantity}</b> comment(s)\n`;
        
        if (validUrl) {
            message += `🔗 <b>Target Post:</b>\n<a href="${link}">${link}</a>\n`;
        } else {
            message += `🔗 <b>Target Post:</b>\n<code>${link || 'None'}</code> (⚠️ <i>Invalid/Corrupted Link</i>)\n`;
        }

        if (comments && String(comments).trim().length > 0) {
            message += `\n📝 <b>Required Comments:</b>\n<blockquote>${comments}</blockquote>\n`;
        }

        message += `\n<i>Tap 'I Commented' after leaving your comments to record your work!</i>`;

        const firstRow = [];
        if (validUrl) {
            firstRow.push({ text: '🔗 Open Post', url: link });
        }
        firstRow.push({ text: '✅ I Commented', callback_data: `comment_done:${order_id}` });

        const keyboard = {
            inline_keyboard: [
                firstRow,
                [
                    { text: '⚡ Mark Completed', callback_data: `complete_override:${order_id}` },
                    { text: '📊 Order Status', callback_data: `order_status:${order_id}` }
                ],
                [
                    { text: '💸 Refund Order', callback_data: `refund_order:${order_id}` }
                ]
            ]
        };

        let sentCount = 0;
        for (const worker of workers) {
            try {
                const sent = await sendTelegramMessage(worker.telegram_user_id, message, keyboard);
                const msgId = sent?.result?.message_id;
                if (msgId) {
                    await trackOrderMessage(order_id, worker.telegram_user_id, msgId);
                }
                sentCount++;
            } catch (sendErr) {
                console.error(`[TelegramBot] Failed sending to worker ${worker.telegram_user_id}:`, sendErr.message);
            }
        }

        console.log(`[TelegramBot] Broadcasted order #${shortId} to ${sentCount}/${workers.length} workers.`);
        return { success: true, notified_workers: sentCount };
    } catch (broadcastErr) {
        console.error('[TelegramBot] Broadcast error:', broadcastErr);
        return { success: false, error: broadcastErr.message };
    }
}
