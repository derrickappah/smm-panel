import { verifyAdmin } from '../utils/auth.js';
import { runGhostOrderDetection } from '../utils/detectGhostOrders.js';
import { runSuspiciousActivityDetection } from '../utils/detectSuspiciousActivity.js';

/**
 * Security Deep Scan Endpoint
 * Triggers Ghost Order Detection + Suspicious Activity Analysis
 */
export default async function handler(req, res) {
    if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });

    try {
        const { isAdmin } = await verifyAdmin(req);
        if (!isAdmin) return res.status(403).json({ error: 'Unauthorized' });

        // Run both scans in parallel
        console.log('[SCAN] Starting parallel security scan...');
        const [ghostResult, abuseResult] = await Promise.all([
            runGhostOrderDetection().catch(err => {
                console.error('[SCAN] Ghost detection failed:', err);
                return { ghost_orders: 0, error: err.message };
            }),
            runSuspiciousActivityDetection().catch(err => {
                console.error('[SCAN] Abuse detection failed:', err);
                return { spam: 0, spikes: 0, error: err.message };
            })
        ]);
        console.log('[SCAN] Scan complete.', { ghostResult, abuseResult });

        return res.status(200).json({
            success: true,
            timestamp: new Date().toISOString(),
            ghost_orders: ghostResult.ghost_orders,
            spam_clusters: abuseResult.spam,
            volume_spikes: abuseResult.spikes,
            debug_checked_orders: ghostResult.checked_orders // Returning for debugging
        });

    } catch (error) {
        console.error('Security Scan Error:', error);
        return res.status(500).json({ error: 'Internal server error while executing security scan' });
    }
}
