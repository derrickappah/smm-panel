/**
 * Standalone Telegram Bot Poller
 * 
 * For local development or non-webhook server environments (e.g. running alongside backend/server.js).
 * Long-polls Telegram getUpdates and processes messages using the webhook logic.
 */

import handler from '../api/telegram/webhook.js';

const TELEGRAM_BOT_TOKEN = process.env.TELEGRAM_BOT_TOKEN;

let lastUpdateId = 0;
let isPolling = false;

export async function startTelegramPolling() {
    const token = process.env.TELEGRAM_BOT_TOKEN;
    if (!token || token.trim() === '' || token === 'YOUR_TELEGRAM_BOT_TOKEN_HERE') {
        console.log('[TelegramPoller] Bot token not configured. Telegram bot polling inactive.');
        return;
    }

    if (isPolling) return;
    isPolling = true;

    console.log('[TelegramPoller] Telegram Bot polling started successfully.');

    // Remove any existing webhook so polling works
    try {
        await fetch(`https://api.telegram.org/bot${token}/deleteWebhook`);
    } catch (e) {}

    while (isPolling) {
        try {
            const url = `https://api.telegram.org/bot${token}/getUpdates?offset=${lastUpdateId + 1}&timeout=30`;
            const res = await fetch(url);
            const data = await res.json();

            if (data.ok && Array.isArray(data.result)) {
                for (const update of data.result) {
                    lastUpdateId = update.update_id;
                    const mockReq = { method: 'POST', body: update };
                    const mockRes = {
                        status: () => ({ json: () => {}, end: () => {} }),
                        end: () => {}
                    };
                    await handler(mockReq, mockRes).catch(err => {
                        console.error('[TelegramPoller] Error handling update:', err);
                    });
                }
            }
        } catch (err) {
            // Wait 5 seconds on error before retrying
            await new Promise(r => setTimeout(r, 5000));
        }
    }
}
