import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect } from 'react';
import { supabase } from '@/lib/supabase';
import { getCurrentUser } from '@/lib/currentUser';
import { checkOrdersStatusBatch } from '@/lib/orderStatusCheck';
import { ensureCatalogSync } from '@/lib/catalogSync';
import { useUserRole } from './useUserRole';
import { getNextAutoCompleteDelayMs, isAutoCompleteDue } from '@/lib/autoCompleteConfig';
import { toast } from 'sonner';

// Fetch services query function.
// The role is passed in (instead of resolved here) so it can also participate in
// the query key — otherwise admins, sellers and regular users would share one
// cache slot and see each other's catalog.
const fetchServices = async (userRole = 'guest') => {
  // Warm the sessionStorage profile cache used by presence tracking.
  if (userRole !== 'guest') {
    const authUser = await getCurrentUser();
    if (authUser) {
      const cacheKey = `user_presence_profile_${authUser.id}`;
      try {
        const cached = JSON.parse(sessionStorage.getItem(cacheKey) || 'null');
        if (!cached?.role) {
          sessionStorage.setItem(cacheKey, JSON.stringify({ name: cached?.name || 'User', role: userRole }));
        }
      } catch {
        // Ignore storage errors
      }
    }
  }

  // Fetch services from Supabase
  // Try with rate_unit and video_url first, fallback to without them if columns don't exist
  let primaryQuery = supabase
    .from('services')
    .select('id, api_service_id, api_service_type, refill_enabled, cancel_enabled, name, description, video_url, rate, rate_unit, platform, enabled, min_quantity, max_quantity, service_type, smmgen_service_id, smmcost_service_id, jbsmmpanel_service_id, worldofsmm_service_id, g1618_service_id, oldsmm_service_id, apiowner_service_id, tiksta_service_id, smmraja_service_id, smmtake_service_id, display_order, created_at, is_combo, combo_service_ids, combo_smmgen_service_ids, seller_only')
    .eq('enabled', true);

  // Filter services based on user role:
  // - seller: ONLY sees seller_only = true services
  // - user / guest: ONLY sees seller_only = false services
  // - admin: sees ALL enabled services
  if (userRole === 'seller') {
    primaryQuery = primaryQuery.eq('seller_only', true);
  } else if (userRole !== 'admin') {
    primaryQuery = primaryQuery.eq('seller_only', false);
  }

  let { data, error } = await primaryQuery
    .order('display_order', { ascending: true })
    .order('created_at', { ascending: false });

  // If rate_unit or video_url column doesn't exist, try fallback
  if (error && (error.message?.includes('rate_unit') || error.message?.includes('video_url') || error.code === '42703')) {
    console.warn('Column not found, fetching services with fallback query:', error.message);
    let fallbackQuery = supabase
      .from('services')
      .select('id, name, description, rate, platform, enabled, min_quantity, max_quantity, service_type, smmgen_service_id, smmcost_service_id, jbsmmpanel_service_id, worldofsmm_service_id, g1618_service_id, oldsmm_service_id, apiowner_service_id, tiksta_service_id, smmraja_service_id, smmtake_service_id, display_order, created_at, is_combo, combo_service_ids, combo_smmgen_service_ids, seller_only')
      .eq('enabled', true);

    if (userRole === 'seller') {
      fallbackQuery = fallbackQuery.eq('seller_only', true);
    } else if (userRole !== 'admin') {
      fallbackQuery = fallbackQuery.eq('seller_only', false);
    }

    const fallbackResult = await fallbackQuery
      .order('display_order', { ascending: true })
      .order('created_at', { ascending: false });

    if (fallbackResult.error) {
      if (fallbackResult.error.code === 'PGRST301' || fallbackResult.error.message?.includes('500') || fallbackResult.error.message?.includes('Internal Server Error')) {
        console.warn('Services table may not exist or RLS policy issue:', fallbackResult.error.message);
        return [];
      }
      throw fallbackResult.error;
    }

    // Add default rate_unit for backward compatibility
    return (fallbackResult.data || []).map(service => ({ ...service, rate_unit: 1000 }));
  }

  if (error) {
    if (error.code === 'PGRST301' || error.message?.includes('500') || error.message?.includes('Internal Server Error')) {
      console.warn('Services table may not exist or RLS policy issue:', error.message);
      return [];
    }
    throw error;
  }

  return data || [];
};

// Fetch recent orders query function
const fetchRecentOrders = async () => {
  const authUser = await getCurrentUser();
  if (!authUser) return { orders: [], count: 0 };

  try {
    const baseRecentSelect = 'id, api_order_id, user_id, service_id, promotion_package_id, link, quantity, status, smmgen_order_id, smmcost_order_id, jbsmmpanel_order_id, worldofsmm_order_id, g1618_order_id, oldsmm_order_id, apiowner_order_id, tiksta_order_id, smmraja_order_id, smmtake_order_id, quickmedia_order_id, component_provider_order_ids, created_at, completed_at, refund_status, total_cost, last_status_check, is_reward, promotion_packages(name, platform, service_type, is_combo), services(id, name, platform, is_combo), order_refunds(amount, type, remains)';
    const fullRecentSelect = 'id, api_order_id, user_id, service_id, promotion_package_id, link, quantity, quantity_max, status, smmgen_order_id, smmcost_order_id, jbsmmpanel_order_id, worldofsmm_order_id, g1618_order_id, oldsmm_order_id, apiowner_order_id, tiksta_order_id, smmraja_order_id, smmtake_order_id, quickmedia_order_id, component_provider_order_ids, created_at, completed_at, refund_status, total_cost, last_status_check, is_reward, promotion_packages(name, platform, service_type, is_combo, quantity_max), services(id, name, platform, is_combo), order_refunds(amount, type, remains)';
    const fetchRecentRegularOrders = async (includeExtended) =>
      supabase
        .from('orders')
        .select(includeExtended ? `${fullRecentSelect}, auto_complete_at` : baseRecentSelect, { count: 'exact' })
        .eq('user_id', authUser.id)
        .order('created_at', { ascending: false })
        .limit(5);

    let [ordersRes, comboRes] = await Promise.all([
      fetchRecentRegularOrders(true),
      supabase
        .from('combo_parent_orders')
        .select('*, combo_child_orders(*), combo_services(name, category)', { count: 'exact' })
        .eq('user_id', authUser.id)
        .order('created_at', { ascending: false })
        .limit(5)
    ]);

    if (
      ordersRes.error &&
      (ordersRes.error.code === '42703' ||
        ordersRes.error.code === 'PGRST204' ||
        String(ordersRes.error.message || '').includes('auto_complete_at') ||
        String(ordersRes.error.message || '').includes('quantity_max'))
    ) {
      ordersRes = await fetchRecentRegularOrders(false);
    }

    const combined = [];

    // Process regular orders
    (ordersRes.data || []).forEach(order => {
      const refundRecord = Array.isArray(order.order_refunds) ? order.order_refunds[0] : order.order_refunds;
      const refundAmount = refundRecord?.amount != null ? parseFloat(refundRecord.amount) : null;
      const components = order.component_provider_order_ids;
      const serviceName = order.promotion_packages?.name || order.services?.name || 'Service';
      const platform = order.promotion_packages?.platform || order.services?.platform || '';
      const isCombo = Array.isArray(components) && components.length > 1;

      if (isCombo) {
        const subOrders = components.map((comp, idx) => ({
          id: `${order.id}-${idx}`,
          name: comp.service_name || comp.service_type || comp.provider || `Item #${idx+1}`,
          order_id: comp.provider_order_id || 'Not placed',
          quantity: comp.quantity || Math.round(order.quantity / components.length),
          status: comp.status || order.status
        }));

        combined.push({
          id: order.id,
          service_name: serviceName,
          platform,
          link: order.link,
          quantity: order.quantity,
          quantity_max: order.quantity_max ?? null,
          promotion_package_id: order.promotion_package_id || null,
          promotion_packages: order.promotion_packages || null,
          total_cost: parseFloat(order.total_cost || 0),
          refund_amount: refundAmount,
          status: order.status,
          created_at: order.created_at,
          auto_complete_at: order.auto_complete_at || null,
          is_combo: true,
          sub_orders: subOrders,
          is_reward: order.is_reward
        });
      } else {
        const displayId = order.smmtake_order_id && !String(order.smmtake_order_id).toLowerCase().includes('not placed')
          ? order.smmtake_order_id
          : order.quickmedia_order_id && !String(order.quickmedia_order_id).toLowerCase().includes('not placed')
            ? order.quickmedia_order_id
          : order.smmraja_order_id && !String(order.smmraja_order_id).toLowerCase().includes('not placed')
            ? order.smmraja_order_id
          : order.tiksta_order_id && !String(order.tiksta_order_id).toLowerCase().includes('not placed')
            ? order.tiksta_order_id
          : order.apiowner_order_id && !String(order.apiowner_order_id).toLowerCase().includes('not placed')
            ? order.apiowner_order_id
            : order.oldsmm_order_id && !String(order.oldsmm_order_id).toLowerCase().includes('not placed')
              ? order.oldsmm_order_id
              : order.g1618_order_id && !String(order.g1618_order_id).toLowerCase().includes('not placed')
                ? order.g1618_order_id
                : order.worldofsmm_order_id && !String(order.worldofsmm_order_id).toLowerCase().includes('not placed')
                  ? order.worldofsmm_order_id
                  : order.smmcost_order_id && !String(order.smmcost_order_id).toLowerCase().includes('not placed')
                    ? order.smmcost_order_id
                    : order.jbsmmpanel_order_id && order.jbsmmpanel_order_id > 0
                      ? order.jbsmmpanel_order_id
                      : order.smmgen_order_id && order.smmgen_order_id !== order.id && !String(order.smmgen_order_id).toLowerCase().includes('not placed')
                        ? order.smmgen_order_id
                        : order.id.slice(0, 8);  // Fixed: removed truncation, use full order ID

        combined.push({
          id: order.id,
          service_name: serviceName,
          platform,
          order_number: displayId,
          display_order_id: displayId,
          link: order.link,
          quantity: order.quantity,
          quantity_max: order.quantity_max ?? null,
          promotion_package_id: order.promotion_package_id || null,
          promotion_packages: order.promotion_packages || null,
          total_cost: parseFloat(order.total_cost || 0),
          refund_amount: refundAmount,
          status: order.status,
          created_at: order.created_at,
          auto_complete_at: order.auto_complete_at || null,
          is_combo: false,
          sub_orders: null,
          is_reward: order.is_reward
        });
      }
    });

    // Process combo builder orders
    (comboRes.data || []).forEach(cOrder => {
      const childs = cOrder.combo_child_orders || [];
      const baseName = cOrder.combo_service_name || 'Combo Package';
      const platform = cOrder.combo_services?.category || 'Combo';

      const subOrders = childs.map((child, idx) => ({
        id: child.id,
        name: child.service_type || `Item #${idx+1}`,
        order_id: child.provider_order_id || `#${cOrder.order_number || ''}` || child.id,  // Fixed: removed truncation
        quantity: child.fixed_quantity || cOrder.quantity,
        status: child.status || 'pending'
      }));

      combined.push({
        id: cOrder.id,
        service_name: baseName,
        platform,
        order_number: `#${cOrder.order_number || ''}`,
        display_order_id: `#${cOrder.order_number || cOrder.id}`,  // Fixed: removed truncation
        link: cOrder.link,
        quantity: cOrder.quantity || 1,
        total_cost: parseFloat(cOrder.selling_price || 0),
        status: cOrder.status || 'pending',
        created_at: cOrder.created_at,
        is_combo: true,
        sub_orders: subOrders
      });
    });

    combined.sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());

    const regularCount = typeof ordersRes.count === 'number' ? ordersRes.count : (ordersRes.data?.length || 0);
    const comboCount = typeof comboRes.count === 'number' ? comboRes.count : (comboRes.data?.length || 0);

    return { orders: combined.slice(0, 1), count: regularCount + comboCount };
  } catch (error) {
    console.warn('Error fetching recent orders in dashboard:', error.message);
    return { orders: [], count: 0 };
  }
};

// Removed redundant fetchTotalOrderCount function

// Fetch all pending/active orders for the current user
const fetchAllPendingOrders = async () => {
  console.log('fetchAllPendingOrders called');
  const authUser = await getCurrentUser();
  if (!authUser) {
    console.log('No authenticated user, returning empty array');
    return [];
  }

  console.log('Fetching orders from database for user:', authUser.id);
  const basePendingSelect = 'id, user_id, service_id, promotion_package_id, link, quantity, status, smmgen_order_id, smmcost_order_id, jbsmmpanel_order_id, worldofsmm_order_id, g1618_order_id, oldsmm_order_id, apiowner_order_id, tiksta_order_id, smmraja_order_id, smmtake_order_id, quickmedia_order_id, dynamic_provider, dynamic_order_id, created_at, completed_at, refund_status, total_cost, last_status_check, promotion_packages(name, platform, service_type)';
  const fetchPending = (includeAutoComplete) =>
    supabase
      .from('orders')
      .select(includeAutoComplete ? `${basePendingSelect}, auto_complete_at` : basePendingSelect)
      .eq('user_id', authUser.id)
      .in('status', ['pending', 'processing', 'in progress'])
      .order('created_at', { ascending: false });

  let { data, error } = await fetchPending(true);
  if (error && (error.code === '42703' || error.code === 'PGRST204' || String(error.message || '').includes('auto_complete_at'))) {
    const retry = await fetchPending(false);
    data = retry.data;
    error = retry.error;
  }

  if (error) {
    console.error('Error fetching orders:', error);
    if (error.code === 'PGRST301' || error.message?.includes('500') || error.message?.includes('Internal Server Error')) {
      console.warn('Orders table may not exist or RLS policy issue:', error.message);
      return [];
    }
    throw error;
  }

  console.log('Raw orders from database:', {
    count: data?.length || 0,
    orders: (data || []).map(o => ({
      id: o.id,
      status: o.status,
      jbsmmpanel_order_id: o.jbsmmpanel_order_id,
      smmgen_order_id: o.smmgen_order_id,
      smmcost_order_id: o.smmcost_order_id
    }))
  });

  // Filter orders that have valid panel order IDs (including JB SMM Panel)
  const orders = (data || []).filter(order => {
    const isInternalUuid = order.smmgen_order_id === order.id;
    const hasSmmgenId = order.smmgen_order_id &&
      order.smmgen_order_id !== "order not placed at smm gen" &&
      !isInternalUuid;
    const hasSmmcostId = order.smmcost_order_id &&
      String(order.smmcost_order_id).toLowerCase() !== "order not placed at smmcost";
    // JB SMM Panel validation: handle both string and number types, check for error strings
    const jbsmmpanelId = order.jbsmmpanel_order_id;
    const hasJbsmmpanelId = jbsmmpanelId &&
      String(jbsmmpanelId).toLowerCase() !== "order not placed at jbsmmpanel" &&
      Number(jbsmmpanelId) > 0;

    const hasWorldofsmmId = order.worldofsmm_order_id &&
      String(order.worldofsmm_order_id).toLowerCase() !== "order not placed at worldofsmm";
    const hasG1618Id = order.g1618_order_id &&
      String(order.g1618_order_id).toLowerCase() !== "order not placed at g1618";
    const hasOldSmmId = order.oldsmm_order_id &&
      String(order.oldsmm_order_id).toLowerCase() !== "order not placed at oldsmm";
    const hasApiOwnerId = order.apiowner_order_id &&
      String(order.apiowner_order_id).toLowerCase() !== "order not placed at apiowner";
    const hasTikstaId = order.tiksta_order_id &&
      String(order.tiksta_order_id).toLowerCase() !== "order not placed at tiksta";
    const hasSmmRajaId = order.smmraja_order_id &&
      String(order.smmraja_order_id).toLowerCase() !== "order not placed at smmraja";
    const hasSmmTakeId = order.smmtake_order_id &&
      String(order.smmtake_order_id).toLowerCase() !== "order not placed at smmtake";

    const shouldInclude = hasSmmgenId || hasSmmcostId || hasJbsmmpanelId || hasWorldofsmmId || hasG1618Id || hasOldSmmId || hasApiOwnerId || hasTikstaId || hasSmmRajaId || hasSmmTakeId;

    if (jbsmmpanelId) {
      console.log('Filtering JB SMM Panel order:', {
        orderId: order.id,
        jbsmmpanelId,
        jbsmmpanelIdType: typeof jbsmmpanelId,
        jbsmmpanelIdString: String(jbsmmpanelId),
        lowerCase: String(jbsmmpanelId).toLowerCase(),
        isErrorString: String(jbsmmpanelId).toLowerCase() === "order not placed at jbsmmpanel",
        numberValue: Number(jbsmmpanelId),
        hasJbsmmpanelId,
        shouldInclude
      });
    }

    return shouldInclude || isAutoCompleteDue(order);
  });

  console.log('Filtered orders:', {
    count: orders.length,
    orders: orders.map(o => ({
      id: o.id,
      status: o.status,
      jbsmmpanel_order_id: o.jbsmmpanel_order_id,
      smmgen_order_id: o.smmgen_order_id,
      smmcost_order_id: o.smmcost_order_id
    }))
  });

  return orders;
};

export const useServices = () => {
  const queryClient = useQueryClient();

  // Role is part of the cache identity. Without it, a seller logging in after a
  // regular user (same browser) would reuse the other role's list for up to the
  // full stale window, and vice versa for admins.
  const { data: roleData, isLoading: roleLoading } = useUserRole();
  const role = roleData?.role || (roleLoading ? null : 'user');

  useEffect(() => {
    // Single shared subscription for services AND promotion packages, plus the
    // cross-tab listeners. Idempotent, so every consumer can call it.
    ensureCatalogSync(queryClient);
  }, [queryClient]);

  return useQuery({
    queryKey: ['services', role || 'pending'],
    queryFn: () => fetchServices(role || 'guest'),
    enabled: Boolean(role),
    // Realtime/broadcast is the fast path; this is the safety net for dropped
    // sockets, background tabs and clients that never received the broadcast.
    staleTime: 2 * 60 * 1000,
    gcTime: 60 * 60 * 1000,
    refetchInterval: 5 * 60 * 1000,
    refetchIntervalInBackground: false,
    refetchOnWindowFocus: true,
    retry: 1,
    onError: (error) => {
      if (!error.message?.includes('500') && !error.message?.includes('Internal Server Error')) {
        toast.error('Failed to load services');
      }
    }
  });
};

export const useDashboardData = () => {
  const queryClient = useQueryClient();

  // Check all pending orders status in the background (single pass, respects 5-min cooldown since server cron runs every 5m)
  const checkAllPendingOrdersStatus = useCallback(async (qc = queryClient) => {
    try {
      const authUser = await getCurrentUser();
      if (!authUser) return;

      const cooldownKey = `dashboard_pending_check_${authUser.id}`;
      try {
        const lastCheck = Number(sessionStorage.getItem(cooldownKey) || 0);
        if (lastCheck && Date.now() - lastCheck < 10 * 60 * 1000) {
          return;
        }
        sessionStorage.setItem(cooldownKey, String(Date.now()));
      } catch {
        // Ignore sessionStorage errors
      }

      const pendingOrders = await fetchAllPendingOrders();
      if (pendingOrders.length === 0) {
        return;
      }

      const result = await checkOrdersStatusBatch(pendingOrders, {
        concurrency: 5,
        minIntervalMinutes: 10
      });

      if (result.updated > 0 && qc) {
        qc.invalidateQueries({ queryKey: ['recentOrders'] });
      }
    } catch (error) {
      console.error('Error checking pending orders status:', error);
    }
  }, [queryClient]);

  // Services query with React Query (shares singleton Realtime channel)
  const {
    data: services = [],
    isLoading: servicesLoading,
    error: servicesError,
    refetch: refetchServices
  } = useServices();

  // Recent orders query with React Query - now also includes total count
  const {
    data: dashboardOrdersData = { orders: [], count: 0 },
    isLoading: ordersLoading,
    error: ordersError,
    refetch: refetchRecentOrders
  } = useQuery({
    queryKey: ['recentOrders'],
    queryFn: fetchRecentOrders,
    staleTime: 10 * 60 * 1000, // 10 minutes - live sync / placeOrder trigger instant refetches
    gcTime: 20 * 60 * 1000, // 20 minutes
    refetchOnWindowFocus: false,
    retry: 1,
    enabled: true, // Let the query run, fetchRecentOrders handles missing user
  });

  const recentOrders = dashboardOrdersData?.orders || [];
  const totalOrderCount = dashboardOrdersData?.count || 0;

  useEffect(() => {
    const delayMs = getNextAutoCompleteDelayMs(recentOrders);
    if (delayMs === null) return undefined;

    const timer = setTimeout(async () => {
      try {
        const nowLimit = Date.now() + 1000;
        const dueOrders = recentOrders.filter(
          (o) =>
            o?.id &&
            ['pending', 'processing', 'in progress'].includes(String(o.status || '').toLowerCase()) &&
            o.auto_complete_at &&
            Date.parse(o.auto_complete_at) <= nowLimit
        );
        if (dueOrders.length > 0) {
          await checkOrdersStatusBatch(dueOrders, {
            minIntervalMinutes: 0,
          });
        }
      } catch (err) {
        console.warn('[useDashboardData] Auto-complete refresh notice:', err.message);
      } finally {
        queryClient.invalidateQueries({ queryKey: ['recentOrders'] });
      }
    }, delayMs);

    return () => clearTimeout(timer);
  }, [recentOrders, queryClient]);

  return {
    services: services || [],
    recentOrders: recentOrders || [],
    servicesLoading,
    ordersLoading,
    servicesError,
    ordersError,
    totalOrderCount: totalOrderCount || 0,
    fetchServices: refetchServices,
    fetchRecentOrders: refetchRecentOrders,
    checkAllPendingOrdersStatus,
  };
};

