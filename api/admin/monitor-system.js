import crypto from 'crypto';
import { verifyAdmin, getServiceRoleClient } from '../utils/auth.js';
import { getCached, setCached } from '../utils/redisClient.js';

const MONITOR_CACHE_KEY = 'admin:monitor:system';
const MONITOR_CACHE_TTL = 60; // 60 seconds

export default async function handler(req, res) {
    if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' });

    // SECURITY: Multi-layer protection
    let authorized = false;

    // 1. Check for Secret Header Key using constant-time comparison
    const devMonitorKey = process.env.DEV_MONITOR_KEY;
    const clientKey = req.headers['x-dev-monitor-key'];

    if (devMonitorKey && clientKey && typeof clientKey === 'string') {
        const keyBuffer = Buffer.from(devMonitorKey, 'utf8');
        const clientBuffer = Buffer.from(clientKey, 'utf8');
        if (keyBuffer.length === clientBuffer.length && crypto.timingSafeEqual(keyBuffer, clientBuffer)) {
            authorized = true;
        }
    }

    if (!authorized) {
        // 2. Fallback to Admin Authentication
        try {
            const { isAdmin } = await verifyAdmin(req);
            if (isAdmin) authorized = true;
        } catch (e) {
            // Ignore auth error if unauthorized
        }
    }

    if (!authorized) {
        return res.status(403).json({ error: 'Unauthorized. Requires admin access or valid monitor key.' });
    }

    try {
        const cached = await getCached(MONITOR_CACHE_KEY);
        if (cached) {
            return res.status(200).json(cached);
        }

        const supabase = getServiceRoleClient();

        // Concurrently run all monitoring queries in parallel
        const [
            summaryRes,
            stuckRes,
            criticalRes,
            providerFailuresRes,
            balanceAnomaliesRes,
            ghostCountRes,
            suspiciousCountRes
        ] = await Promise.all([
            supabase.from('dev_monitoring_summary').select('*').maybeSingle(),
            supabase.from('stuck_orders_monitor').select('*').limit(10),
            supabase.from('system_events').select('id, event_type, severity, description, metadata, created_at').order('created_at', { ascending: false }).limit(10),
            supabase.from('system_events').select('*', { count: 'exact', head: true }).eq('event_type', 'provider_submission_failure').gte('created_at', new Date(Date.now() - 30 * 60000).toISOString()),
            supabase.from('ledger_balance_verification').select('user_id, current_balance, calculated_balance, discrepancy').neq('discrepancy', 0).order('discrepancy', { ascending: false }).limit(50),
            supabase.from('security_ghost_orders').select('*', { count: 'exact', head: true }).eq('is_resolved', false),
            supabase.from('security_suspicious_activity').select('*', { count: 'exact', head: true }).eq('is_resolved', false)
        ]);

        if (summaryRes.error) throw summaryRes.error;
        const summaryData = summaryRes.data || {};
        const stuckDetails = stuckRes.data || [];
        const criticalEvents = criticalRes.data || [];
        const providerFailures30m = providerFailuresRes.count || 0;
        const balanceAnomalies = balanceAnomaliesRes.data || [];
        const ghostCount = ghostCountRes.count || 0;
        const suspiciousCount = suspiciousCountRes.count || 0;

        const responsePayload = {
            success: true,
            timestamp: new Date().toISOString(),
            metrics: {
                ...summaryData,
                provider_status: {
                    last_success: summaryData.last_provider_success,
                    failures_30m: providerFailures30m || 0,
                    status: (providerFailures30m > 5) ? 'WARNING' : 'HEALTHY'
                },
                advanced_security: {
                    ghost_orders: ghostCount || 0,
                    suspicious_activity: suspiciousCount || 0
                }
            },
            details: {
                stuck_orders: stuckDetails || [],
                recent_critical_events: criticalEvents || [],
                balance_anomalies: balanceAnomalies || []
            }
        };

        await setCached(MONITOR_CACHE_KEY, responsePayload, MONITOR_CACHE_TTL);
        return res.status(200).json(responsePayload);

    } catch (error) {
        console.error('Monitoring API Error:', error);
        return res.status(500).json({ error: 'Internal server error while fetching monitoring metrics' });
    }
}
