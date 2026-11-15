/**
 * High-Speed Admin Orders List Server Action Endpoint
 * 
 * Path: /api/admin/orders-list
 * Description: High-speed server action for fetching admin order lists, status filtering, search, and status counters.
 */

import { verifyAdmin, getServiceRoleClient } from '../utils/auth.js';

export default async function handler(req, res) {
  // CORS Headers
  const origin = req.headers.origin;
  const allowedOrigins = [
    'https://boostupgh.com',
    'https://www.boostupgh.com',
    'http://localhost:3000'
  ];

  if (allowedOrigins.includes(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
  } else {
    res.setHeader('Access-Control-Allow-Origin', 'https://boostupgh.com');
  }
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  res.setHeader('Access-Control-Allow-Credentials', 'true');

  if (req.method === 'OPTIONS') return res.status(200).end();
  if (req.method !== 'GET' && req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const startTime = performance.now();

  try {
    // 1. Verify Admin Caller
    let authResult;
    try {
      authResult = await verifyAdmin(req);
    } catch (authError) {
      return res.status(401).json({
        error: 'Unauthorized',
        message: authError.message
      });
    }

    const body = req.method === 'POST' ? req.body : req.query;
    const {
      page = 0,
      limit = 50,
      statusFilter = 'all',
      dateFilter = '',
      searchTerm = '',
      searchType = 'all',
      apiOnly = false,
      orderTypeFilter = 'all'
    } = body;

    const pageNum = Math.max(0, parseInt(page, 10) || 0);
    const limitNum = Math.min(Math.max(1, parseInt(limit, 10) || 50), 200);
    const from = pageNum * limitNum;
    const to = from + limitNum - 1;

    let supabase;
    try {
      supabase = getServiceRoleClient();
    } catch (e) {
      supabase = authResult.supabase;
    }

    // Helper to build and execute paginated query with status, date, and search filters
    const executeOrdersQuery = async (includeAutoComplete = true) => {
      const hasSearch = Boolean(searchTerm && searchTerm.trim());
      const hasStatus = Boolean(statusFilter && statusFilter !== 'all');
      const hasDate = Boolean(dateFilter);
      const hasOrderType = Boolean(orderTypeFilter && orderTypeFilter !== 'all');

      // Use planned count when scanning the full orders table or apiOnly index without narrow filters
      // to avoid full-table exact count timeouts on 400k+ rows while preserving pagination totals.
      const countStrategy = hasSearch
        ? 'estimated'
        : (hasStatus || hasDate || hasOrderType)
          ? 'exact'
          : 'planned';

      let q = supabase
        .from('orders')
        .select(`
          id, api_order_id, user_id, service_id, promotion_package_id, link, quantity, total_cost, status,
          start_count, remains, runs, interval, api_order_params,
          smmgen_order_id, smmcost_order_id, jbsmmpanel_order_id, worldofsmm_order_id, g1618_order_id, oldsmm_order_id, apiowner_order_id, tiksta_order_id, smmraja_order_id, smmtake_order_id, quickmedia_order_id,
          component_provider_order_ids, combo_id, combo_name, combo_item_name, service_name, is_combo,
          dynamic_provider, dynamic_order_id, comments, last_provider_error, provider_error_details,
          created_at, completed_at, refund_status, last_status_check,${includeAutoComplete ? ' auto_complete_at,' : ''}
          services (
            id, api_service_id, name, platform, service_type, send_to_telegram, smmgen_service_id, smmcost_service_id, jbsmmpanel_service_id, 
            worldofsmm_service_id, g1618_service_id, oldsmm_service_id, apiowner_service_id, tiksta_service_id, smmraja_service_id, smmtake_service_id, quickmedia_service_id, is_combo
          ),
          promotion_packages (
            id, api_service_id, name, platform, service_type, smmgen_service_id, oldsmm_service_id, apiowner_service_id, tiksta_service_id, smmraja_service_id, smmtake_service_id, quickmedia_service_id, is_combo
          ),
          profiles (
            name, email, phone_number, role
          )
        `, { count: countStrategy });

      // Filter to API v2 orders only when requested
      if (apiOnly) {
        q = q.not('api_order_params', 'is', null);
      }

      if (hasOrderType) {
        q = q.contains('api_order_params', { order_type: orderTypeFilter });
      }

      // Apply status filter
      if (hasStatus) {
        if (statusFilter === 'refunded') {
          q = q.or('status.eq.refunded,refund_status.eq.succeeded');
        } else if (statusFilter === 'canceled') {
          q = q.or('status.eq.canceled,status.eq.cancelled');
        } else if (statusFilter === 'failed_to_smmgen') {
          q = q.is('smmgen_order_id', null)
            .is('smmcost_order_id', null)
            .is('jbsmmpanel_order_id', null)
            .is('worldofsmm_order_id', null)
            .is('g1618_order_id', null)
            .is('oldsmm_order_id', null)
            .is('apiowner_order_id', null)
            .neq('status', 'completed')
            .neq('status', 'cancelled')
            .neq('status', 'canceled')
            .neq('status', 'refunded');
        } else {
          q = q.eq('status', statusFilter);
        }
      }

      // Apply date filter
      if (hasDate) {
        const filterDate = new Date(dateFilter + 'T00:00:00.000Z');
        const filterDateEnd = new Date(dateFilter + 'T23:59:59.999Z');
        q = q.gte('created_at', filterDate.toISOString()).lte('created_at', filterDateEnd.toISOString());
      }

      // Apply search filter
      if (hasSearch) {
        const trimmedSearch = searchTerm.trim();
        const searchPattern = `%${trimmedSearch}%`;
        const isUuid = /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/.test(trimmedSearch);
        const isNumeric = /^\d+$/.test(trimmedSearch);

        const conds = [
          `smmgen_order_id.ilike.${searchPattern}`,
          `smmcost_order_id.ilike.${searchPattern}`,
          `worldofsmm_order_id.ilike.${searchPattern}`,
          `g1618_order_id.ilike.${searchPattern}`,
          `oldsmm_order_id.ilike.${searchPattern}`,
          `apiowner_order_id.ilike.${searchPattern}`,
          `tiksta_order_id.ilike.${searchPattern}`,
          `smmraja_order_id.ilike.${searchPattern}`,
          `smmtake_order_id.ilike.${searchPattern}`,
          `quickmedia_order_id.ilike.${searchPattern}`,
          `dynamic_order_id.ilike.${searchPattern}`,
          `service_name.ilike.${searchPattern}`
        ];

        if (searchType === 'link' || searchType === 'all') {
          conds.push(`link.ilike.${searchPattern}`);
        }

        if (isUuid) {
          conds.push(`id.eq.${trimmedSearch}`);
          conds.push(`user_id.eq.${trimmedSearch}`);
        }

        if (isNumeric) {
          conds.push(`jbsmmpanel_order_id.eq.${trimmedSearch}`);
          conds.push(`api_order_id.eq.${trimmedSearch}`);
        }

        const { data: matchingProfiles } = await supabase
          .from('profiles')
          .select('id')
          .or(`email.ilike.${searchPattern},name.ilike.${searchPattern}`)
          .limit(30);

        if (matchingProfiles && matchingProfiles.length > 0) {
          const userIds = matchingProfiles.map(p => p.id).join(',');
          conds.push(`user_id.in.(${userIds})`);
        }

        q = q.or(conds.join(','));
      }

      // IMPORTANT: Attach .range(from, to) BEFORE returning from an async function!
      // PostgrestBuilder is a Thenable (.then), so returning it from an async function
      // awaits and executes the query immediately.
      return await q.order('created_at', { ascending: false }).range(from, to);
    };

    // Execute paginated order query (fallback cleanly if auto_complete_at is not yet migrated)
    let { data: orders, error: ordersError, count: totalCount } = await executeOrdersQuery(true);
    if (ordersError && (ordersError.code === '42703' || ordersError.code === 'PGRST204' || String(ordersError.message || '').includes('auto_complete_at'))) {
      const retry = await executeOrdersQuery(false);
      orders = retry.data;
      ordersError = retry.error;
      totalCount = retry.count;
    }

    if (ordersError) {
      console.error('Server Action Orders List DB Error:', ordersError);
      return res.status(500).json({ error: 'Database order query failed', details: ordersError.message });
    }

    const statusCounts = { all: totalCount || 0 };
    const searchTimeMs = Math.round(performance.now() - startTime);

    return res.status(200).json({
      success: true,
      orders: orders || [],
      total: totalCount || (orders?.length || 0),
      page: pageNum,
      pageSize: limitNum,
      statusCounts,
      searchTimeMs
    });

  } catch (err) {
    console.error('Server Action Orders List Internal Error:', err);
    return res.status(500).json({
      error: 'Internal server error during order listing',
      message: err.message
    });
  }
}
