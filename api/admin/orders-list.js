/**
 * High-Speed Admin Orders List Server Action Endpoint
 * 
 * Path: /api/admin/orders-list
 * Description: High-speed server action for fetching admin order lists, status filtering, search, and status counters.
 */

import { verifyAdmin, getServiceRoleClient } from '../utils/auth.js';
import {
  applyOrderFilters,
  buildOrderSelectFields,
  queryMandatoryVideoOrders,
  setOrdersAdminProcessed,
} from '../utils/mandatoryVideoOrders.js';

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
      action = '',
      orderIds = [],
      processed = true,
      page = 0,
      limit = 50,
      statusFilter = 'all',
      dateFilter = '',
      searchTerm = '',
      searchType = 'all',
      apiOnly = false,
      orderTypeFilter = 'all',
      mandatoryVideoOnly = false,
      videoWatchFilter = 'all',
      videoTargetFilter = 'all',
      adminProcessedFilter = 'all',
      userId = '',
      includeUserSummary = false
    } = body;

    const trimmedUserId = typeof userId === 'string' ? userId.trim() : '';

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

    if (action === 'set_admin_processed' && req.method === 'POST') {
      const updateResult = await setOrdersAdminProcessed({
        supabase,
        orderIds,
        processed,
        adminUser: authResult.user,
      });

      if (updateResult.migrationRequired) {
        return res.status(409).json({
          success: false,
          migrationRequired: true,
          error: 'Database migration required: please run supabase/migrations/20261117_admin_processed_orders.sql in Supabase SQL Editor.',
          details: updateResult.errorMessage,
        });
      }

      return res.status(200).json({
        success: true,
        updatedOrders: updateResult.updatedOrders,
        updatedCount: updateResult.updatedCount,
      });
    }

    if (mandatoryVideoOnly === true || mandatoryVideoOnly === 'true') {
      const videoResult = await queryMandatoryVideoOrders({
        supabase,
        pageNum,
        limitNum,
        statusFilter,
        dateFilter,
        searchTerm,
        searchType,
        videoWatchFilter,
        videoTargetFilter,
        adminProcessedFilter,
      });

      const searchTimeMs = Math.round(performance.now() - startTime);
      return res.status(200).json({
        success: true,
        orders: videoResult.orders,
        total: videoResult.total,
        page: pageNum,
        pageSize: limitNum,
        catalog: videoResult.catalog,
        summary: videoResult.summary,
        searchTimeMs,
      });
    }

    // Helper to build and execute paginated query with status, date, and search filters
    const executeOrdersQuery = async ({ includeAutoComplete = true, includeQuantityMax = true } = {}) => {
      const hasSearch = Boolean(searchTerm && searchTerm.trim());
      const hasStatus = Boolean(statusFilter && statusFilter !== 'all');
      const hasDate = Boolean(dateFilter);
      const hasOrderType = Boolean(orderTypeFilter && orderTypeFilter !== 'all');
      const hasUserId = Boolean(trimmedUserId);

      // Use planned count for broad table/status/date/orderType filters to avoid
      // full-table exact count timeouts (57014) on 400k+ rows.
      // When filtering by a single userId, exact count is fast via the user_id index.
      const countStrategy = hasUserId
        ? 'exact'
        : hasSearch
          ? 'estimated'
          : 'planned';

      let q = supabase
        .from('orders')
        .select(
          buildOrderSelectFields({
            includeAutoComplete,
            includeVideoCatalogMeta: false,
            includeQuantityMax,
          }),
          { count: countStrategy }
        );

      if (hasUserId) {
        q = q.eq('user_id', trimmedUserId);
      }

      // Filter to API v2 orders only when requested
      if (apiOnly) {
        q = q.not('api_order_params', 'is', null);
      }

      if (hasOrderType) {
        q = q.contains('api_order_params', { order_type: orderTypeFilter });
      }

      const { query: filtered } = await applyOrderFilters(q, {
        supabase,
        statusFilter,
        dateFilter,
        searchTerm,
        searchType,
      });

      // IMPORTANT: Attach .range(from, to) BEFORE returning from an async function!
      // PostgrestBuilder is a Thenable (.then), so returning it from an async function
      // awaits and executes the query immediately.
      return await filtered.order('created_at', { ascending: false }).range(from, to);
    };

    // Execute paginated order query (fallback cleanly if newer columns are not yet migrated)
    let { data: orders, error: ordersError, count: totalCount } = await executeOrdersQuery({
      includeAutoComplete: true,
      includeQuantityMax: true,
    });
    if (
      ordersError &&
      (ordersError.code === '42703' ||
        ordersError.code === 'PGRST204' ||
        String(ordersError.message || '').includes('auto_complete_at') ||
        String(ordersError.message || '').includes('quantity_max'))
    ) {
      const retry = await executeOrdersQuery({
        includeAutoComplete: !String(ordersError.message || '').includes('auto_complete_at'),
        includeQuantityMax: !String(ordersError.message || '').includes('quantity_max'),
      });
      orders = retry.data;
      ordersError = retry.error;
      totalCount = retry.count;

      if (ordersError && (ordersError.code === '42703' || ordersError.code === 'PGRST204')) {
        const finalRetry = await executeOrdersQuery({
          includeAutoComplete: false,
          includeQuantityMax: false,
        });
        orders = finalRetry.data;
        ordersError = finalRetry.error;
        totalCount = finalRetry.count;
      }
    }

    if (ordersError) {
      if (ordersError.code === 'PGRST103') {
        const searchTimeMs = Math.round(performance.now() - startTime);
        return res.status(200).json({
          success: true,
          orders: [],
          total: totalCount || 0,
          page: pageNum,
          pageSize: limitNum,
          statusCounts: { all: totalCount || 0 },
          searchTimeMs
        });
      }
      console.error('Server Action Orders List DB Error:', ordersError);
      return res.status(500).json({ error: 'Database order query failed', details: ordersError.message });
    }

    const statusCounts = { all: totalCount || 0 };
    let userSummary = undefined;

    if (trimmedUserId && (includeUserSummary === true || includeUserSummary === 'true')) {
      const { data: summaryRows, error: summaryError } = await supabase
        .from('orders')
        .select('total_cost, status')
        .eq('user_id', trimmedUserId);

      if (!summaryError && Array.isArray(summaryRows)) {
        let totalSpent = 0;
        for (const row of summaryRows) {
          const st = String(row.status || '').toLowerCase();
          if (st !== 'canceled' && st !== 'cancelled' && st !== 'refunded') {
            totalSpent += Number(row.total_cost) || 0;
          }
        }
        userSummary = {
          totalOrders: summaryRows.length,
          totalSpent: Number(totalSpent.toFixed(2)),
        };
      }
    }

    const searchTimeMs = Math.round(performance.now() - startTime);

    return res.status(200).json({
      success: true,
      orders: orders || [],
      total: totalCount || (orders?.length || 0),
      page: pageNum,
      pageSize: limitNum,
      statusCounts,
      ...(userSummary ? { userSummary } : {}),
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
