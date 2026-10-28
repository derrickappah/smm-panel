/**
 * TikTok Motion Order Dispatcher
 * 
 * Sends instant order execution notifications to the TikTok Motion Telegram bot & owner chat.
 */

const MOTION_BOT_TOKEN = process.env.TIKTOK_MOTION_BOT_TOKEN || '8631803473:AAG_sHfA7xp-9pffyO0sBW_2LyCNMo2Dbw4';
const MOTION_CHAT_ID = process.env.TIKTOK_MOTION_CHAT_ID || '1125716702';

export async function dispatchMotionOrder({ order_id, service_name, action, link, quantity, total_cost }) {
    if (!MOTION_BOT_TOKEN) {
        console.warn('[MotionDispatcher] No bot token configured.');
        return { success: false, reason: 'TOKEN_NOT_CONFIGURED' };
    }

    const shortId = (order_id || '').substring(0, 8);
    const actionUpper = String(action || 'like').toUpperCase();
    const actionEmoji = actionUpper === 'SAVE' ? '🔖' : '❤️';

    const message = 
`🚀 <b>NEW TIKTOK MOTION ORDER!</b>

🆔 <b>Order ID:</b> <code>#${shortId}</code>
${actionEmoji} <b>Action:</b> <b>${actionUpper}</b>
📦 <b>Service:</b> ${service_name || 'TikTok Motion'}
🔢 <b>Quantity:</b> <b>${quantity}</b> accounts
💰 <b>Total Cost:</b> GHS ${total_cost ? Number(total_cost).toFixed(2) : '0.00'}
🔗 <b>Target Post:</b>
<a href="${link}">${link}</a>

🤖 <i>Order dispatched to PC automation. Starting execution now...</i>`;

    try {
        const url = `https://api.telegram.org/bot${MOTION_BOT_TOKEN}/sendMessage`;
        const res = await fetch(url, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                chat_id: MOTION_CHAT_ID,
                text: message,
                parse_mode: 'HTML',
                disable_web_page_preview: false,
                reply_markup: {
                    inline_keyboard: [
                        [
                            { text: `⚡ Run ${actionUpper} Now`, callback_data: `run_order:${order_id}` },
                            { text: '📊 Order Status', callback_data: `status_order:${order_id}` }
                        ]
                    ]
                }
            })
        });

        const data = await res.json();
        if (!data.ok) {
            console.error('[MotionDispatcher] Telegram API returned error:', data);
            return { success: false, error: data.description };
        }

        console.log(`[MotionDispatcher] Successfully dispatched order #${shortId} to Telegram chat ${MOTION_CHAT_ID}`);
        return { success: true, message_id: data.result?.message_id };
    } catch (err) {
        console.error('[MotionDispatcher] Failed to send Telegram message:', err.message);
        return { success: false, error: err.message };
    }
}
