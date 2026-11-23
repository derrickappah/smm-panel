import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { supabase } from '@/lib/supabase';
import { getCurrentUser } from '@/lib/currentUser';
import { checkOrdersStatusBatch } from '@/lib/orderStatusCheck';
import { getNextAutoCompleteDelayMs } from '@/lib/autoCompleteConfig';
import { formatOrderQuantityDisplay, hasVariableQuantityRange } from '@/lib/packageQuantityRange';
import { cancelOrders, getCancelResult } from '@/lib/orderCancel';
import Navbar from '@/components/Navbar';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle
} from '@/components/ui/alert-dialog';
import { 
  Clock, 
  CheckCircle, 
  XCircle, 
  Loader, 
  RefreshCw, 
  Search, 
  Filter, 
  ChevronLeft, 
  ChevronRight, 
  Tag, 
  Gift, 
  Layers,
  MoreVertical
} from 'lucide-react';
import SEO from '@/components/SEO';
import PlatformIcon from '@/components/PlatformIcon';
import { toast } from 'sonner';

/**
 * Timestamp of the latest unanswered cancellation request on an order.
 * `cancel_rejected` entries clear it again.
 */
const getCancelRequestedAt = (log) => {
  if (!Array.isArray(log)) return null;
  let requestedAt = null;
  log.forEach((entry) => {
    if (!entry || !entry.action) return;
    if (entry.action === 'cancel_requested') requestedAt = entry.timestamp || null;
    if (entry.action === 'cancel_rejected') requestedAt = null;
  });
  return requestedAt;
};

// Feature switch for customer self-service cancellations.
// false = the actions column is the plain "Check" button again; the API
// endpoint stays deployed so flipping this to true brings the menu straight back.
const CANCEL_ORDERS_ENABLED = false;

const OrderHistory = ({ user, onLogout }) => {
  const [orders, setOrders] = useState([]);
  const [services, setServices] = useState([]);
  const [loading, setLoading] = useState(true);
  const [checkingStatus, setCheckingStatus] = useState({});
  const [cancelingStatus, setCancelingStatus] = useState({});
  const [cancelTarget, setCancelTarget] = useState(null);

  // Search and filter states
  const [orderSearch, setOrderSearch] = useState('');
  const [orderStatusFilter, setOrderStatusFilter] = useState('all');
  const [ordersPage, setOrdersPage] = useState(1);
  const ordersPerPage = 20;

  const fetchData = useCallback(async () => {
    try {
      const authUser = await getCurrentUser();
      if (!authUser) return;

      const baseHistorySelect = 'id, api_order_id, user_id, service_id, promotion_package_id, link, quantity, status, smmgen_order_id, smmcost_order_id, jbsmmpanel_order_id, worldofsmm_order_id, g1618_order_id, oldsmm_order_id, apiowner_order_id, tiksta_order_id, smmraja_order_id, smmtake_order_id, quickmedia_order_id, dynamic_provider, dynamic_order_id, component_provider_order_ids, combo_id, combo_name, combo_item_name, service_name, is_combo, created_at, completed_at, refund_status, total_cost, last_status_check, reconciliation_log, is_reward, promotion_packages(name, platform, service_type, is_combo), services(id, name, platform, smmgen_service_id, smmcost_service_id, jbsmmpanel_service_id, worldofsmm_service_id, g1618_service_id, oldsmm_service_id, apiowner_service_id, tiksta_service_id, smmraja_service_id, smmtake_service_id, quickmedia_service_id, is_combo), order_refunds(amount, type, remains)';
      const fullHistorySelect = 'id, api_order_id, user_id, service_id, promotion_package_id, link, quantity, quantity_max, status, smmgen_order_id, smmcost_order_id, jbsmmpanel_order_id, worldofsmm_order_id, g1618_order_id, oldsmm_order_id, apiowner_order_id, tiksta_order_id, smmraja_order_id, smmtake_order_id, quickmedia_order_id, dynamic_provider, dynamic_order_id, component_provider_order_ids, combo_id, combo_name, combo_item_name, service_name, is_combo, created_at, completed_at, refund_status, total_cost, last_status_check, reconciliation_log, is_reward, promotion_packages(name, platform, service_type, is_combo, quantity_max), services(id, name, platform, smmgen_service_id, smmcost_service_id, jbsmmpanel_service_id, worldofsmm_service_id, g1618_service_id, oldsmm_service_id, apiowner_service_id, tiksta_service_id, smmraja_service_id, smmtake_service_id, quickmedia_service_id, is_combo), order_refunds(amount, type, remains)';
      const fetchHistoryOrders = (includeExtended) =>
        supabase
          .from('orders')
          .select(includeExtended ? `${fullHistorySelect}, auto_complete_at` : baseHistorySelect)
          .eq('user_id', authUser.id)
          .order('created_at', { ascending: false });

      // Query regular orders and legacy combo builder parent orders (services are already joined on orders)
      let [ordersRes, comboOrdersRes] = await Promise.all([
        fetchHistoryOrders(true),
        supabase
          .from('combo_parent_orders')
          .select('*, combo_child_orders(*), combo_services(name, category)')
          .eq('user_id', authUser.id)
          .order('created_at', { ascending: false })
      ]);

      if (
        ordersRes.error &&
        (ordersRes.error.code === '42703' ||
          ordersRes.error.code === 'PGRST204' ||
          String(ordersRes.error.message || '').includes('auto_complete_at') ||
          String(ordersRes.error.message || '').includes('quantity_max'))
      ) {
        ordersRes = await fetchHistoryOrders(false);
      }

      if (ordersRes.error) throw ordersRes.error;

      const rawComboOrders = comboOrdersRes?.data || [];
      const rawRegularOrders = ordersRes.data || [];
      const normalizedOrders = [];

      // 1. Process orders from public.orders (each split order is its own independent row)
      rawRegularOrders.forEach(order => {
        const refundRecord = Array.isArray(order.order_refunds) ? order.order_refunds[0] : order.order_refunds;
        const refundAmount = refundRecord?.amount != null ? parseFloat(refundRecord.amount) : null;
        const isInternalUuid = order.smmgen_order_id === order.id;
        const displayId = order.dynamic_order_id && !String(order.dynamic_order_id).toLowerCase().includes('not placed')
          ? order.dynamic_order_id
          : order.smmraja_order_id && !String(order.smmraja_order_id).toLowerCase().includes('not placed')
          ? order.smmraja_order_id
          : order.smmtake_order_id && !String(order.smmtake_order_id).toLowerCase().includes('not placed')
            ? order.smmtake_order_id
          : order.quickmedia_order_id && !String(order.quickmedia_order_id).toLowerCase().includes('not placed')
            ? order.quickmedia_order_id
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
                      : order.smmgen_order_id && !isInternalUuid && !String(order.smmgen_order_id).toLowerCase().includes('not placed')
                        ? order.smmgen_order_id
                        : order.api_order_id
                          ? String(order.api_order_id)
                          : (order.id ? order.id.slice(0, 8) : 'N/A');

        const isComboOrder = !!(order.is_combo || order.combo_id || order.combo_name);
        let serviceDisplayName = order.service_name;
        if (!serviceDisplayName) {
          if (order.combo_name && order.combo_item_name) {
            serviceDisplayName = `${order.combo_name} (${order.combo_item_name})`;
          } else if (order.combo_name) {
            serviceDisplayName = order.combo_name;
          } else {
            serviceDisplayName = order.promotion_packages?.name || order.services?.name || 'SMM Service';
          }
        }

        const platform = order.promotion_packages?.platform || order.services?.platform || 'General';

        normalizedOrders.push({
          id: order.id,
          raw_order_id: order.id,
          service_id: order.service_id,
          promotion_package_id: order.promotion_package_id,
          service_name: serviceDisplayName,
          platform: platform,
          order_number: displayId,
          display_order_id: displayId,
          link: order.link,
          quantity: order.quantity,
          quantity_max: order.quantity_max ?? null,
          total_cost: parseFloat(order.total_cost || 0),
          refund_amount: refundAmount,
          status: order.status,
          last_status_check: order.last_status_check,
          auto_complete_at: order.auto_complete_at || null,
          cancel_requested_at: getCancelRequestedAt(order.reconciliation_log),
          component_provider_order_ids: order.component_provider_order_ids,
          created_at: order.created_at,
          smmgen_order_id: order.smmgen_order_id,
          smmcost_order_id: order.smmcost_order_id,
          jbsmmpanel_order_id: order.jbsmmpanel_order_id,
          worldofsmm_order_id: order.worldofsmm_order_id,
          g1618_order_id: order.g1618_order_id,
          oldsmm_order_id: order.oldsmm_order_id,
          apiowner_order_id: order.apiowner_order_id,
          tiksta_order_id: order.tiksta_order_id,
          smmraja_order_id: order.smmraja_order_id,
          smmtake_order_id: order.smmtake_order_id,
          quickmedia_order_id: order.quickmedia_order_id,
          dynamic_provider: order.dynamic_provider,
          dynamic_order_id: order.dynamic_order_id,
          is_reward: order.is_reward,
          is_combo: isComboOrder,
          combo_id: order.combo_id,
          combo_name: order.combo_name,
          combo_item_name: order.combo_item_name,
          services: order.services,
          promotion_packages: order.promotion_packages
        });
      });

      // 2. Handle legacy combo builder parent orders if existing in historical database
      rawComboOrders.forEach(cOrder => {
        const childs = cOrder.combo_child_orders || [];
        const baseComboName = cOrder.combo_service_name || 'Combo Package';
        const platform = cOrder.combo_services?.category || 'Combo';

        if (childs.length > 0) {
          childs.forEach((child, idx) => {
            const childCost = parseFloat(child.cost || 0);
            normalizedOrders.push({
              id: child.id,
              raw_order_id: cOrder.id,
              service_name: `${baseComboName} (${child.service_type || `Item #${idx + 1}`})`,
              platform: platform,
              order_number: child.provider_order_id || `#${cOrder.order_number || ''}` || child.id.slice(0, 8),
              display_order_id: child.provider_order_id || `#${cOrder.order_number || child.id.slice(0, 8)}`,
              link: cOrder.link,
              quantity: child.fixed_quantity || cOrder.quantity,
              total_cost: childCost > 0 ? childCost : parseFloat(cOrder.selling_price || 0) / childs.length,
              status: child.status || 'pending',
              created_at: child.created_at || cOrder.created_at,
              is_combo: true,
              is_legacy_combo: true,
              combo_name: baseComboName,
              services: {
                name: baseComboName,
                platform: platform
              }
            });
          });
        } else {
          normalizedOrders.push({
            id: cOrder.id,
            raw_order_id: cOrder.id,
            service_name: baseComboName,
            platform: platform,
            order_number: `#${cOrder.order_number || ''}`,
            display_order_id: `#${cOrder.order_number || cOrder.id.slice(0, 8)}`,
            link: cOrder.link,
            quantity: cOrder.quantity || 1,
            total_cost: parseFloat(cOrder.selling_price || 0),
            status: cOrder.status || 'pending',
            created_at: cOrder.created_at,
            is_combo: true,
            combo_name: baseComboName,
            services: {
              name: baseComboName,
              platform: platform
            }
          });
        }
      });

      // Sort all orders chronologically descending
      normalizedOrders.sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());

      setOrders(normalizedOrders);
    } catch (error) {
      console.error('Error fetching orders data:', error);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchData();
  }, [fetchData]);

  const getStatusIcon = (status) => {
    const statusLower = String(status || '').toLowerCase();
    switch (statusLower) {
      case 'completed':
        return <CheckCircle className="w-3.5 h-3.5 text-green-600 shrink-0" />;
      case 'canceled':
      case 'cancelled':
      case 'failed':
        return <XCircle className="w-3.5 h-3.5 text-red-600 shrink-0" />;
      case 'in progress':
        return <Loader className="w-3.5 h-3.5 text-emerald-600 animate-spin shrink-0" />;
      case 'processing':
        return <Loader className="w-3.5 h-3.5 text-blue-600 animate-spin shrink-0" />;
      case 'partial':
        return <Loader className="w-3.5 h-3.5 text-orange-600 animate-spin shrink-0" />;
      case 'refunded':
      case 'refunds':
        return <XCircle className="w-3.5 h-3.5 text-purple-600 shrink-0" />;
      case 'submission_failed':
        return <XCircle className="w-3.5 h-3.5 text-red-500 shrink-0" />;
      case 'pending':
      default:
        return <Clock className="w-3.5 h-3.5 text-yellow-600 shrink-0" />;
    }
  };

  const getStatusColor = (status) => {
    const statusLower = String(status || '').toLowerCase();
    switch (statusLower) {
      case 'completed':
        return 'bg-green-100 text-green-700 border-green-200';
      case 'canceled':
      case 'cancelled':
      case 'failed':
        return 'bg-red-100 text-red-700 border-red-200';
      case 'in progress':
        return 'bg-emerald-100 text-emerald-700 border-emerald-200';
      case 'processing':
        return 'bg-blue-100 text-blue-700 border-blue-200';
      case 'partial':
        return 'bg-orange-100 text-orange-700 border-orange-200';
      case 'refunded':
      case 'refunds':
        return 'bg-purple-100 text-purple-700 border-purple-200';
      case 'submission_failed':
        return 'bg-red-50 text-red-600 border-red-100';
      case 'pending':
      default:
        return 'bg-yellow-100 text-yellow-700 border-yellow-200';
    }
  };

  const getStatusLabel = (order) => {
    const statusLower = String(order?.status || '').toLowerCase();
    if (statusLower === 'partial') {
      if (order.refund_amount != null && order.refund_amount > 0) {
        return `Part Refunded ₵${Number(order.refund_amount).toFixed(2)}`;
      }
      return 'Part Refunded';
    }
    if (statusLower === 'submission_failed') {
      return 'Placement Failed';
    }
    return order.status;
  };

  // Check and update order status (supports single & split combo orders)
  const checkOrderStatus = useCallback(async (order) => {
    if (checkingStatus[order.id]) return;

    setCheckingStatus(prev => ({ ...prev, [order.id]: true }));

    try {
      if (order.is_legacy_combo) {
        const { data: { session } } = await supabase.auth.getSession();
        const token = session?.access_token;
        const targetId = order.raw_order_id || order.id;
        const res = await fetch('/api/order/check-combo-status', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Authorization': `Bearer ${token || ''}`
          },
          body: JSON.stringify({ parent_order_id: targetId, order_id: targetId })
        });

        const resData = await res.json();
        if (resData.success) {
          toast.success('Order status refreshed!');
          fetchData();
        } else {
          toast.error(resData.error || 'Failed to check order status');
        }
        return;
      }

      // Standard order / split combo order from public.orders
      const result = await checkOrdersStatusBatch([order], {
        concurrency: 1,
        minIntervalMinutes: 0
      });

      if (result.errors && result.errors.length > 0) {
        console.warn('Order status query issue:', result.errors[0].error);
        const errMsg = result.errors[0].error || '';
        if (errMsg.includes('Network connection') || errMsg.includes('Load failed') || errMsg.includes('Failed to fetch')) {
          toast.error('Connection issue refreshing status. Tap "Check" to retry.');
        } else {
          toast.error(errMsg || 'Unable to refresh order status at the moment. Please try again shortly.');
        }
      } else {
        const detail = (result.results && result.results.find(r => r.id === order.id)) || null;
        const newStatus = detail ? (detail.new || detail.status) : result.newStatus;
        if (newStatus && newStatus !== order.status) {
          toast.success(`Order status updated to ${newStatus}!`);
        } else if (result.updated > 0) {
          toast.success('Order status updated!');
        } else {
          toast.info(`Order status is up to date (${order.status})`);
        }
        fetchData();
      }

    } catch (error) {
      console.error(`Error checking status for order ${order.id}:`, error);
      const msg = error.message || '';
      if (msg.includes('Load failed') || msg.includes('Failed to fetch') || msg.includes('NetworkError')) {
        toast.error('Network connection issue. Tap "Check" to retry.');
      } else {
        toast.error('Unable to check order status right now. Please try again.');
      }
    } finally {
      setCheckingStatus(prev => ({ ...prev, [order.id]: false }));
    }
  }, [checkingStatus, fetchData]);

  // Orders can only be cancelled while the provider can still stop them
  const isCancelable = useCallback((order) => {
    const status = String(order?.status || '').toLowerCase();
    return ['pending', 'processing', 'in progress'].includes(status);
  }, []);

  const confirmCancelOrder = useCallback(async () => {
    const order = cancelTarget;
    if (!order) return;

    setCancelingStatus(prev => ({ ...prev, [order.id]: true }));

    try {
      const payload = await cancelOrders(order.id);
      const result = getCancelResult(payload, order.id);
      const refundAmount = Number(result?.refund_amount || 0);

      if (result?.status === 'canceled') {
        if (refundAmount > 0) {
          toast.success(`Order cancelled. ₵${refundAmount.toFixed(2)} refunded to your wallet.`);
        } else {
          toast.success(result?.message || 'Order cancelled');
        }
        setCancelTarget(null);
        fetchData();
      } else if (result?.status === 'cancel_requested') {
        toast.success(result?.message || 'Cancel requested — we will refund once the provider confirms.');
        setCancelTarget(null);
        fetchData();
      } else if (result?.status === 'rejected') {
        toast.error(result.message || 'The provider could not cancel this order');
        setCancelTarget(null);
      } else if (result?.status === 'skipped') {
        toast.info(result.message || 'This order can no longer be cancelled');
        setCancelTarget(null);
      } else {
        toast.error(result?.message || 'Unable to cancel this order right now');
        setCancelTarget(null);
      }
    } catch (error) {
      console.error(`Error cancelling order ${order.id}:`, error);
      const message = error.message || '';
      if (message.includes('Load failed') || message.includes('Failed to fetch') || message.includes('NetworkError')) {
        toast.error('Network connection issue. Please try again.');
      } else {
        toast.error(message || 'Unable to cancel this order right now');
      }
      setCancelTarget(null);
    } finally {
      setCancelingStatus(prev => ({ ...prev, [order.id]: false }));
    }
  }, [cancelTarget, fetchData]);

  // Periodic status checking (every 2 minutes, only when tab is visible and user has active orders)
  const hasActiveOrders = useMemo(() => {
    return orders.some(o => ['pending', 'processing', 'in progress'].includes(String(o.status || '').toLowerCase()));
  }, [orders]);

  // Auto-sync unfinalized orders in background when viewing Order History (2-minute cooldown)
  useEffect(() => {
    if (loading || !hasActiveOrders) return;

    const unfinalized = orders.filter(o => 
      ['pending', 'processing', 'in progress'].includes(String(o.status || '').toLowerCase()) &&
      !o.is_legacy_combo
    );

    if (unfinalized.length === 0) return;

    const lastCheckKey = 'order_history_last_auto_check';
    const lastCheck = Number(sessionStorage.getItem(lastCheckKey) || 0);
    if (Date.now() - lastCheck < 2 * 60 * 1000) {
      return;
    }
    sessionStorage.setItem(lastCheckKey, String(Date.now()));

    checkOrdersStatusBatch(unfinalized.slice(0, 25), {
      minIntervalMinutes: 2,
      onStatusUpdate: () => fetchData()
    }).then(res => {
      if (res && res.updated > 0) {
        fetchData();
      }
    }).catch(err => {
      console.warn('[OrderHistory] Auto-sync notice:', err.message);
    });
  }, [loading, hasActiveOrders, orders, fetchData]);

  useEffect(() => {
    if (loading || !hasActiveOrders) return;
    const interval = setInterval(() => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      
      const unfinalized = orders.filter(o => 
        ['pending', 'processing', 'in progress'].includes(String(o.status || '').toLowerCase()) &&
        !o.is_legacy_combo
      );

      if (unfinalized.length > 0) {
        checkOrdersStatusBatch(unfinalized.slice(0, 25), {
          minIntervalMinutes: 2,
          onStatusUpdate: () => fetchData()
        }).then(res => {
          if (res?.updated > 0) fetchData();
        }).catch(() => fetchData());
      } else {
        fetchData();
      }
    }, 120000);
    return () => clearInterval(interval);
  }, [loading, hasActiveOrders, orders, fetchData]);

  // Precision single-shot timer for auto-complete orders so status flips right when due
  useEffect(() => {
    if (loading) return undefined;
    const delayMs = getNextAutoCompleteDelayMs(orders);
    if (delayMs === null) return undefined;

    const timer = setTimeout(() => {
      const nowLimit = Date.now() + 1000;
      const dueOrders = orders.filter(
        (o) =>
          !o.is_legacy_combo &&
          ['pending', 'processing', 'in progress'].includes(String(o.status || '').toLowerCase()) &&
          o.auto_complete_at &&
          Date.parse(o.auto_complete_at) <= nowLimit
      );
      if (dueOrders.length > 0) {
        checkOrdersStatusBatch(dueOrders.slice(0, 25), {
          minIntervalMinutes: 0,
          onStatusUpdate: () => fetchData(),
        })
          .then((res) => {
            if (res?.updated > 0) fetchData();
          })
          .catch(() => fetchData());
      } else {
        fetchData();
      }
    }, delayMs);

    return () => clearTimeout(timer);
  }, [loading, orders, fetchData]);

  // Filter orders based on search and status
  const filteredOrders = useMemo(() => {
    return orders.filter(o => {
      const searchLower = orderSearch.toLowerCase();
      const serviceName = o.service_name || o.services?.name || '';
      
      const subOrdersMatch = o.sub_orders && o.sub_orders.some(s => 
        String(s.name || '').toLowerCase().includes(searchLower) ||
        String(s.order_id || '').toLowerCase().includes(searchLower)
      );

      const matchesSearch =
        !orderSearch ||
        serviceName.toLowerCase().includes(searchLower) ||
        (o.link && o.link.toLowerCase().includes(searchLower)) ||
        String(o.display_order_id || '').toLowerCase().includes(searchLower) ||
        subOrdersMatch;

      const matchesStatus = orderStatusFilter === 'all' || 
        (o.is_combo && o.sub_orders?.some(s => s.status === orderStatusFilter)) ||
        o.status === orderStatusFilter;

      return matchesSearch && matchesStatus;
    });
  }, [orders, orderSearch, orderStatusFilter]);

  // Pagination
  const totalOrdersPages = Math.ceil(filteredOrders.length / ordersPerPage);
  const startOrderIndex = (ordersPage - 1) * ordersPerPage;
  const endOrderIndex = startOrderIndex + ordersPerPage;
  const paginatedOrders = filteredOrders.slice(startOrderIndex, endOrderIndex);

  useEffect(() => {
    setOrdersPage(1);
  }, [orderStatusFilter, orderSearch]);

  return (
    <div className="min-h-screen bg-gray-50">
      <SEO
        title="Order History"
        description="View and manage your BoostUp GH orders"
        canonical="/orders"
        noindex={true}
      />
      <Navbar user={user} onLogout={onLogout} />

      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 pt-20 md:pt-6 pb-6 sm:pb-8">
        <div className="mb-6 sm:mb-8 animate-fadeIn">
          <h1 className="text-2xl sm:text-3xl lg:text-4xl font-bold text-gray-900 mb-2">Order History</h1>
          <p className="text-sm sm:text-base text-gray-600">Track all your single and combo orders with complete sub-order statuses</p>
        </div>

        {loading ? (
          <div className="text-center py-20">
            <div className="animate-spin rounded-full h-12 w-12 border-4 border-gray-200 border-t-indigo-600 mx-auto"></div>
            <p className="text-sm text-gray-600 mt-4">Loading orders...</p>
          </div>
        ) : (
          <div className="bg-white border border-gray-200 rounded-lg p-4 sm:p-6 shadow-sm animate-slideUp">
            {/* Search and Filter Section */}
            <div className="flex flex-col sm:flex-row gap-3 sm:gap-4 mb-6">
              <div className="relative flex-1">
                <Search className="absolute left-3 top-1/2 transform -translate-y-1/2 text-gray-400 w-4 h-4 pointer-events-none" />
                <Input
                  placeholder="Search by service, Order ID, or link..."
                  value={orderSearch}
                  onChange={(e) => setOrderSearch(e.target.value)}
                  className="pl-10 h-11 rounded-lg border-gray-300 focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500"
                />
              </div>
              <Select value={orderStatusFilter} onValueChange={setOrderStatusFilter}>
                <SelectTrigger className="w-full sm:w-48 h-11 rounded-lg border-gray-300 focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500">
                  <Filter className="w-4 h-4 mr-2" />
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All Status</SelectItem>
                  <SelectItem value="pending">Pending</SelectItem>
                  <SelectItem value="in progress">In Progress</SelectItem>
                  <SelectItem value="processing">Processing</SelectItem>
                  <SelectItem value="partial">Part Refunded</SelectItem>
                  <SelectItem value="completed">Completed</SelectItem>
                  <SelectItem value="canceled">Canceled</SelectItem>
                  <SelectItem value="refunds">Refunds</SelectItem>
                  <SelectItem value="submission_failed">Placement Failed</SelectItem>
                </SelectContent>
              </Select>
            </div>

            {filteredOrders.length === 0 ? (
              <div className="text-center py-12">
                <p className="text-gray-600 text-base sm:text-lg mb-2">
                  {orders.length === 0 ? 'No orders yet' : 'No orders match your filters'}
                </p>
                <p className="text-gray-500 text-sm">
                  {orders.length === 0 ? 'Your order history will appear here' : 'Try adjusting your search or filters'}
                </p>
              </div>
            ) : (
              <>
                {/* Orders Table */}
                <div className="overflow-x-auto -mx-4 sm:mx-0">
                  <div className="min-w-[1100px]">
                    {/* Header */}
                    <div className="bg-gray-50 border-b border-gray-200 sticky top-0 z-10">
                      <div className="grid grid-cols-[2fr_1.3fr_1.4fr_1fr_1fr_1.5fr_1.2fr_1fr] gap-4 p-4 font-semibold text-xs sm:text-sm text-gray-700">
                        <div className="text-center">Service</div>
                        <div className="text-center">Order ID(s)</div>
                        <div className="text-center">Link</div>
                        <div className="text-center">Quantity</div>
                        <div className="text-center">Cost</div>
                        <div className="text-center">Status</div>
                        <div className="text-center">Date</div>
                        <div className="text-center">Actions</div>
                      </div>
                    </div>

                    {/* Orders List */}
                    <div className="divide-y divide-gray-200">
                      {paginatedOrders.map((order) => {
                        const serviceName = order.service_name || order.promotion_packages?.name || order.services?.name || 'Service';
                        const isCombo = !!order.is_combo;

                        return (
                          <div
                            key={order.id}
                            data-testid={`order-item-${order.id}`}
                            className={`bg-white hover:bg-gray-50/80 transition-colors ${isCombo ? 'bg-indigo-50/10' : ''}`}
                          >
                            <div className="grid grid-cols-[2fr_1.3fr_1.4fr_1fr_1fr_1.5fr_1.2fr_1fr] gap-4 p-4 items-center">
                              {/* Service Name & Combo Badge */}
                              <div className="text-center flex flex-col items-center">
                                <div className="flex items-center justify-center gap-1.5 flex-wrap">
                                  <PlatformIcon 
                                    platform={order.platform || order.services?.platform} 
                                    serviceName={serviceName} 
                                    className="w-4 h-4 object-contain shrink-0" 
                                  />
                                  <p className="font-medium text-gray-900 text-sm">{serviceName}</p>
                                  
                                  {isCombo && (
                                    <span className="inline-flex items-center gap-1 px-1.5 py-0.5 bg-indigo-100 text-indigo-700 text-[10px] font-semibold rounded border border-indigo-200">
                                      <Layers className="w-2.5 h-2.5" />
                                      Combo
                                    </span>
                                  )}

                                  {order.is_reward && (
                                    <span className="inline-flex items-center gap-1 px-1.5 py-0.5 bg-blue-100 text-blue-700 text-xs font-medium rounded">
                                      <Gift className="w-3 h-3" />
                                    </span>
                                  )}
                                </div>
                              </div>

                              {/* Order ID(s) */}
                              <div className="text-center flex flex-col items-center gap-1.5">
                                <span className="font-mono font-semibold text-gray-900 text-xs sm:text-sm bg-gray-50 border border-gray-200 px-2 py-1 rounded">
                                  {order.display_order_id || order.order_number || 'N/A'}
                                </span>
                              </div>

                              {/* Link */}
                              <div className="text-center">
                                <p className="text-xs sm:text-sm text-gray-700 break-all line-clamp-2" title={order.link}>
                                  {order.link}
                                </p>
                              </div>

                              {/* Quantity */}
                              <div className="text-center flex flex-col items-center gap-1">
                                <p className="font-semibold text-gray-900 text-sm">
                                  {formatOrderQuantityDisplay(order, { includePlus: true })}
                                </p>
                                {hasVariableQuantityRange(order) && (
                                  <span className="text-[10px] font-medium px-1.5 py-0.5 rounded bg-purple-50 text-purple-700 border border-purple-200">
                                    Estimated Range
                                  </span>
                                )}
                              </div>

                              {/* Cost */}
                              <div className="text-center">
                                <p className="font-semibold text-gray-900 text-sm">₵{(order.total_cost || 0).toFixed(2)}</p>
                              </div>

                              {/* Status */}
                              <div className="flex items-center justify-center gap-1.5">
                                {CANCEL_ORDERS_ENABLED && order.cancel_requested_at && isCancelable(order) ? (
                                  <>
                                    <Clock className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                                    <span
                                      className="text-xs px-2.5 py-1 rounded border font-medium whitespace-nowrap bg-amber-100 text-amber-800 border-amber-200"
                                      title="Waiting for the provider to confirm the cancellation"
                                    >
                                      Cancel requested
                                    </span>
                                  </>
                                ) : (
                                  <>
                                    {getStatusIcon(order.status)}
                                    <span className={`text-xs px-2.5 py-1 rounded border font-medium capitalize whitespace-nowrap ${getStatusColor(order.status)}`}>
                                      {getStatusLabel(order)}
                                    </span>
                                  </>
                                )}
                              </div>

                              {/* Date */}
                              <div className="text-center">
                                <p className="text-xs sm:text-sm text-gray-700">{new Date(order.created_at).toLocaleDateString()}</p>
                                <p className="text-xs text-gray-500">{new Date(order.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</p>
                              </div>

                              {/* Actions */}
                              <div className="flex justify-center">
                                {CANCEL_ORDERS_ENABLED ? (
                                  <DropdownMenu>
                                    <DropdownMenuTrigger asChild>
                                      <Button
                                        size="sm"
                                        variant="outline"
                                        aria-label="Order actions"
                                        data-testid={`order-actions-${order.id}`}
                                        disabled={checkingStatus[order.id] || cancelingStatus[order.id]}
                                        className="h-8 w-8 p-0 focus:outline-none focus:ring-2 focus:ring-indigo-500"
                                      >
                                        {checkingStatus[order.id] || cancelingStatus[order.id] ? (
                                          <Loader className="w-3.5 h-3.5 animate-spin" />
                                        ) : (
                                          <MoreVertical className="w-4 h-4" />
                                        )}
                                      </Button>
                                    </DropdownMenuTrigger>
                                    <DropdownMenuContent align="end" className="w-48">
                                      <DropdownMenuItem
                                        onClick={() => checkOrderStatus(order)}
                                        disabled={!!checkingStatus[order.id]}
                                        className="cursor-pointer"
                                      >
                                        <RefreshCw className="w-3.5 h-3.5 mr-2" />
                                        Check order status
                                      </DropdownMenuItem>
                                      <DropdownMenuSeparator />
                                      <DropdownMenuItem
                                        onClick={() => setCancelTarget(order)}
                                        disabled={!isCancelable(order) || !!cancelingStatus[order.id] || !!order.cancel_requested_at}
                                        className="cursor-pointer text-red-600 focus:text-red-700"
                                      >
                                        <XCircle className="w-3.5 h-3.5 mr-2" />
                                        {order.cancel_requested_at ? 'Cancel requested' : 'Cancel order'}
                                      </DropdownMenuItem>
                                    </DropdownMenuContent>
                                  </DropdownMenu>
                                ) : (
                                  <Button
                                    size="sm"
                                    variant="outline"
                                    onClick={() => checkOrderStatus(order)}
                                    disabled={checkingStatus[order.id]}
                                    className="text-xs h-8 px-3 focus:outline-none focus:ring-2 focus:ring-indigo-500"
                                  >
                                    {checkingStatus[order.id] ? (
                                      <>
                                        <Loader className="w-3 h-3 mr-1 animate-spin" />
                                        Checking...
                                      </>
                                    ) : (
                                      <>
                                        <RefreshCw className="w-3 h-3 mr-1" />
                                        Check
                                      </>
                                    )}
                                  </Button>
                                )}
                              </div>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                </div>

                {/* Pagination */}
                {totalOrdersPages > 1 && (
                  <div className="flex flex-col sm:flex-row items-center justify-between gap-4 mt-6 pt-4 border-t border-gray-200">
                    <p className="text-xs sm:text-sm text-gray-600">
                      Showing {startOrderIndex + 1} to {Math.min(endOrderIndex, filteredOrders.length)} of {filteredOrders.length} orders
                    </p>
                    <div className="flex items-center gap-2">
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => setOrdersPage(prev => Math.max(1, prev - 1))}
                        disabled={ordersPage === 1}
                        className="h-9 px-3 focus:outline-none focus:ring-2 focus:ring-indigo-500 disabled:opacity-50"
                      >
                        <ChevronLeft className="w-4 h-4" />
                      </Button>
                      <div className="flex items-center gap-1">
                        {Array.from({ length: Math.min(5, totalOrdersPages) }, (_, i) => {
                          let pageNum;
                          if (totalOrdersPages <= 5) {
                            pageNum = i + 1;
                          } else if (ordersPage >= totalOrdersPages - 2) {
                            pageNum = totalOrdersPages - 4 + i;
                          } else if (ordersPage <= 3) {
                            pageNum = i + 1;
                          } else {
                            pageNum = ordersPage - 2 + i;
                          }

                          return (
                            <Button
                              key={pageNum}
                              variant={ordersPage === pageNum ? 'default' : 'outline'}
                              size="sm"
                              onClick={() => setOrdersPage(pageNum)}
                              className={`h-9 w-9 p-0 text-xs font-medium focus:outline-none focus:ring-2 focus:ring-indigo-500 ${
                                ordersPage === pageNum
                                  ? 'bg-indigo-600 text-white hover:bg-indigo-700'
                                  : 'text-gray-700 hover:bg-gray-100'
                              }`}
                            >
                              {pageNum}
                            </Button>
                          );
                        })}
                      </div>
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => setOrdersPage(prev => Math.min(totalOrdersPages, prev + 1))}
                        disabled={ordersPage === totalOrdersPages}
                        className="h-9 px-3 focus:outline-none focus:ring-2 focus:ring-indigo-500 disabled:opacity-50"
                      >
                        <ChevronRight className="w-4 h-4" />
                      </Button>
                    </div>
                  </div>
                )}
              </>
            )}
          </div>
        )}

        <AlertDialog
          open={CANCEL_ORDERS_ENABLED && !!cancelTarget}
          onOpenChange={(open) => {
            if (!open && !(cancelTarget && cancelingStatus[cancelTarget.id])) setCancelTarget(null);
          }}
        >
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>Cancel this order?</AlertDialogTitle>
              <AlertDialogDescription className="space-y-2">
                <span className="block">
                  {cancelTarget?.service_name || 'This order'}
                  {cancelTarget?.display_order_id ? ` (${cancelTarget.display_order_id})` : ''} will be cancelled at the provider.
                </span>
                {Number(cancelTarget?.total_cost || 0) > 0 && (
                  <span className="block font-medium text-gray-900">
                    ₵{Number(cancelTarget.total_cost).toFixed(2)} will be refunded once the provider confirms the cancellation.
                  </span>
                )}
                <span className="block text-xs text-gray-500">
                  The refund lands automatically once the provider confirms. This cannot be undone.
                </span>
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel disabled={!!(cancelTarget && cancelingStatus[cancelTarget.id])}>
                Keep order
              </AlertDialogCancel>
              <AlertDialogAction
                onClick={(event) => {
                  event.preventDefault();
                  confirmCancelOrder();
                }}
                disabled={!!(cancelTarget && cancelingStatus[cancelTarget.id])}
                className="bg-red-600 hover:bg-red-700 focus:ring-red-600"
              >
                {cancelTarget && cancelingStatus[cancelTarget.id] ? (
                  <>
                    <Loader className="w-4 h-4 mr-2 animate-spin" />
                    Cancelling...
                  </>
                ) : (
                  'Yes, cancel order'
                )}
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      </div>
    </div>
  );
};

export default OrderHistory;
