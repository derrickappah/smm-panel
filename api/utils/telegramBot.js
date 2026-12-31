/**
 * Telegram Dispatch Service for Manual Comment Orders
 * 
 * Sends 1-on-1 direct messages to all active workers registered in telegram_workers.
 * Can be called with either native fetch or axios.
 */

import { getServiceRoleClient } from './auth.js';

const TELEGRAM_BOT_TOKEN = process.env.TELEGRAM_BOT_TOKEN;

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
                await sendTelegramMessage(worker.telegram_user_id, message, keyboard);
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
