import { verifyAdmin, getServiceRoleClient } from '../utils/auth.js';
import { getCached, setCached } from '../utils/redisClient.js';
import { setCorsHeaders } from '../utils/corsHeaders.js';

export default async function handler(req, res) {
    // Enable CORS
    setCorsHeaders(req, res);

    if (req.method === 'OPTIONS') return res.status(200).end();
    if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });

    try {
        // 1. Verify Admin access
        const { supabase: userSupabase, isAdmin } = await verifyAdmin(req);
        if (!isAdmin) return res.status(403).json({ error: 'Unauthorized' });

        let supabase;
        try {
            supabase = getServiceRoleClient();
        } catch {
            supabase = userSupabase;
        }

        const { action } = req.body || {};

        if (action === 'stats') {
            const cacheKey = 'smm:admin:user-segmentation:stats';
            const cachedStats = await getCached(cacheKey);
            if (cachedStats) {
                return res.status(200).json({ success: true, stats: cachedStats });
            }

            // Get user segmentation dashboard counts
            const { data, error } = await supabase.rpc('get_admin_user_segmentation_stats');
            if (error) throw error;

            await setCached(cacheKey, data, 120);
            return res.status(200).json({ success: true, stats: data });

        } else if (action === 'list') {
            // Get paginated, sorted, filtered users in a specific segment
            const { 
                segment = 'all', 
                search = '', 
                limit = 50, 
                offset = 0, 
                sortField = 'created_at', 
                sortOrder = 'desc' 
            } = req.body || {};

            const { data, error } = await supabase.rpc('get_users_by_segment', {
                p_segment: segment,
                p_search: search,
                p_limit: parseInt(limit, 10),
                p_offset: parseInt(offset, 10),
                p_sort_field: sortField,
                p_sort_order: sortOrder
            });

            if (error) throw error;

            // Extract total count from the first item if available
            const total = data && data.length > 0 ? parseInt(data[0].total_count, 10) : 0;

            return res.status(200).json({ 
                success: true, 
                users: data || [],
                total
            });

        } else {
            return res.status(400).json({ error: 'Invalid action parameter' });
        }

    } catch (error) {
        console.error('[SEGMENTATION API ERROR]:', error);
        return res.status(error.status || 500).json({
            error: error.message || 'Internal server error'
        });
    }
}
