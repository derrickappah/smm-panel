/**
 * Dedicated Admin Service Orders Server Action Endpoint
 * 
 * Path: /api/admin/service-orders
 * Description: Fetches orders by service name, promo service name, service_id, or package_id,
 * and handles individual or bulk order status modifications.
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
    // 1. Verify admin privilege
    let authResult;
    try {
      authResult = await verifyAdmin(req);
    } catch (authError) {
      return res.status(401).json({
        error: 'Unauthorized',
        message: authError.message
      });
    }

    let supabase;
    try {
      supabase = getServiceRoleClient();
    } catch (e) {
      supabase = authResult.supabase;
    }

    const payload = req.method === 'POST' ? req.body : req.query;
    const action = payload.action || 'search';

    // 2. Action: Update status (individual or bulk)
    if (action === 'update_status') {
      const orderIds = Array.isArray(payload.orderIds) 
        ? payload.orderIds 
        : payload.orderId 
          ? [payload.orderId] 
          : [];
      const newStatus = payload.status;

      if (!orderIds || orderIds.length === 0) {
        return res.status(400).json({ error: 'Missing orderIds to update' });
      }
      if (!newStatus) {
        return res.status(400).json({ error: 'Missing new status' });
      }

      // Fetch previous statuses for history logging
      const { data: currentOrders, error: fetchErr } = await supabase
        .from('orders')
        .select('id, status')
        .in('id', orderIds);

      if (fetchErr) {
        return res.status(500).json({ error: 'Failed to inspect current orders', details: fetchErr.message });
      }

      const updateData = {
        status: newStatus,
        updated_at: new Date().toISOString()
      };
      if (newStatus === 'completed') {
        updateData.completed_at = new Date().toISOString();
      }

      const { data: updatedOrders, error: updateErr } = await supabase
        .from('orders')
        .update(updateData)
        .in('id', orderIds)
        .select('id, status');

      if (updateErr) {
        return res.status(500).json({ error: 'Failed to update order status', details: updateErr.message });
      }

      // Log status history asynchronously
      try {
        const historyEntries = (currentOrders || []).map(order => ({
          order_id: order.id,
          status: newStatus,
          previous_status: order.status,
          source: 'manual_admin_service_orders',
          changed_by: authResult.user?.id || null,
          created_at: new Date().toISOString()
        }));

        if (historyEntries.length > 0) {
          await supabase.from('order_status_history').insert(historyEntries);
        }
      } catch (histErr) {
        console.warn('Non-blocking status history insert notice:', histErr.message);
      }

      return res.status(200).json({
        success: true,
        updatedCount: updatedOrders?.length || 0,
        status: newStatus,
        durationMs: Math.round(performance.now() - startTime)
      });
    }

    // 3. Action: Autocomplete / Suggest Services & Promotion Packages
    if (action === 'suggest') {
      const query = (payload.q || payload.searchTerm || '').trim();
      if (!query) {
        return res.status(200).json({ services: [], packages: [] });
      }

      const searchPattern = `%${query}%`;
      const [servicesRes, packagesRes] = await Promise.all([
        supabase
          .from('services')
          .select('id, name, platform, service_type, enabled, price_per_k, is_combo')
          .ilike('name', searchPattern)
          .order('name', { ascending: true })
          .limit(20),
        supabase
          .from('promotion_packages')
          .select('id, name, platform, service_type, enabled, price, is_combo')
          .ilike('name', searchPattern)
          .order('name', { ascending: true })
          .limit(20)
      ]);

      return res.status(200).json({
        success: true,
        services: servicesRes.data || [],
        packages: packagesRes.data || []
      });
    }

    // 4. Action: Search Orders for Service or Promo Service
    const serviceId = payload.serviceId;
    const packageId = payload.packageId;
    const searchTerm = (payload.searchTerm || payload.q || '').trim();
    const statusFilter = payload.statusFilter || 'all';
    const limit = Math.min(parseInt(payload.limit || '100', 10), 300);
    const offset = Math.max(parseInt(payload.offset || '0', 10), 0);

    const selectFields = `
      id, user_id, service_id, promotion_package_id, link, quantity, total_cost, 
      status, smmgen_order_id, smmcost_order_id, jbsmmpanel_order_id, worldofsmm_order_id, 
      g1618_order_id, oldsmm_order_id, apiowner_order_id, tiksta_order_id, smmraja_order_id, smmtake_order_id, quickmedia_order_id, dynamic_provider, dynamic_order_id, component_provider_order_ids, 
      combo_id, combo_name, combo_item_name, service_name, is_combo,
      created_at, completed_at, refund_status, last_status_check, is_reward,
      services(id, name, platform, service_type, is_combo), 
      promotion_packages(id, name, platform, service_type, is_combo), 
      profiles(id, name, email, phone_number)
    `;

    let query = supabase
      .from('orders')
      .select(selectFields, { count: 'exact' })
      .order('created_at', { ascending: false });

    // Status Filter
    if (statusFilter && statusFilter !== 'all') {
      if (statusFilter === 'refunded') {
        query = query.or('status.eq.refunded,refund_status.eq.succeeded');
      } else if (statusFilter === 'canceled') {
        query = query.or('status.eq.canceled,status.eq.cancelled');
      } else if (statusFilter === 'processing_group') {
        query = query.in('status', ['processing', 'in progress']);
      } else {
        query = query.eq('status', statusFilter);
      }
    }

    // Exact ID filtering
    if (serviceId) {
      query = query.eq('service_id', serviceId);
    } else if (packageId) {
      query = query.eq('promotion_package_id', packageId);
    } else if (searchTerm) {
      // Free-text search matching service name or promo package name
      const searchPattern = `%${searchTerm}%`;

      // Find matching service IDs and promo package IDs
      const [servicesRes, packagesRes] = await Promise.all([
        supabase
          .from('services')
          .select('id')
          .ilike('name', searchPattern)
          .limit(50),
        supabase
          .from('promotion_packages')
          .select('id')
          .ilike('name', searchPattern)
          .limit(50)
      ]);

      const matchingServiceIds = (servicesRes.data || []).map(s => s.id);
      const matchingPackageIds = (packagesRes.data || []).map(p => p.id);

      const conditions = [
        `service_name.ilike.${searchPattern}`,
        `combo_name.ilike.${searchPattern}`,
        `combo_item_name.ilike.${searchPattern}`
      ];

      if (matchingServiceIds.length > 0) {
        conditions.push(`service_id.in.(${matchingServiceIds.join(',')})`);
      }
      if (matchingPackageIds.length > 0) {
        conditions.push(`promotion_package_id.in.(${matchingPackageIds.join(',')})`);
      }

      query = query.or(conditions.join(','));
    }

    // Apply pagination
    query = query.range(offset, offset + limit - 1);

    const { data: orders, count, error } = await query;

    if (error) {
      console.error('Error fetching service orders:', error);
      return res.status(500).json({ error: 'Failed to fetch orders', details: error.message });
    }

    // Compute status summary breakdown for the searched service
    let summary = {
      all: count || 0,
      pending: 0,
      processing: 0,
      completed: 0,
      canceled: 0,
      refunded: 0,
      totalRevenue: 0
    };

    if (orders && orders.length > 0) {
      orders.forEach(o => {
        summary.totalRevenue += parseFloat(o.total_cost) || 0;
        const s = String(o.status || '').toLowerCase();
        if (s === 'pending') summary.pending += 1;
        else if (s === 'processing' || s === 'in progress') summary.processing += 1;
        else if (s === 'completed') summary.completed += 1;
        else if (s === 'canceled' || s === 'cancelled') summary.canceled += 1;
        else if (s === 'refunded' || s === 'refunds') summary.refunded += 1;
      });
      summary.totalRevenue = Math.round(summary.totalRevenue * 100) / 100;
    }

    return res.status(200).json({
      success: true,
      orders: orders || [],
      total: count || (orders?.length || 0),
      summary,
      searchTimeMs: Math.round(performance.now() - startTime)
    });

  } catch (err) {
    console.error('Unhandled service orders error:', err);
    return res.status(500).json({ error: 'Internal server error', message: err.message });
  }
}
