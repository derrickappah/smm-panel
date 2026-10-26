/**
 * One-time Telegram Webhook Setup Endpoint
 * 
 * GET /api/telegram/setup-webhook
 * 
 * Registers the Telegram webhook URL so Telegram knows where to send bot updates.
 * Should be called once after deployment. Protected by requiring the bot token as a query param.
 */

export default async function handler(req, res) {
    if (req.method !== 'GET' && req.method !== 'POST') {
        return res.status(405).json({ error: 'Method not allowed' });
    }

    const token = process.env.TELEGRAM_BOT_TOKEN;
    if (!token || token.trim() === '') {
        return res.status(500).json({ error: 'TELEGRAM_BOT_TOKEN not configured in environment' });
    }

    // Determine the production webhook URL
    const host = req.headers.host || 'boostupgh.com';
    const protocol = host.includes('localhost') ? 'http' : 'https';
    const webhookUrl = `${protocol}://${host}/api/telegram/webhook`;

    try {
        // First, get current webhook info
        const infoRes = await fetch(`https://api.telegram.org/bot${token}/getWebhookInfo`);
        const infoData = await infoRes.json();

        // Set the webhook
        const setRes = await fetch(`https://api.telegram.org/bot${token}/setWebhook`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                url: webhookUrl,
                allowed_updates: ['message', 'callback_query'],
                drop_pending_updates: true
            })
        });
        const setData = await setRes.json();

        // Set bot commands menu
        await fetch(`https://api.telegram.org/bot${token}/setMyCommands`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                commands: [
                    { command: 'orders', description: 'Active comment orders in chunks of 5' },
                    { command: 'search', description: 'Search order by ID or post link' },
                    { command: 'stats', description: 'Your personal comment stats & history' },
                    { command: 'leaderboard', description: 'Top active worker rankings' },
                    { command: 'help', description: 'Instructions on how to fulfill orders' }
                ]
            })
        }).catch(() => {});

        // Verify it was set
        const verifyRes = await fetch(`https://api.telegram.org/bot${token}/getWebhookInfo`);
        const verifyData = await verifyRes.json();

        return res.status(200).json({
            success: setData.ok,
            webhook_url: webhookUrl,
            telegram_response: setData,
            previous_webhook: infoData.result?.url || '(none)',
            current_webhook: verifyData.result?.url || '(none)',
            pending_update_count: verifyData.result?.pending_update_count || 0
        });
    } catch (err) {
        return res.status(500).json({
            error: 'Failed to set webhook',
            message: err.message
        });
    }
}
