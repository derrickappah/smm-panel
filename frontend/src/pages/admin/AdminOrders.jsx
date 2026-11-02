import React, { memo, useState, useMemo, useCallback, useEffect, useRef } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useAdminOrders, useUpdateOrder, useReorderToSMMGen, useSafeRetryOrder } from '@/hooks/useAdminOrders';
import { useDebounce } from '@/hooks/useDebounce';
import VirtualizedList from '@/components/VirtualizedList';
import ResponsiveTable from '@/components/admin/ResponsiveTable';
import OrderErrorModal from '@/components/admin/OrderErrorModal';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Search, RefreshCw, Filter, AlertCircle, RotateCcw, Tag, CheckCircle2, AlertTriangle, Bug, Gift, Copy, Check, ExternalLink } from 'lucide-react';
import { processManualRefund } from '@/lib/refunds';
import { toast } from 'sonner';
import { supabase } from '@/lib/supabase';
import { checkOrdersStatusBatch } from '@/lib/orderStatusCheck';

import AdminComboOrdersView from '@/components/admin/AdminComboOrdersView';

const ITEMS_PER_PAGE = 50;
const VIRTUAL_SCROLL_THRESHOLD = 100;

// Provider order-id columns in priority order (mirrors the dispatch order used when placing orders)
const PROVIDER_ID_COLUMNS = [
  { key: 'dynamic_order_id', label: null },
  { key: 'smmraja_order_id', label: 'SMM Raja' },
  { key: 'smmtake_order_id', label: 'SMM Take' },
  { key: 'quickmedia_order_id', label: 'QuickMedia' },
  { key: 'tiksta_order_id', label: 'Tiksta' },
  { key: 'apiowner_order_id', label: 'ApiOwner' },
  { key: 'oldsmm_order_id', label: 'OldSMM' },
  { key: 'g1618_order_id', label: 'G1618' },
  { key: 'worldofsmm_order_id', label: 'WorldOfSMM' },
  { key: 'smmcost_order_id', label: 'SMMCost' },
  { key: 'jbsmmpanel_order_id', label: 'JBSMMPanel' },
  { key: 'smmgen_order_id', label: 'SMMGen' },
];

// Provider id fields on a service, used only to name the provider an order was *supposed* to go to
const SERVICE_PROVIDER_FIELDS = [
  ['smmraja_service_id', 'SMM Raja'],
  ['smmtake_service_id', 'SMM Take'],
  ['quickmedia_service_id', 'QuickMedia'],
  ['tiksta_service_id', 'Tiksta'],
  ['apiowner_service_id', 'ApiOwner'],
  ['oldsmm_service_id', 'OldSMM'],
  ['g1618_service_id', 'G1618'],
  ['worldofsmm_service_id', 'WorldOfSMM'],
  ['smmcost_service_id', 'SMMCost'],
  ['jbsmmpanel_service_id', 'JBSMMPanel'],
  ['smmgen_service_id', 'SMMGen'],
];

const PROVIDER_LABELS = {
  dynamic: 'Dynamic',
  smmraja: 'SMM Raja',
  smmtake: 'SMM Take',
  quickmedia: 'QuickMedia',
  tiksta: 'Tiksta',
  apiowner: 'ApiOwner',
  oldsmm: 'OldSMM',
  g1618: 'G1618',
  worldofsmm: 'WorldOfSMM',
  smmcost: 'SMMCost',
  smmcostnewone: 'SMMCost',
  jbsmmpanel: 'JBSMMPanel',
  smmgen: 'SMMGen',
  tiktok_motion: 'PC Automation',
};

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// A DB trigger pre-fills orders.smmgen_order_id with the order's OWN UUID, so that UUID is a
// placeholder and must never be rendered as if it were an SMMGen provider id.
const isPlaceholderId = (order, value) => {
  if (value === null || value === undefined) return true;
  const text = String(value).trim();
  if (text === '' || text === '0') return true;
  return UUID_RE.test(text) && text === String(order?.id);
};

const isNotPlacedId = (value) => String(value || '').toLowerCase().includes('not placed');

// Orders with no provider id can still be fulfilled by hand (Telegram workers / PC automation).
const isManualRouted = (order) => {
  if (!order) return false;
  if (order.dynamic_provider === 'tiktok_motion') return true;
  if (String(order.comments || '').trim()) return true;
  const service = order.services || {};
  if (service.send_to_telegram) return true;
  const haystack = `${service.service_type || ''} ${service.name || ''} ${order.service_name || ''}`.toLowerCase();
  return haystack.includes('comment');
};

const providerLabel = (provider) => PROVIDER_LABELS[String(provider || '').toLowerCase()] || provider || 'Provider';

const getExpectedProviderLabel = (order) => {
  const source = order?.services || order?.promotion_packages || {};
  const hit = SERVICE_PROVIDER_FIELDS.find(([key]) => {
    const value = source[key];
    return value !== null && value !== undefined && String(value).trim() !== '' && String(value).trim() !== '0';
  });
  return hit ? hit[1] : null;
};

/**
 * Resolve the provider this order was really placed to.
 * Split/combo dispatches only record their real provider id inside component_provider_order_ids,
 * so those are used as a fallback when the top-level column is empty.
 */
const resolveProviderOrder = (order) => {
  const components = Array.isArray(order?.component_provider_order_ids) ? order.component_provider_order_ids.filter(Boolean) : [];
  const candidates = [];

  for (const column of PROVIDER_ID_COLUMNS) {
    const value = order?.[column.key];
    if (isPlaceholderId(order, value)) continue;
    candidates.push({
      label: column.label || providerLabel(order?.dynamic_provider || 'dynamic'),
      value,
    });
  }

  for (const component of components) {
    if (!component.provider_order_id || isPlaceholderId(order, component.provider_order_id)) continue;
    const alreadyListed = candidates.some((c) => String(c.value) === String(component.provider_order_id));
    if (!alreadyListed) candidates.push({ label: providerLabel(component.provider), value: component.provider_order_id });
  }

  const placed = candidates.find((c) => !isNotPlacedId(c.value)) || null;
  if (placed) return { placed, failed: null, manual: false };

  const notPlaced = candidates.find((c) => isNotPlacedId(c.value)) || null;
  if (notPlaced) return { placed: null, failed: notPlaced, manual: false };

  const failedComponent = components.find((c) => c.status === 'failed' || c.status === 'error');
  if (failedComponent) {
    return { placed: null, failed: { label: providerLabel(failedComponent.provider), value: null }, manual: false };
  }

  return {
    placed: null,
    failed: null,
    manual: isManualRouted(order),
  };
};

const AdminOrders = memo(({ onRefresh, refreshing = false }) => {
  const [activeTab, setActiveTab] = useState('standard');
  const [searchTerm, setSearchTerm] = useState(() => {
    const params = new URLSearchParams(window.location.search);
    return params.get('search') || '';
  });
  const [searchType, setSearchType] = useState('all');
  const [statusFilter, setStatusFilter] = useState('all');
  const [dateFilter, setDateFilter] = useState('');
  const [errorModalOrder, setErrorModalOrder] = useState(null);
  const [page, setPage] = useState(1);
  const [isCheckingStatus, setIsCheckingStatus] = useState(false);
  const [hasAutoChecked, setHasAutoChecked] = useState(false);
  const [copiedLink, setCopiedLink] = useState(null);
  const autoCheckTimerRef = useRef(null);

  const debouncedSearch = useDebounce(searchTerm, 150);

  const queryClient = useQueryClient();

  const handleCopyLink = useCallback((link) => {
    if (!link) return;
    navigator.clipboard.writeText(link);
    setCopiedLink(link);
    toast.success('Copied link to clipboard');
    setTimeout(() => setCopiedLink(null), 2000);
  }, []);

  // Reset page to 1 when filters change (but not on initial render)
  useEffect(() => {
    // Only reset if we're not on page 1 already to avoid unnecessary re-renders
    if (page !== 1) {
      setPage(1);
    }
  }, [debouncedSearch, searchType, statusFilter, dateFilter]);

  // Reset searchType to 'all' when search input is cleared
  // Use a ref to track if this is the initial render
  const isInitialMount = useRef(true);
  useEffect(() => {
    if (isInitialMount.current) {
      isInitialMount.current = false;
      return;
    }

    if (!searchTerm.trim() && searchType !== 'all') {
      setSearchType('all');
    }
  }, [searchTerm, searchType]);

  const {
    data,
    isLoading,
    isFetching,
    refetch
  } = useAdminOrders({
    enabled: true,
    useInfinite: false, // Use regular query for server-side pagination
    checkSMMGenStatus: false, // Disable by default for better performance - can be enabled later if needed
    searchTerm: debouncedSearch,
    searchType: searchType,
    statusFilter: statusFilter,
    dateFilter: dateFilter,
    page: page // Pass current page
  });

  const updateOrderMutation = useUpdateOrder();
  const reorderMutation = useReorderToSMMGen();
  const safeRetryMutation = useSafeRetryOrder();

  // Fetch all pending/processing/in-progress orders from database
  const fetchPendingOrders = useCallback(async () => {
    try {
      console.log('[AdminOrders] Fetching pending orders for status check...');
      const { data, error } = await supabase
        .from('orders')
        .select('id, user_id, service_id, promotion_package_id, link, quantity, total_cost, status, smmgen_order_id, smmcost_order_id, jbsmmpanel_order_id, worldofsmm_order_id, g1618_order_id, oldsmm_order_id, apiowner_order_id, tiksta_order_id, smmraja_order_id, smmtake_order_id, quickmedia_order_id, dynamic_provider, dynamic_order_id, component_provider_order_ids, created_at, completed_at, refund_status, last_status_check, is_reward, services(name, platform, service_type, smmgen_service_id, smmcost_service_id, jbsmmpanel_service_id, worldofsmm_service_id, g1618_service_id, oldsmm_service_id, apiowner_service_id, tiksta_service_id, smmraja_service_id, smmtake_service_id, quickmedia_service_id, is_combo), promotion_packages(name, platform, service_type, smmgen_service_id, oldsmm_service_id, apiowner_service_id, tiksta_service_id, smmraja_service_id, smmtake_service_id, quickmedia_service_id, is_combo), profiles(name, email, phone_number)')
        .in('status', ['pending', 'processing', 'in progress'])
        .not('status', 'eq', 'completed')
        .not('status', 'eq', 'refunded')
        .order('created_at', { ascending: false })
        .limit(200);

      if (error) {
        console.error('[AdminOrders] Error fetching pending orders:', error);
        throw error;
      }

      const orders = data || [];
      const jbsmmpanelOrders = orders.filter(o => o.jbsmmpanel_order_id);

      console.log('[AdminOrders] Fetched pending orders:', {
        total: orders.length,
        jbsmmpanelOrders: jbsmmpanelOrders.length,
        jbsmmpanelOrderDetails: jbsmmpanelOrders.map(o => ({
          id: o.id,
          jbsmmpanel_order_id: o.jbsmmpanel_order_id,
          status: o.status,
          last_status_check: o.last_status_check
        }))
      });

      return orders;
    } catch (error) {
      console.error('[AdminOrders] Failed to fetch pending orders:', error);
      return [];
    }
  }, []);

  // Handle checking pending orders status from panels
  const handleCheckPendingOrders = useCallback(async (arg = true) => {
    const isManual = arg !== false;
    console.log('[AdminOrders] ===== handleCheckPendingOrders CALLED =====', {
      isCheckingStatus,
      isManual,
      timestamp: new Date().toISOString()
    });

    if (isCheckingStatus) {
      console.log('[AdminOrders] Status check already in progress, skipping');
      return; // Prevent multiple simultaneous checks
    }

    console.log('[AdminOrders] Setting isCheckingStatus to true...');
    setIsCheckingStatus(true);
    console.log('[AdminOrders] Starting status check...');

    try {
      // Fetch all pending/processing/in-progress orders
      const pendingOrders = await fetchPendingOrders();
      console.log('[AdminOrders] Fetched pending orders:', pendingOrders.length);

      if (pendingOrders.length === 0) {
        console.log('[AdminOrders] No pending orders to check');
        if (isManual) toast.info('No pending orders to check');
        setIsCheckingStatus(false);
        return;
      }

      // Debounce query invalidations to avoid too frequent updates
      let invalidationTimeout = null;
      const debouncedInvalidation = () => {
        if (invalidationTimeout) {
          clearTimeout(invalidationTimeout);
        }
        invalidationTimeout = setTimeout(() => {
          queryClient.invalidateQueries({ queryKey: ['admin', 'orders'] });
        }, 500); // Debounce to 500ms
      };

      // Check orders status with high concurrency
      console.log('[AdminOrders] Calling checkOrdersStatusBatch with:', {
        orderCount: pendingOrders.length,
        jbsmmpanelOrders: pendingOrders.filter(o => o.jbsmmpanel_order_id).length,
        orderIds: pendingOrders.map(o => o.id),
        jbsmmpanelOrderIds: pendingOrders.filter(o => o.jbsmmpanel_order_id).map(o => ({
          orderId: o.id,
          jbsmmpanel_order_id: o.jbsmmpanel_order_id,
          status: o.status
        }))
      });

      const result = await checkOrdersStatusBatch(pendingOrders, {
        concurrency: 12, // High concurrency (10-15 range)
        minIntervalMinutes: isManual ? 0 : 5, // Respect 5-min cooldown for automatic mount checks
        useServerSideBulkCheck: true, // Use more reliable server-side checks
        onStatusUpdate: (orderId, newStatus, oldStatus) => {
          console.log('[AdminOrders] Status updated:', { orderId, newStatus, oldStatus });
          // Real-time UI updates via debounced query invalidation
          debouncedInvalidation();
        },
        onProgress: (checked, total) => {
          // Progress callback if needed in future
          console.log(`[AdminOrders] Status check progress: ${checked}/${total}`);
        }
      });

      console.log('[AdminOrders] Status check result:', result);

      // Clear any pending invalidation and do final refresh
      if (invalidationTimeout) {
        clearTimeout(invalidationTimeout);
      }
      if (result.updated > 0 || isManual) {
        queryClient.invalidateQueries({ queryKey: ['admin', 'orders'] });
        queryClient.invalidateQueries({ queryKey: ['admin', 'stats'] });
      }

      // Show summary toast notification
      const errorCount = result.errors?.length || 0;
      if (errorCount > 0) {
        toast.warning(
          `Status check complete: Checked ${result.checked} orders, updated ${result.updated}, ${errorCount} errors`,
          { duration: 5000 }
        );
      } else if (isManual || result.updated > 0) {
        toast.success(
          `Status check complete: Checked ${result.checked} orders, updated ${result.updated}`,
          { duration: 4000 }
        );
      }

      // Refresh parent component if callback provided
      if (onRefresh && (result.updated > 0 || isManual)) {
        onRefresh();
      }
    } catch (error) {
      console.error('[AdminOrders] ===== ERROR checking pending orders =====', {
        error,
        errorMessage: error.message,
        errorStack: error.stack,
        errorName: error.name
      });
      toast.error('Failed to check pending orders: ' + (error.message || 'Unknown error'));
    } finally {
      console.log('[AdminOrders] Status check complete, setting isCheckingStatus to false');
      setIsCheckingStatus(false);
    }
  }, [isCheckingStatus, fetchPendingOrders, queryClient, onRefresh]);

  // Auto-trigger status check on component mount (with 5-minute session cooldown across tab switches)
  useEffect(() => {
    console.log('[AdminOrders] Auto-check effect:', { hasAutoChecked, isLoading, timerExists: !!autoCheckTimerRef.current });

    // Only set up timer if we haven't checked yet and data is loaded
    if (!hasAutoChecked && !isLoading && !autoCheckTimerRef.current) {
      const lastAutoCheck = Number(sessionStorage.getItem('admin_orders_auto_check') || 0);
      if (Date.now() - lastAutoCheck < 5 * 60 * 1000) {
        setHasAutoChecked(true);
        return;
      }

      console.log('[AdminOrders] Auto-triggering status check...');

      // Run in background after a short delay to let page load
      autoCheckTimerRef.current = setTimeout(() => {
        // Mark as checked BEFORE calling to prevent re-triggering
        setHasAutoChecked(true);
        sessionStorage.setItem('admin_orders_auto_check', String(Date.now()));
        autoCheckTimerRef.current = null;

        if (typeof handleCheckPendingOrders === 'function') {
          try {
            const result = handleCheckPendingOrders(false);
            if (result && typeof result.then === 'function') {
              result.then(
                (res) => console.log('[AdminOrders] handleCheckPendingOrders promise resolved:', res),
                (err) => console.error('[AdminOrders] handleCheckPendingOrders promise rejected:', err)
              );
            }
          } catch (error) {
            console.error('[AdminOrders] Error calling handleCheckPendingOrders from timer:', error);
          }
        } else {
          console.error('[AdminOrders] handleCheckPendingOrders is not a function!');
        }
      }, 500); // Reduced from 1000ms to 500ms

      console.log('[AdminOrders] Timer set with ID:', autoCheckTimerRef.current, 'will fire in 500ms');
    }

    // Cleanup: only clear timer if component unmounts
    return () => {
      if (autoCheckTimerRef.current) {
        console.log('[AdminOrders] Cleaning up auto-check timer on unmount:', autoCheckTimerRef.current);
        clearTimeout(autoCheckTimerRef.current);
        autoCheckTimerRef.current = null;
      }
    };
  }, [hasAutoChecked, isLoading, handleCheckPendingOrders]);

  // Get orders from current page (regular query returns { data: [...], total: ... })
  const paginatedOrders = useMemo(() => {
    return data?.data || [];
  }, [data]);

  // Remember the last total the server reported so a response that omits the count cannot
  // collapse the pager back to a single page.
  const lastKnownTotalRef = useRef(0);
  useEffect(() => {
    lastKnownTotalRef.current = 0;
  }, [debouncedSearch, searchType, statusFilter, dateFilter]);

  // Get total count from server response
  const totalCount = useMemo(() => {
    const serverTotal = data?.total;
    if (typeof serverTotal === 'number' && serverTotal > 0) {
      lastKnownTotalRef.current = serverTotal;
      return serverTotal;
    }
    return lastKnownTotalRef.current || serverTotal || 0;
  }, [data]);

  // Calculate total pages from server-provided total count (never below 1 so the pager stays usable)
  const totalPages = Math.max(1, Math.ceil(totalCount / ITEMS_PER_PAGE));
  const displayTotal = totalCount;

  const handleOrderStatusUpdate = useCallback(async (orderId, newStatus) => {
    try {
      await updateOrderMutation.mutateAsync({
        orderId,
        updates: { status: newStatus }
      });
      if (onRefresh) onRefresh();
    } catch (error) {
      console.error('Failed to update order:', error);
    }
  }, [updateOrderMutation, onRefresh]);

  const handleRefundOrder = useCallback(async (order) => {
    if (!confirm('Are you sure you want to refund this order?')) return;

    // Validate order has required fields
    if (!order.user_id) {
      console.error('Order missing user_id:', order);
      toast.error('Order is missing user information. Cannot process refund.');
      return;
    }

    // Cancel any outgoing refetches to avoid overwriting optimistic update
    await queryClient.cancelQueries({ queryKey: ['admin', 'orders'] });

    // Snapshot the previous value for rollback
    const previousQueries = queryClient.getQueriesData({ queryKey: ['admin', 'orders'] });
    const previousData = new Map(previousQueries);

    // Optimistically update the order in cache immediately
    queryClient.setQueriesData({ queryKey: ['admin', 'orders'] }, (oldData) => {
      if (!oldData) return oldData;

      // Handle infinite query structure (has pages)
      if (oldData.pages) {
        return {
          ...oldData,
          pages: oldData.pages.map((page) => {
            if (!page || !page.data) return page;

            const updatedData = page.data.map((o) => {
              if (o.id === order.id) {
                return {
                  ...o,
                  status: 'refunded',
                  refund_status: 'succeeded'
                };
              }
              return o;
            });

            return {
              ...page,
              data: updatedData,
            };
          }),
        };
      }

      // Handle regular query structure (array of orders)
      if (Array.isArray(oldData)) {
        return oldData.map((o) => {
          if (o.id === order.id) {
            return {
              ...o,
              status: 'refunded',
              refund_status: 'succeeded'
            };
          }
          return o;
        });
      }

      // Handle query with data property
      if (oldData.data) {
        if (Array.isArray(oldData.data)) {
          return {
            ...oldData,
            data: oldData.data.map((o) => {
              if (o.id === order.id) {
                return {
                  ...o,
                  status: 'refunded',
                  refund_status: 'succeeded'
                };
              }
              return o;
            }),
          };
        }
      }

      return oldData;
    });

    try {
      // Process the refund
      const result = await processManualRefund(order);

      if (result.success) {
        toast.success('Refund processed successfully');
        // Invalidate queries to ensure data consistency (refetch in background)
        queryClient.invalidateQueries({ queryKey: ['admin', 'orders'] });
        queryClient.invalidateQueries({ queryKey: ['admin', 'stats'] });
        queryClient.invalidateQueries({ queryKey: ['admin', 'users'] });
        // Refetch to ensure UI is updated with latest data
        await refetch();
        if (onRefresh) onRefresh();
      } else {
        // Rollback optimistic update on error
        previousData.forEach(([queryKey, data]) => {
          queryClient.setQueryData(queryKey, data);
        });
        toast.error(result.error || 'Failed to process refund');
      }
    } catch (error) {
      // Rollback optimistic update on error
      previousData.forEach(([queryKey, data]) => {
        queryClient.setQueryData(queryKey, data);
      });
      console.error('Refund error:', error);
      toast.error(error.message || 'Failed to process refund');
    }
  }, [onRefresh, queryClient, refetch]);

  const handleReorderToSMMGen = useCallback(async (order) => {
    if (!order.services?.smmgen_service_id) {
      toast.error('Service does not have SMMGen service ID configured.');
      return;
    }

    const serviceName = order.promotion_package_id
      ? order.promotion_packages?.name || 'Package'
      : order.services?.name || 'N/A';
    if (!confirm(`Are you sure you want to send this order to SMMGen?\n\nService: ${serviceName}\nLink: ${order.link}\nQuantity: ${order.quantity}`)) {
      return;
    }

    try {
      await reorderMutation.mutateAsync(order.id);
      if (onRefresh) onRefresh();
    } catch (error) {
      // Error is already handled by the mutation's onError
      console.error('Failed to reorder to SMMGen:', error);
    }
  }, [reorderMutation, onRefresh]);

  const renderTableHeader = useCallback(() => (
    <div className="grid grid-cols-12 gap-4 p-4 font-semibold text-sm min-w-[1500px]">
      <div className="col-span-1.5 min-w-[120px]">Status</div>
      <div className="col-span-1 min-w-[100px]">Order No</div>
      <div className="col-span-1 min-w-[100px]">Panel ID</div>
      <div className="col-span-1 min-w-[80px]">Quantity</div>
      <div className="col-span-1.5 min-w-[130px]">Time</div>
      <div className="col-span-2 min-w-[180px]">User</div>
      <div className="col-span-1.5 min-w-[150px]">Service</div>
      <div className="col-span-1 min-w-[80px]">Cost</div>
      <div className="col-span-2 min-w-[200px]">Link</div>
      <div className="col-span-1 min-w-[120px]">Actions</div>
    </div>
  ), []);

  const renderTableRow = useCallback((order, index) => {
    const isComboOrder = !!(order.is_combo || order.combo_id || order.combo_name || order.services?.is_combo || order.promotion_packages?.is_combo || (order.component_provider_order_ids && order.component_provider_order_ids.length > 1));
    return (
      <div className="grid grid-cols-12 gap-4 p-4 items-start bg-white hover:bg-gray-50 transition-colors min-h-[100px]">
        <div className="col-span-1.5 flex flex-col gap-1">
          <span className={`px-3 py-1.5 rounded-full text-xs font-medium flex items-center gap-1.5 w-fit ${order.status === 'completed' ? 'bg-green-100 text-green-700' :
            order.status === 'processing' || order.status === 'in progress' ? 'bg-blue-100 text-blue-700' :
              order.status === 'partial' ? 'bg-orange-100 text-orange-700' :
                order.status === 'canceled' || order.status === 'cancelled' ? 'bg-red-100 text-red-700' :
                  order.status === 'refunds' ? 'bg-purple-100 text-purple-700' :
                    order.status === 'refunded' ? 'bg-gray-100 text-gray-700' :
                      order.status === 'submission_failed' ? 'bg-red-50 text-red-600 border border-red-100' :
                        'bg-yellow-100 text-yellow-700'
            }`}>
            {order.status === 'refunded' ? 'already refunded' : (order.status || 'pending')}
          </span>
          {order.refund_status && (
            <p className="text-xs text-gray-500 mt-1">Refund: {order.refund_status}</p>
          )}
        </div>
        <div className="col-span-1">
          {(() => {
            if (isComboOrder && order.component_provider_order_ids && Array.isArray(order.component_provider_order_ids)) {
              const failedCount = order.component_provider_order_ids.filter(c => !c.provider_order_id || ['failed', 'error'].includes(c.status)).length;
              if (failedCount > 0) {
                return (
                  <div className="flex items-center gap-1">
                    <AlertCircle className="w-4 h-4 text-red-500" />
                    <p className="text-xs text-red-600 font-medium">{failedCount} Failed</p>
                  </div>
                );
              }
              return (
                <div className="flex items-center gap-1">
                  <CheckCircle2 className="w-4 h-4 text-green-500" />
                  <p className="text-xs text-green-600 font-medium">All Placed</p>
                </div>
              );
            }

            // Real provider id: top-level provider columns first, then split/combo component ids
            const providerOrder = resolveProviderOrder(order);
            if (providerOrder.placed) {
              return (
                <p className="font-medium text-gray-900 text-sm">
                  Order No: {providerOrder.placed.value}
                  <span className="ml-1 text-[10px] text-indigo-600 font-semibold uppercase">{providerOrder.placed.label}</span>
                </p>
              );
            }

            // Get service info to check if it has panel IDs
            const serviceHasSmmcost = order.services?.smmcost_service_id && order.services.smmcost_service_id > 0;
            const serviceHasSmmgen = order.services?.smmgen_service_id;
            const serviceHasJbsmmpanel = order.services?.jbsmmpanel_service_id && order.services.jbsmmpanel_service_id > 0;
            const serviceHasWorldofsmm = order.services?.worldofsmm_service_id;
            const serviceHasG1618 = order.services?.g1618_service_id;
            const serviceHasOldsmm = order.services?.oldsmm_service_id;
            const serviceHasApiowner = order.services?.apiowner_service_id;
            const serviceHasTiksta = order.services?.tiksta_service_id;
            const serviceHasSmmraja = order.services?.smmraja_service_id;
            const serviceHasSmmtake = order.services?.smmtake_service_id;
            const serviceHasQuickmedia = order.services?.quickmedia_service_id;

            // Prioritize: Dynamic Provider > SMM Raja > SMM Take > QuickMedia > Tiksta > ApiOwner > OldSMM > G1618 > WorldOfSMM > SMMCost > JB SMM Panel > SMMGen
            const hasDynamic = order.dynamic_order_id && !String(order.dynamic_order_id).toLowerCase().includes("not placed");
            const hasSmmraja = order.smmraja_order_id && order.smmraja_order_id !== "order not placed at smmraja";
            const hasSmmtake = order.smmtake_order_id && order.smmtake_order_id !== "order not placed at smmtake";
            const hasQuickmedia = order.quickmedia_order_id && order.quickmedia_order_id !== "order not placed at quickmedia";
            const hasTiksta = order.tiksta_order_id && order.tiksta_order_id !== "order not placed at tiksta";
            const hasApiowner = order.apiowner_order_id && order.apiowner_order_id !== "order not placed at apiowner";
            const hasOldsmm = order.oldsmm_order_id && order.oldsmm_order_id !== "order not placed at oldsmm";
            const hasG1618 = order.g1618_order_id && order.g1618_order_id !== "order not placed at g1618";
            const hasWorldofsmm = order.worldofsmm_order_id && order.worldofsmm_order_id !== "order not placed at worldofsmm";
            const hasSmmcost = order.smmcost_order_id && order.smmcost_order_id > 0;
            const hasJbsmmpanel = order.jbsmmpanel_order_id && String(order.jbsmmpanel_order_id).toLowerCase() !== "order not placed at jbsmmpanel";
            const hasSmmgen = order.smmgen_order_id && !isPlaceholderId(order, order.smmgen_order_id) && order.smmgen_order_id !== "order not placed at smm gen";

            if (hasDynamic) {
              return (
                <div>
                  <p className="font-medium text-gray-900 text-sm">{order.dynamic_order_id}</p>
                  <p className="text-[10px] text-indigo-600 font-semibold uppercase">{order.dynamic_provider || 'Dynamic'}</p>
                </div>
              );
            } else if (hasSmmraja) {
              return <p className="font-medium text-gray-900 text-sm">{order.smmraja_order_id}</p>;
            } else if (hasSmmtake) {
              return <p className="font-medium text-gray-900 text-sm">{order.smmtake_order_id}</p>;
            } else if (hasQuickmedia) {
              return <p className="font-medium text-gray-900 text-sm">{order.quickmedia_order_id}</p>;
            } else if (hasTiksta) {
              return <p className="font-medium text-gray-900 text-sm">{order.tiksta_order_id}</p>;
            } else if (hasApiowner) {
              return <p className="font-medium text-gray-900 text-sm">{order.apiowner_order_id}</p>;
            } else if (hasOldsmm) {
              // OldSMM order ID exists and is valid
              return <p className="font-medium text-gray-900 text-sm">{order.oldsmm_order_id}</p>;
            } else if (hasG1618) {
              // G1618 order ID exists and is valid
              return <p className="font-medium text-gray-900 text-sm">{order.g1618_order_id}</p>;
            } else if (hasWorldofsmm) {
              // World of SMM order ID exists and is valid
              return <p className="font-medium text-gray-900 text-sm">{order.worldofsmm_order_id}</p>;
            } else if (hasSmmcost) {
              // SMMCost order ID exists and is valid
              return <p className="font-medium text-gray-900 text-sm">{order.smmcost_order_id}</p>;
            } else if (hasJbsmmpanel) {
              // JB SMM Panel order ID exists and is valid
              return <p className="font-medium text-gray-900 text-sm">{order.jbsmmpanel_order_id}</p>;
            } else if (hasSmmgen) {
              // SMMGen order ID exists and is valid
              return <p className="font-medium text-gray-900 text-sm">{order.smmgen_order_id}</p>;
            } else if (order.smmgen_order_id === "order not placed at smm gen") {
              // Order failed at SMMGen
              return (
                <div className="flex items-center gap-1">
                  <AlertCircle className="w-4 h-4 text-red-500" />
                  <p className="text-xs text-red-600 italic font-medium">Order not placed at SMMGen</p>
                </div>
              );
            } else if (String(order.jbsmmpanel_order_id || '').toLowerCase() === "order not placed at jbsmmpanel") {
              // Order failed at JB SMM Panel
              return (
                <div className="flex items-center gap-1">
                  <AlertCircle className="w-4 h-4 text-red-500" />
                  <p className="text-xs text-red-600 italic font-medium">Order not placed at JBSMMPanel</p>
                </div>
              );
            } else if (serviceHasSmmcost && !hasSmmcost) {
              // Service has SMMCost ID but order doesn't - order failed at SMMCost
              return (
                <div className="flex items-center gap-1">
                  <AlertCircle className="w-4 h-4 text-red-500" />
                  <p className="text-xs text-red-600 italic font-medium">Order not placed at SMMCost</p>
                </div>
              );
            } else if (order.worldofsmm_order_id === "order not placed at worldofsmm") {
              // Order failed at World of SMM
              return (
                <div className="flex items-center gap-1">
                  <AlertCircle className="w-4 h-4 text-red-500" />
                  <p className="text-xs text-red-600 italic font-medium">Order not placed at WorldOfSMM</p>
                </div>
              );
            } else if (serviceHasWorldofsmm && !hasWorldofsmm) {
              // Service has World of SMM ID but order doesn't - order failed at World of SMM
              return (
                <div className="flex items-center gap-1">
                  <AlertCircle className="w-4 h-4 text-red-500" />
                  <p className="text-xs text-red-600 italic font-medium">Order not placed at WorldOfSMM</p>
                </div>
              );
            } else if (order.quickmedia_order_id === "order not placed at quickmedia" || String(order.quickmedia_order_id || '').toLowerCase() === "order not placed at quickmedia") {
              return (
                <div className="flex items-center gap-1">
                  <AlertCircle className="w-4 h-4 text-red-500" />
                  <p className="text-xs text-red-600 italic font-medium">Order not placed at QuickMedia</p>
                </div>
              );
            } else if (serviceHasQuickmedia && !hasQuickmedia) {
              return (
                <div className="flex items-center gap-1">
                  <AlertCircle className="w-4 h-4 text-red-500" />
                  <p className="text-xs text-red-600 italic font-medium">Order not placed at QuickMedia</p>
                </div>
              );
            } else if (resolveProviderOrder(order).manual) {
              return (
                <div className="flex items-center gap-1">
                  <CheckCircle2 className="w-4 h-4 text-indigo-500" />
                  <p className="text-xs text-indigo-600 italic font-medium">Manual fulfillment</p>
                </div>
              );
            } else if (order.is_reward) {
              return (
                <div className="flex items-center gap-1">
                  <CheckCircle2 className="w-4 h-4 text-blue-500" />
                  <p className="text-xs text-blue-600 italic font-medium">Processed Reward</p>
                </div>
              );
            } else if (order.smmcost_order_id === null && order.jbsmmpanel_order_id === null && order.smmgen_order_id === null && order.worldofsmm_order_id === null && order.g1618_order_id === null && order.oldsmm_order_id === null && order.apiowner_order_id === null && order.tiksta_order_id === null && order.smmraja_order_id === null && order.smmtake_order_id === null && order.quickmedia_order_id === null && order.dynamic_order_id === null) {
              // No order IDs at all
              return (
                <div className="flex items-center gap-1">
                  <AlertCircle className="w-4 h-4 text-orange-500" />
                  <p className="text-xs text-orange-600 italic font-medium">Not sent</p>
                </div>
              );
            } else {
              // Fallback - shouldn't reach here
              return (
                <div className="flex items-center gap-1">
                  <AlertCircle className="w-4 h-4 text-orange-500" />
                  <p className="text-xs text-orange-600 italic font-medium">Not sent</p>
                </div>
              );
            }
          })()}
        </div>
        <div className="col-span-1">
          <div className="flex flex-col gap-1">
            {isComboOrder && order.component_provider_order_ids && Array.isArray(order.component_provider_order_ids) ? (
              <div className="space-y-1 p-1 bg-yellow-50/50 rounded border border-yellow-100/50 w-full">
                <p className="text-[9px] font-bold text-yellow-800 uppercase tracking-wider">Components:</p>
                {order.component_provider_order_ids.map((comp, idx) => (
                  <div key={idx} className="text-[10px] text-gray-700 flex flex-col border-b border-yellow-100 last:border-0 pb-0.5 last:pb-0">
                    <span className="font-medium text-gray-900 capitalize text-[9px]">{comp.provider}:</span>
                    <span className="font-mono text-[9px] truncate max-w-[100px]" title={comp.provider_order_id || 'Failed'}>
                      {comp.provider_order_id || 'Failed'}
                    </span>
                  </div>
                ))}
              </div>
            ) : (
              // Show ONLY the single provider this order was actually placed to (priority order matches the Order No column)
              (() => {
                const { placed, failed, manual } = resolveProviderOrder(order);
                if (placed) {
                  return (
                    <div className="flex items-center gap-1.5 min-w-[120px]">
                      <span className="text-xs text-gray-500 whitespace-nowrap">{placed.label}:</span>
                      <span className="text-xs font-mono bg-gray-50 px-1.5 py-0.5 rounded border border-gray-100">{placed.value}</span>
                    </div>
                  );
                }

                if (failed) {
                  return (
                    <div className="flex items-center gap-1.5 min-w-[120px]">
                      <span className="text-xs text-gray-500 whitespace-nowrap">{failed.label || getExpectedProviderLabel(order) || 'Provider'}:</span>
                      <span className="text-xs text-red-500 font-medium whitespace-normal">Not Placed</span>
                    </div>
                  );
                }

                if (order.is_reward) {
                  return (
                    <div className="flex items-center gap-1 min-w-[120px]">
                      <CheckCircle2 className="w-4 h-4 text-blue-500" />
                      <span className="text-xs text-blue-600 italic font-medium">Processed Reward</span>
                    </div>
                  );
                }

                if (manual) {
                  return (
                    <div className="flex items-center gap-1 min-w-[120px]">
                      <CheckCircle2 className="w-4 h-4 text-indigo-500" />
                      <span className="text-xs text-indigo-600 italic font-medium">Manual fulfillment</span>
                    </div>
                  );
                }

                return (
                  <div className="flex items-center gap-1 min-w-[120px]">
                    <AlertCircle className="w-4 h-4 text-orange-500" />
                    <span className="text-xs text-orange-600 italic font-medium">Not sent</span>
                  </div>
                );
              })()
            )}
            {order.provider_error_details && (
              <Button
                variant="ghost"
                size="sm"
                className="h-7 px-2 text-xs font-medium text-red-600 hover:text-red-700 hover:bg-red-50 flex items-center gap-1 mt-1 border border-red-100"
                onClick={() => setErrorModalOrder(order)}
              >
                <Bug className="w-3 h-3" />
                View Error Log
              </Button>
            )}
          </div>
        </div>
        <div className="col-span-1">
          <p className="font-semibold text-gray-900 text-base">{order.quantity}</p>
          <p className="text-xs text-gray-500">units</p>
        </div>
        <div className="col-span-1.5">
          <p className="text-sm text-gray-700">{new Date(order.created_at).toLocaleDateString()}</p>
          <p className="text-xs text-gray-500">{new Date(order.created_at).toLocaleTimeString()}</p>
        </div>
        <div className="col-span-2">
          <p className="font-medium text-gray-900 text-sm">{order.profiles?.name || 'Unknown'}</p>
          <p className="text-xs text-gray-600">{order.profiles?.email || order.user_id?.slice(0, 8)}</p>
          {order.profiles?.phone_number && (
            <p className="text-xs text-gray-500">📱 {order.profiles.phone_number}</p>
          )}
        </div>
        <div className="col-span-1.5">
          <div className="flex flex-col gap-1">
            <div className="flex items-center gap-2">
              <p className="text-sm font-medium text-gray-900">
                {order.service_name || (order.combo_name && order.combo_item_name ? `${order.combo_name} (${order.combo_item_name})` : (order.promotion_package_id
                  ? order.promotion_packages?.name || 'Package'
                  : order.services?.name || order.combo_name || 'N/A'))}
              </p>
              {order.promotion_package_id && (
                <span className="inline-flex items-center gap-1 px-1.5 py-0.5 bg-purple-100 text-purple-700 text-xs font-medium rounded">
                  <Tag className="w-3 h-3" />
                </span>
              )}
              {order.is_reward && (
                <span className="inline-flex items-center gap-1 px-1.5 py-0.5 bg-blue-100 text-blue-700 text-xs font-medium rounded">
                  <Gift className="w-3 h-3" />
                </span>
              )}
            </div>
            {isComboOrder && (
              <div className="text-[10px] bg-yellow-50 text-yellow-850 border border-yellow-200 rounded px-1.5 py-0.5 font-medium w-max">
                Combo Order
              </div>
            )}
          </div>
        </div>
        <div className="col-span-1">
          <p className="text-sm font-semibold text-gray-900">₵{order.total_cost?.toFixed(2) || '0.00'}</p>
        </div>
        <div className="col-span-2 flex items-center gap-1.5">
          <a href={order.link} target="_blank" rel="noopener noreferrer" className="text-xs text-indigo-600 hover:underline break-all truncate">
            {order.link}
          </a>
          {order.link && (
            <button
              type="button"
              onClick={() => handleCopyLink(order.link)}
              className="text-gray-400 hover:text-indigo-600 flex-shrink-0 p-1"
              title="Copy link"
            >
              {copiedLink === order.link ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
            </button>
          )}
        </div>
        <div className="col-span-1">
          <div className="flex flex-col gap-2 w-full">
            <Select
              value={order.status || 'pending'}
              onValueChange={(value) => handleOrderStatusUpdate(order.id, value)}
            >
              <SelectTrigger className="w-full text-xs min-h-[44px]">
                <SelectValue placeholder="Select status" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="pending">Pending</SelectItem>
                <SelectItem value="in progress">In Progress</SelectItem>
                <SelectItem value="processing">Processing</SelectItem>
                <SelectItem value="partial">Partial</SelectItem>
                <SelectItem value="completed">Completed</SelectItem>
                <SelectItem value="canceled">Canceled</SelectItem>
                <SelectItem value="refunds">Refunds</SelectItem>
                <SelectItem value="refunded">Already Refunded</SelectItem>
                <SelectItem value="submission_failed">Placement Failed</SelectItem>
              </SelectContent>
            </Select>
            {!order.smmgen_order_id && !order.smmcost_order_id && !order.jbsmmpanel_order_id && !order.worldofsmm_order_id &&
              (order.services?.smmgen_service_id || order.services?.smmcost_service_id || order.services?.worldofsmm_service_id) &&
              order.status !== 'completed' &&
              order.status !== 'cancelled' &&
              order.status !== 'refunded' && (
                <Button
                  onClick={() => handleReorderToSMMGen(order)}
                  disabled={reorderMutation.isPending}
                  variant="outline"
                  size="sm"
                  className="w-full min-h-[44px] text-xs text-indigo-600 hover:text-indigo-700 border-indigo-300 hover:bg-indigo-50"
                  title="Send this order to SMMGen"
                >
                  <RotateCcw className={`w-3 h-3 mr-1 ${reorderMutation.isPending ? 'animate-spin' : ''}`} />
                  {reorderMutation.isPending ? 'Sending...' : 'Reorder'}
                </Button>
              )}
            {order.status === 'submission_failed' && (
              <Button
                onClick={() => safeRetryMutation.mutate(order.id)}
                disabled={safeRetryMutation.isPending}
                variant="outline"
                size="sm"
                className="w-full min-h-[44px] text-xs text-red-600 hover:text-red-700 border-red-300 hover:bg-red-50"
                title="Safely retry placing this order at the provider"
              >
                <RotateCcw className={`w-3 h-3 mr-1 ${safeRetryMutation.isPending ? 'animate-spin' : ''}`} />
                {safeRetryMutation.isPending ? 'Retrying...' : 'Safe Retry'}
              </Button>
            )}
            {(order.status === 'canceled' || order.status === 'cancelled' || order.status === 'submission_failed') &&
              order.refund_status !== 'succeeded' &&
              order.status !== 'refunded' && (
                <Button
                  onClick={() => handleRefundOrder(order)}
                  variant="outline"
                  size="sm"
                  disabled={order.refund_status === 'pending'}
                  className={`w-full min-h-[44px] ${order.refund_status === 'failed'
                    ? "text-orange-600 hover:text-orange-700 border-orange-300 text-xs"
                    : order.refund_status === 'pending'
                      ? "text-gray-400 border-gray-300 text-xs cursor-not-allowed"
                      : "text-red-600 hover:text-red-700 text-xs"
                    }`}
                  title={order.refund_status === 'pending' ? 'Refund in progress...' : undefined}
                >
                  {order.refund_status === 'failed'
                    ? 'Manual Refund'
                    : order.refund_status === 'pending'
                      ? 'Refund Pending...'
                      : 'Refund'}
                </Button>
              )}
            {(order.status === 'canceled' || order.status === 'cancelled' || order.status === 'submission_failed') &&
              (order.refund_status === 'succeeded' || order.status === 'refunded') && (
                <div className="w-full min-h-[44px] flex items-center justify-center text-xs text-gray-500 italic">
                  Already Refunded
                </div>
              )}
          </div>
        </div>
      </div>
    );
  }, [handleOrderStatusUpdate, handleRefundOrder, handleReorderToSMMGen, reorderMutation.isPending]);

  const renderMobileCard = useCallback((order, index) => {
    const isComboOrder = !!(order.is_combo || order.combo_id || order.combo_name || order.services?.is_combo || order.promotion_packages?.is_combo || (order.component_provider_order_ids && order.component_provider_order_ids.length > 1));
    return (
      <div className="bg-white p-4 space-y-3">
        <div className="flex items-start justify-between">
          <div className="flex-1">
            <div className="flex items-center gap-2 mb-2">
              <span className={`px-3 py-1.5 rounded-full text-xs font-medium ${order.status === 'completed' ? 'bg-green-100 text-green-700' :
                order.status === 'processing' || order.status === 'in progress' ? 'bg-blue-100 text-blue-700' :
                  order.status === 'partial' ? 'bg-orange-100 text-orange-700' :
                    order.status === 'canceled' || order.status === 'cancelled' ? 'bg-red-100 text-red-700' :
                      order.status === 'refunds' ? 'bg-purple-100 text-purple-700' :
                        order.status === 'refunded' ? 'bg-gray-100 text-gray-700' :
                          order.status === 'submission_failed' ? 'bg-red-50 text-red-600 border border-red-100' :
                            'bg-yellow-100 text-yellow-700'
                }`}>
                {order.status === 'refunded' ? 'already refunded' : (order.status || 'pending')}
              </span>
              {order.refund_status && (
                <span className="text-xs text-gray-500">Refund: {order.refund_status}</span>
              )}
            </div>
            {(() => {
              if (isComboOrder && order.component_provider_order_ids && Array.isArray(order.component_provider_order_ids)) {
                const failedCount = order.component_provider_order_ids.filter(c => !c.provider_order_id || ['failed', 'error'].includes(c.status)).length;
                if (failedCount > 0) {
                  return (
                    <div className="flex items-center gap-1 mt-1">
                      <AlertCircle className="w-4 h-4 text-red-500" />
                      <p className="text-xs text-red-600 font-medium">{failedCount} Failed</p>
                    </div>
                  );
                }
                return (
                  <div className="flex items-center gap-1 mt-1">
                    <CheckCircle2 className="w-4 h-4 text-green-500" />
                    <p className="text-xs text-green-600 font-medium">All Placed</p>
                  </div>
                );
              }

              // Real provider id: top-level provider columns first, then split/combo component ids
              const providerOrder = resolveProviderOrder(order);
              if (providerOrder.placed) {
                return (
                  <p className="font-semibold text-gray-900 text-base">
                    Order No: {providerOrder.placed.value}
                    <span className="ml-1 text-[10px] text-indigo-600 font-normal uppercase">{providerOrder.placed.label}</span>
                  </p>
                );
              }

              // Get service info to check if it has panel IDs
              const serviceHasSmmcost = order.services?.smmcost_service_id && order.services.smmcost_service_id > 0;
              const serviceHasSmmgen = order.services?.smmgen_service_id;
              const serviceHasJbsmmpanel = order.services?.jbsmmpanel_service_id && order.services.jbsmmpanel_service_id > 0;
              const serviceHasWorldofsmm = order.services?.worldofsmm_service_id;
              const serviceHasG1618 = order.services?.g1618_service_id;
              const serviceHasOldsmm = order.services?.oldsmm_service_id;
              const serviceHasApiowner = order.services?.apiowner_service_id;
              const serviceHasTiksta = order.services?.tiksta_service_id;
              const serviceHasSmmraja = order.services?.smmraja_service_id;
              const serviceHasSmmtake = order.services?.smmtake_service_id;
              const serviceHasQuickmedia = order.services?.quickmedia_service_id;

              // Prioritize: Dynamic Provider > SMM Raja > SMM Take > QuickMedia > Tiksta > ApiOwner > OldSMM > G1618 > WorldOfSMM > SMMCost > JB SMM Panel > SMMGen
              const hasDynamic = order.dynamic_order_id && !String(order.dynamic_order_id).toLowerCase().includes("not placed");
              const hasSmmraja = order.smmraja_order_id && order.smmraja_order_id !== "order not placed at smmraja";
              const hasSmmtake = order.smmtake_order_id && order.smmtake_order_id !== "order not placed at smmtake";
              const hasQuickmedia = order.quickmedia_order_id && order.quickmedia_order_id !== "order not placed at quickmedia";
              const hasTiksta = order.tiksta_order_id && order.tiksta_order_id !== "order not placed at tiksta";
              const hasApiowner = order.apiowner_order_id && order.apiowner_order_id !== "order not placed at apiowner";
              const hasOldsmm = order.oldsmm_order_id && order.oldsmm_order_id !== "order not placed at oldsmm";
              const hasG1618 = order.g1618_order_id && order.g1618_order_id !== "order not placed at g1618";
              const hasWorldofsmm = order.worldofsmm_order_id && order.worldofsmm_order_id !== "order not placed at worldofsmm";
              const hasSmmcost = order.smmcost_order_id && order.smmcost_order_id > 0;
              const hasJbsmmpanel = order.jbsmmpanel_order_id && String(order.jbsmmpanel_order_id).toLowerCase() !== "order not placed at jbsmmpanel";
              const hasSmmgen = order.smmgen_order_id && !isPlaceholderId(order, order.smmgen_order_id) && order.smmgen_order_id !== "order not placed at smm gen";

              if (hasDynamic) {
                return (
                  <p className="font-semibold text-gray-900 text-base">
                    Order No: {order.dynamic_order_id} <span className="text-xs text-indigo-600 font-normal">({order.dynamic_provider || 'Dynamic'})</span>
                  </p>
                );
              } else if (hasSmmraja) {
                return <p className="font-semibold text-gray-900 text-base">Order No: {order.smmraja_order_id}</p>;
              } else if (hasSmmtake) {
                return <p className="font-semibold text-gray-900 text-base">Order No: {order.smmtake_order_id}</p>;
              } else if (hasQuickmedia) {
                return <p className="font-semibold text-gray-900 text-base">Order No: {order.quickmedia_order_id}</p>;
              } else if (hasTiksta) {
                return <p className="font-semibold text-gray-900 text-base">Order No: {order.tiksta_order_id}</p>;
              } else if (hasApiowner) {
                return <p className="font-semibold text-gray-900 text-base">Order No: {order.apiowner_order_id}</p>;
              } else if (hasOldsmm) {
                return <p className="font-semibold text-gray-900 text-base">Order No: {order.oldsmm_order_id}</p>;
              } else if (hasG1618) {
                return <p className="font-semibold text-gray-900 text-base">Order No: {order.g1618_order_id}</p>;
              } else if (hasWorldofsmm) {
                return <p className="font-semibold text-gray-900 text-base">Order No: {order.worldofsmm_order_id}</p>;
              } else if (hasSmmcost) {
                return <p className="font-semibold text-gray-900 text-base">Order No: {order.smmcost_order_id}</p>;
              } else if (hasJbsmmpanel) {
                return <p className="font-semibold text-gray-900 text-base">Order No: {order.jbsmmpanel_order_id}</p>;
              } else if (hasSmmgen) {
                return <p className="font-semibold text-gray-900 text-base">Order No: {order.smmgen_order_id}</p>;
              } else if (order.oldsmm_order_id === "order not placed at oldsmm") {
                return (
                  <div className="flex items-center gap-1 mt-1">
                    <AlertCircle className="w-4 h-4 text-red-500" />
                    <p className="text-xs text-red-600 italic font-medium">Order not placed at OldSMM</p>
                  </div>
                );
              } else if (serviceHasOldsmm && !hasOldsmm) {
                return (
                  <div className="flex items-center gap-1 mt-1">
                    <AlertCircle className="w-4 h-4 text-red-500" />
                    <p className="text-xs text-red-600 italic font-medium">Order not placed at OldSMM</p>
                  </div>
                );
              } else if (order.smmgen_order_id === "order not placed at smm gen") {
                return (
                  <div className="flex items-center gap-1 mt-1">
                    <AlertCircle className="w-4 h-4 text-red-500" />
                    <p className="text-xs text-red-600 italic font-medium">Order not placed at SMMGen</p>
                  </div>
                );
              } else if (String(order.jbsmmpanel_order_id || '').toLowerCase() === "order not placed at jbsmmpanel") {
                // Order failed at JB SMM Panel
                return (
                  <div className="flex items-center gap-1 mt-1">
                    <AlertCircle className="w-4 h-4 text-red-500" />
                    <p className="text-xs text-red-600 italic font-medium">Order not placed at JBSMMPanel</p>
                  </div>
                );
              } else if (serviceHasSmmcost && !hasSmmcost) {
                // Service has SMMCost ID but order doesn't - order failed at SMMCost
                return (
                  <div className="flex items-center gap-1 mt-1">
                    <AlertCircle className="w-4 h-4 text-red-500" />
                    <p className="text-xs text-red-600 italic font-medium">Order not placed at SMMCost</p>
                  </div>
                );
              } else if (order.worldofsmm_order_id === "order not placed at worldofsmm") {
                return (
                  <div className="flex items-center gap-1 mt-1">
                    <AlertCircle className="w-4 h-4 text-red-500" />
                    <p className="text-xs text-red-600 italic font-medium">Order not placed at WorldOfSMM</p>
                  </div>
                );
              } else if (serviceHasWorldofsmm && !hasWorldofsmm) {
                // Service has World of SMM ID but order doesn't - order failed at World of SMM
                return (
                  <div className="flex items-center gap-1 mt-1">
                    <AlertCircle className="w-4 h-4 text-red-500" />
                    <p className="text-xs text-red-600 italic font-medium">Order not placed at WorldOfSMM</p>
                  </div>
                );
              } else if (order.g1618_order_id === "order not placed at g1618") {
                return (
                  <div className="flex items-center gap-1 mt-1">
                    <AlertCircle className="w-4 h-4 text-red-500" />
                    <p className="text-xs text-red-600 italic font-medium">Order not placed at G1618</p>
                  </div>
                );
              } else if (serviceHasG1618 && !hasG1618) {
                // Service has G1618 ID but order doesn't - order failed at G1618
                return (
                  <div className="flex items-center gap-1 mt-1">
                    <AlertCircle className="w-4 h-4 text-red-500" />
                    <p className="text-xs text-red-600 italic font-medium">Order not placed at G1618</p>
                  </div>
                );
              } else if (order.apiowner_order_id === "order not placed at apiowner" || String(order.apiowner_order_id || '').toLowerCase() === "order not placed at apiowner") {
                return (
                  <div className="flex items-center gap-1 mt-1">
                    <AlertCircle className="w-4 h-4 text-red-500" />
                    <p className="text-xs text-red-600 italic font-medium">Order not placed at ApiOwner</p>
                  </div>
                );
              } else if (serviceHasApiowner && !hasApiowner) {
                return (
                  <div className="flex items-center gap-1 mt-1">
                    <AlertCircle className="w-4 h-4 text-red-500" />
                    <p className="text-xs text-red-600 italic font-medium">Order not placed at ApiOwner</p>
                  </div>
                );
              } else if (order.tiksta_order_id === "order not placed at tiksta" || String(order.tiksta_order_id || '').toLowerCase() === "order not placed at tiksta") {
                return (
                  <div className="flex items-center gap-1 mt-1">
                    <AlertCircle className="w-4 h-4 text-red-500" />
                    <p className="text-xs text-red-600 italic font-medium">Order not placed at Tiksta</p>
                  </div>
                );
              } else if (serviceHasTiksta && !hasTiksta) {
                return (
                  <div className="flex items-center gap-1 mt-1">
                    <AlertCircle className="w-4 h-4 text-red-500" />
                    <p className="text-xs text-red-600 italic font-medium">Order not placed at Tiksta</p>
                  </div>
                );
              } else if (order.smmraja_order_id === "order not placed at smmraja" || String(order.smmraja_order_id || '').toLowerCase() === "order not placed at smmraja") {
                return (
                  <div className="flex items-center gap-1 mt-1">
                    <AlertCircle className="w-4 h-4 text-red-500" />
                    <p className="text-xs text-red-600 italic font-medium">Order not placed at SMM Raja</p>
                  </div>
                );
              } else if (serviceHasSmmraja && !hasSmmraja) {
                return (
                  <div className="flex items-center gap-1 mt-1">
                    <AlertCircle className="w-4 h-4 text-red-500" />
                    <p className="text-xs text-red-600 italic font-medium">Order not placed at SMM Raja</p>
                  </div>
                );
              } else if (order.smmtake_order_id === "order not placed at smmtake" || String(order.smmtake_order_id || '').toLowerCase() === "order not placed at smmtake") {
                return (
                  <div className="flex items-center gap-1 mt-1">
                    <AlertCircle className="w-4 h-4 text-red-500" />
                    <p className="text-xs text-red-600 italic font-medium">Order not placed at SMM Take</p>
                  </div>
                );
              } else if (serviceHasSmmtake && !hasSmmtake) {
                return (
                  <div className="flex items-center gap-1 mt-1">
                    <AlertCircle className="w-4 h-4 text-red-500" />
                    <p className="text-xs text-red-600 italic font-medium">Order not placed at SMM Take</p>
                  </div>
                );
              } else if (order.quickmedia_order_id === "order not placed at quickmedia" || String(order.quickmedia_order_id || '').toLowerCase() === "order not placed at quickmedia") {
                return (
                  <div className="flex items-center gap-1 mt-1">
                    <AlertCircle className="w-4 h-4 text-red-500" />
                    <p className="text-xs text-red-600 italic font-medium">Order not placed at QuickMedia</p>
                  </div>
                );
              } else if (serviceHasQuickmedia && !hasQuickmedia) {
                return (
                  <div className="flex items-center gap-1 mt-1">
                    <AlertCircle className="w-4 h-4 text-red-500" />
                    <p className="text-xs text-red-600 italic font-medium">Order not placed at QuickMedia</p>
                  </div>
                );
              } else if (resolveProviderOrder(order).manual) {
                return (
                  <div className="flex items-center gap-1 mt-1">
                    <CheckCircle2 className="w-4 h-4 text-indigo-500" />
                    <p className="text-xs text-indigo-600 italic font-medium">Manual fulfillment</p>
                  </div>
                );
              } else if (order.is_reward) {
                return (
                  <div className="flex items-center gap-1 mt-1">
                    <CheckCircle2 className="w-4 h-4 text-blue-500" />
                    <p className="text-xs text-blue-600 italic font-medium">Processed Reward</p>
                  </div>
                );
              } else if (order.smmcost_order_id === null && order.jbsmmpanel_order_id === null && order.smmgen_order_id === null && order.worldofsmm_order_id === null && order.g1618_order_id === null && order.oldsmm_order_id === null && order.apiowner_order_id === null && order.tiksta_order_id === null && order.smmraja_order_id === null && order.smmtake_order_id === null && order.quickmedia_order_id === null && order.dynamic_order_id === null) {
                return (
                  <div className="flex items-center gap-1 mt-1">
                    <AlertCircle className="w-4 h-4 text-orange-500" />
                    <p className="text-xs text-orange-600 italic font-medium">Not sent</p>
                  </div>
                );
              } else {
                return (
                  <div className="flex items-center gap-1 mt-1">
                    <AlertCircle className="w-4 h-4 text-orange-500" />
                    <p className="text-xs text-orange-600 italic font-medium">Not sent</p>
                  </div>
                );
              }
            })()}
            {(() => {
              const { placed, failed, manual } = resolveProviderOrder(order);

              // Only the single provider this order was actually placed to
              if (placed) {
                return (
                  <p className="text-xs text-gray-600 mt-1">{placed.label}: {placed.value}</p>
                );
              }

              if (failed) {
                return (
                  <p className="text-xs text-red-500 mt-1">{failed.label || getExpectedProviderLabel(order) || 'Provider'}: Not Placed</p>
                );
              }

              if (order.is_reward) {
                return <p className="text-xs text-blue-600 mt-1">Processed Reward</p>;
              }

              if (manual) {
                return <p className="text-xs text-indigo-600 mt-1">Manual fulfillment</p>;
              }

              return null;
            })()}
          </div>
          <div className="text-right">
            <p className="font-semibold text-gray-900 text-lg">₵{order.total_cost?.toFixed(2) || '0.00'}</p>
            <div className="flex flex-col gap-1">
              {isComboOrder && order.component_provider_order_ids && Array.isArray(order.component_provider_order_ids) ? (
                <div className="space-y-1 p-1 bg-yellow-50/50 rounded border border-yellow-100/50 text-left w-full mt-1">
                  <p className="text-[9px] font-bold text-yellow-800 uppercase tracking-wider">Components:</p>
                  {order.component_provider_order_ids.map((comp, idx) => (
                    <div key={idx} className="text-[10px] text-gray-700 flex flex-col border-b border-yellow-100 last:border-0 pb-0.5 last:pb-0">
                      <span className="font-medium text-gray-900 capitalize text-[9px]">{comp.provider}:</span>
                      <span className="font-mono text-[9px] truncate max-w-[120px]" title={comp.provider_order_id || 'Failed'}>
                        {comp.provider_order_id || 'Failed'}
                      </span>
                    </div>
                  ))}
                </div>
              ) : (
                <>
                  <div className="flex items-center gap-1.5 min-w-[120px]">
                    <span className="text-xs text-gray-500 w-12">Gen:</span>
                    {order.smmgen_order_id ? (
                      order.smmgen_order_id === "order not placed at smm gen" ? (
                        <span className="text-xs text-red-500 font-medium whitespace-normal">Not Placed</span>
                      ) : (
                        <span className="text-xs font-mono bg-gray-50 px-1.5 py-0.5 rounded border border-gray-100">{order.smmgen_order_id}</span>
                      )
                    ) : (
                      <span className="text-xs text-gray-400 italic">None</span>
                    )}
                  </div>
                  <div className="flex items-center gap-1.5 min-w-[120px]">
                    <span className="text-xs text-gray-500 w-12">Cost:</span>
                    {order.smmcost_order_id ? (
                      String(order.smmcost_order_id).toLowerCase().includes("not placed") ? (
                        <span className="text-xs text-red-500 font-medium whitespace-normal">Not Placed</span>
                      ) : (
                        <span className="text-xs font-mono bg-gray-50 px-1.5 py-0.5 rounded border border-gray-100">{order.smmcost_order_id}</span>
                      )
                    ) : (
                      <span className="text-xs text-gray-400 italic">None</span>
                    )}
                  </div>
                  <div className="flex items-center gap-1.5 min-w-[120px]">
                    <span className="text-xs text-gray-500 w-12">JB:</span>
                    {order.jbsmmpanel_order_id ? (
                      <span className="text-xs font-mono bg-gray-50 px-1.5 py-0.5 rounded border border-gray-100">{order.jbsmmpanel_order_id}</span>
                    ) : (
                      <span className="text-xs text-gray-400 italic">None</span>
                    )}
                  </div>
                  <div className="flex items-center gap-1.5 min-w-[120px]">
                    <span className="text-xs text-gray-500 w-12">World:</span>
                    {order.worldofsmm_order_id ? (
                      order.worldofsmm_order_id === "order not placed at worldofsmm" ? (
                        <span className="text-xs text-red-500 font-medium whitespace-normal">Not Placed</span>
                      ) : (
                        <span className="text-xs font-mono bg-gray-50 px-1.5 py-0.5 rounded border border-gray-100">{order.worldofsmm_order_id}</span>
                      )
                    ) : (
                      <span className="text-xs text-gray-400 italic">None</span>
                    )}
                  </div>
                  <div className="flex items-center gap-1.5 min-w-[120px]">
                    <span className="text-xs text-gray-500 w-12">G1618:</span>
                    {order.g1618_order_id ? (
                      order.g1618_order_id === "order not placed at g1618" ? (
                        <span className="text-xs text-red-500 font-medium whitespace-normal">Not Placed</span>
                      ) : (
                        <span className="text-xs font-mono bg-gray-50 px-1.5 py-0.5 rounded border border-gray-100">{order.g1618_order_id}</span>
                      )
                    ) : (
                      <span className="text-xs text-gray-400 italic">None</span>
                    )}
                  </div>
                  <div className="flex items-center gap-1.5 min-w-[120px]">
                    <span className="text-xs text-gray-500 w-12">OldSMM:</span>
                    {order.oldsmm_order_id ? (
                      order.oldsmm_order_id === "order not placed at oldsmm" ? (
                        <span className="text-xs text-red-500 font-medium whitespace-normal">Not Placed</span>
                      ) : (
                        <span className="text-xs font-mono bg-gray-50 px-1.5 py-0.5 rounded border border-gray-100">{order.oldsmm_order_id}</span>
                      )
                    ) : (
                      <span className="text-xs text-gray-400 italic">None</span>
                    )}
                  </div>
                  <div className="flex items-center gap-1.5 min-w-[120px]">
                    <span className="text-xs text-gray-500 w-12">ApiOwner:</span>
                    {order.apiowner_order_id ? (
                      String(order.apiowner_order_id).toLowerCase().includes("not placed") ? (
                        <span className="text-xs text-red-500 font-medium whitespace-normal">Not Placed</span>
                      ) : (
                        <span className="text-xs font-mono bg-gray-50 px-1.5 py-0.5 rounded border border-gray-100">{order.apiowner_order_id}</span>
                      )
                    ) : (
                      <span className="text-xs text-gray-400 italic">None</span>
                    )}
                  </div>
                  <div className="flex items-center gap-1.5 min-w-[120px]">
                    <span className="text-xs text-gray-500 w-12">Tiksta:</span>
                    {order.tiksta_order_id ? (
                      String(order.tiksta_order_id).toLowerCase().includes("not placed") ? (
                        <span className="text-xs text-red-500 font-medium whitespace-normal">Not Placed</span>
                      ) : (
                        <span className="text-xs font-mono bg-gray-50 px-1.5 py-0.5 rounded border border-gray-100">{order.tiksta_order_id}</span>
                      )
                    ) : (
                      <span className="text-xs text-gray-400 italic">None</span>
                    )}
                  </div>
                  <div className="flex items-center gap-1.5 min-w-[120px]">
                    <span className="text-xs text-gray-500 w-12">Raja:</span>
                    {order.smmraja_order_id ? (
                      String(order.smmraja_order_id).toLowerCase().includes("not placed") ? (
                        <span className="text-xs text-red-500 font-medium whitespace-normal">Not Placed</span>
                      ) : (
                        <span className="text-xs font-mono bg-gray-50 px-1.5 py-0.5 rounded border border-gray-100">{order.smmraja_order_id}</span>
                      )
                    ) : (
                      <span className="text-xs text-gray-400 italic">None</span>
                    )}
                  </div>
                  <div className="flex items-center gap-1.5 min-w-[120px]">
                    <span className="text-xs text-gray-500 w-12">Take:</span>
                    {order.smmtake_order_id ? (
                      String(order.smmtake_order_id).toLowerCase().includes("not placed") ? (
                        <span className="text-xs text-red-500 font-medium whitespace-normal">Not Placed</span>
                      ) : (
                        <span className="text-xs font-mono bg-gray-50 px-1.5 py-0.5 rounded border border-gray-100">{order.smmtake_order_id}</span>
                      )
                    ) : (
                      <span className="text-xs text-gray-400 italic">None</span>
                    )}
                  </div>
                  <div className="flex items-center gap-1.5 min-w-[120px]">
                    <span className="text-xs text-gray-500 w-12">QM:</span>
                    {order.quickmedia_order_id ? (
                      String(order.quickmedia_order_id).toLowerCase().includes("not placed") ? (
                        <span className="text-xs text-red-500 font-medium whitespace-normal">Not Placed</span>
                      ) : (
                        <span className="text-xs font-mono bg-gray-50 px-1.5 py-0.5 rounded border border-gray-100">{order.quickmedia_order_id}</span>
                      )
                    ) : (
                      <span className="text-xs text-gray-400 italic">None</span>
                    )}
                  </div>
                  {order.dynamic_order_id && (
                    <div className="flex items-center gap-1.5 min-w-[120px]">
                      <span className="text-xs text-gray-500 w-12 truncate" title={order.dynamic_provider || 'Dynamic'}>{(order.dynamic_provider || 'Dynamic').slice(0, 7)}:</span>
                      {String(order.dynamic_order_id).toLowerCase().includes("not placed") ? (
                        <span className="text-xs text-red-500 font-medium whitespace-normal">Not Placed</span>
                      ) : (
                        <span className="text-xs font-mono bg-indigo-50 text-indigo-700 px-1.5 py-0.5 rounded border border-indigo-100">{order.dynamic_order_id}</span>
                      )}
                    </div>
                  )}
                  <div className="flex items-center gap-1.5 min-w-[120px]">
                    <span className="text-xs text-gray-500 w-12">ApiOwner:</span>
                    {order.apiowner_order_id ? (
                      String(order.apiowner_order_id).toLowerCase().includes("not placed") ? (
                        <span className="text-xs text-red-500 font-medium whitespace-normal">Not Placed</span>
                      ) : (
                        <span className="text-xs font-mono bg-gray-50 px-1.5 py-0.5 rounded border border-gray-100">{order.apiowner_order_id}</span>
                      )
                    ) : (
                      <span className="text-xs text-gray-400 italic">None</span>
                    )}
                  </div>
                  <div className="flex items-center gap-1.5 min-w-[120px]">
                    <span className="text-xs text-gray-500 w-12">Tiksta:</span>
                    {order.tiksta_order_id ? (
                      String(order.tiksta_order_id).toLowerCase().includes("not placed") ? (
                        <span className="text-xs text-red-500 font-medium whitespace-normal">Not Placed</span>
                      ) : (
                        <span className="text-xs font-mono bg-gray-50 px-1.5 py-0.5 rounded border border-gray-100">{order.tiksta_order_id}</span>
                      )
                    ) : (
                      <span className="text-xs text-gray-400 italic">None</span>
                    )}
                  </div>
                  <div className="flex items-center gap-1.5 min-w-[120px]">
                    <span className="text-xs text-gray-500 w-12">Raja:</span>
                    {order.smmraja_order_id ? (
                      String(order.smmraja_order_id).toLowerCase().includes("not placed") ? (
                        <span className="text-xs text-red-500 font-medium whitespace-normal">Not Placed</span>
                      ) : (
                        <span className="text-xs font-mono bg-gray-50 px-1.5 py-0.5 rounded border border-gray-100">{order.smmraja_order_id}</span>
                      )
                    ) : (
                      <span className="text-xs text-gray-400 italic">None</span>
                    )}
                  </div>
                  <div className="flex items-center gap-1.5 min-w-[120px]">
                    <span className="text-xs text-gray-500 w-12">Take:</span>
                    {order.smmtake_order_id ? (
                      String(order.smmtake_order_id).toLowerCase().includes("not placed") ? (
                        <span className="text-xs text-red-500 font-medium whitespace-normal">Not Placed</span>
                      ) : (
                        <span className="text-xs font-mono bg-gray-50 px-1.5 py-0.5 rounded border border-gray-100">{order.smmtake_order_id}</span>
                      )
                    ) : (
                      <span className="text-xs text-gray-400 italic">None</span>
                    )}
                  </div>
                  <div className="flex items-center gap-1.5 min-w-[120px]">
                    <span className="text-xs text-gray-500 w-12">QM:</span>
                    {order.quickmedia_order_id ? (
                      String(order.quickmedia_order_id).toLowerCase().includes("not placed") ? (
                        <span className="text-xs text-red-500 font-medium whitespace-normal">Not Placed</span>
                      ) : (
                        <span className="text-xs font-mono bg-gray-50 px-1.5 py-0.5 rounded border border-gray-100">{order.quickmedia_order_id}</span>
                      )
                    ) : (
                      <span className="text-xs text-gray-400 italic">None</span>
                    )}
                  </div>
                  <div className="flex items-center gap-1.5 min-w-[120px]">
                    <span className="text-xs text-gray-500 w-12">ApiOwner:</span>
                    {order.apiowner_order_id ? (
                      String(order.apiowner_order_id).toLowerCase().includes("not placed") ? (
                        <span className="text-xs text-red-500 font-medium whitespace-normal">Not Placed</span>
                      ) : (
                        <span className="text-xs font-mono bg-gray-50 px-1.5 py-0.5 rounded border border-gray-100">{order.apiowner_order_id}</span>
                      )
                    ) : (
                      <span className="text-xs text-gray-400 italic">None</span>
                    )}
                  </div>
                  <div className="flex items-center gap-1.5 min-w-[120px]">
                    <span className="text-xs text-gray-500 w-12">Tiksta:</span>
                    {order.tiksta_order_id ? (
                      String(order.tiksta_order_id).toLowerCase().includes("not placed") ? (
                        <span className="text-xs text-red-500 font-medium whitespace-normal">Not Placed</span>
                      ) : (
                        <span className="text-xs font-mono bg-gray-50 px-1.5 py-0.5 rounded border border-gray-100">{order.tiksta_order_id}</span>
                      )
                    ) : (
                      <span className="text-xs text-gray-400 italic">None</span>
                    )}
                  </div>
                  <div className="flex items-center gap-1.5 min-w-[120px]">
                    <span className="text-xs text-gray-500 w-12">Raja:</span>
                    {order.smmraja_order_id ? (
                      String(order.smmraja_order_id).toLowerCase().includes("not placed") ? (
                        <span className="text-xs text-red-500 font-medium whitespace-normal">Not Placed</span>
                      ) : (
                        <span className="text-xs font-mono bg-gray-50 px-1.5 py-0.5 rounded border border-gray-100">{order.smmraja_order_id}</span>
                      )
                    ) : (
                      <span className="text-xs text-gray-400 italic">None</span>
                    )}
                  </div>
                  <div className="flex items-center gap-1.5 min-w-[120px]">
                    <span className="text-xs text-gray-500 w-12">Take:</span>
                    {order.smmtake_order_id ? (
                      String(order.smmtake_order_id).toLowerCase().includes("not placed") ? (
                        <span className="text-xs text-red-500 font-medium whitespace-normal">Not Placed</span>
                      ) : (
                        <span className="text-xs font-mono bg-gray-50 px-1.5 py-0.5 rounded border border-gray-100">{order.smmtake_order_id}</span>
                      )
                    ) : (
                      <span className="text-xs text-gray-400 italic">None</span>
                    )}
                  </div>
                  <div className="flex items-center gap-1.5 min-w-[120px]">
                    <span className="text-xs text-gray-500 w-12">QM:</span>
                    {order.quickmedia_order_id ? (
                      String(order.quickmedia_order_id).toLowerCase().includes("not placed") ? (
                        <span className="text-xs text-red-500 font-medium whitespace-normal">Not Placed</span>
                      ) : (
                        <span className="text-xs font-mono bg-gray-50 px-1.5 py-0.5 rounded border border-gray-100">{order.quickmedia_order_id}</span>
                      )
                    ) : (
                      <span className="text-xs text-gray-400 italic">None</span>
                    )}
                  </div>
                  {order.dynamic_order_id && (
                    <div className="flex items-center gap-1.5 min-w-[120px]">
                      <span className="text-xs text-gray-500 w-12 truncate" title={order.dynamic_provider || 'Dynamic'}>{(order.dynamic_provider || 'Dynamic').slice(0, 7)}:</span>
                      {String(order.dynamic_order_id).toLowerCase().includes("not placed") ? (
                        <span className="text-xs text-red-500 font-medium whitespace-normal">Not Placed</span>
                      ) : (
                        <span className="text-xs font-mono bg-indigo-50 text-indigo-700 px-1.5 py-0.5 rounded border border-indigo-100">{order.dynamic_order_id}</span>
                      )}
                    </div>
                  )}
                </>
              )}
              {order.provider_error_details && (
                <Button
                  variant="ghost"
                  size="sm"
                  className="h-7 px-2 text-xs font-medium text-red-600 hover:text-red-700 hover:bg-red-50 flex items-center gap-1 mt-1 border border-red-100"
                  onClick={() => setErrorModalOrder(order)}
                >
                  <Bug className="w-3 h-3" />
                  View Error Log
                </Button>
              )}
            </div>
            <p className="text-xs text-gray-500">{order.quantity} units</p>
          </div>
        </div>
        <div className="pt-2 border-t border-gray-200 space-y-2">
          <div>
            <p className="text-xs text-gray-500">User</p>
            <p className="font-medium text-gray-900 text-sm">{order.profiles?.name || 'Unknown'}</p>
            <p className="text-xs text-gray-600">{order.profiles?.email || order.user_id?.slice(0, 8)}</p>
            {order.profiles?.phone_number && (
              <p className="text-xs text-gray-500">📱 {order.profiles.phone_number}</p>
            )}
          </div>
          <div>
            <p className="text-xs text-gray-500">Service</p>
            <div className="flex flex-col gap-1">
              <div className="flex items-center gap-2">
                <p className="text-sm font-medium text-gray-900">
                  {order.service_name || (order.combo_name && order.combo_item_name ? `${order.combo_name} (${order.combo_item_name})` : (order.promotion_package_id
                    ? order.promotion_packages?.name || 'Package'
                    : order.services?.name || order.combo_name || 'N/A'))}
                </p>
                {order.promotion_package_id && (
                  <span className="inline-flex items-center gap-1 px-1.5 py-0.5 bg-purple-100 text-purple-700 text-xs font-medium rounded">
                    <Tag className="w-3 h-3" />
                  </span>
                )}
              </div>
              {isComboOrder && (
                <div className="text-[10px] bg-yellow-50 text-yellow-800 border border-yellow-250 rounded px-1.5 py-0.5 font-medium w-max">
                  Combo Order
                </div>
              )}
            </div>
          </div>
          {/* Link on mobile */}
          <div className="p-2.5 bg-gray-50 rounded-lg border border-gray-200/80 space-y-1">
            <div className="flex items-center justify-between">
              <span className="text-[10px] font-bold uppercase tracking-wider text-gray-500">Link / Target</span>
              {order.link && (
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => handleCopyLink(order.link)}
                    className="inline-flex items-center gap-1 text-[11px] font-medium text-indigo-600 hover:text-indigo-800 bg-white px-2 py-0.5 rounded border border-indigo-200 active:scale-95 transition-transform"
                  >
                    {copiedLink === order.link ? (
                      <>
                        <Check className="w-3 h-3 text-emerald-600" />
                        <span className="text-emerald-700 font-semibold">Copied!</span>
                      </>
                    ) : (
                      <>
                        <Copy className="w-3 h-3" />
                        <span>Copy Link</span>
                      </>
                    )}
                  </button>
                  <a
                    href={order.link.startsWith('http') ? order.link : `https://${order.link}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="p-1 text-gray-500 hover:text-indigo-600 rounded bg-white border border-gray-200 active:scale-95"
                    title="Open link in new tab"
                  >
                    <ExternalLink className="w-3.5 h-3.5" />
                  </a>
                </div>
              )}
            </div>
            {order.link ? (
              <p className="text-xs font-mono text-gray-800 break-all select-all">
                {order.link}
              </p>
            ) : (
              <p className="text-xs text-gray-400 italic">No link provided</p>
            )}
          </div>
          <div>
            <p className="text-xs text-gray-500">Created</p>
            <p className="text-sm text-gray-700">{new Date(order.created_at).toLocaleDateString()} {new Date(order.created_at).toLocaleTimeString()}</p>
          </div>
        </div>
        <div className="pt-3 border-t border-gray-200 space-y-2">
          <Select
            value={order.status || 'pending'}
            onValueChange={(value) => handleOrderStatusUpdate(order.id, value)}
          >
            <SelectTrigger className="w-full min-h-[44px]">
              <SelectValue placeholder="Select status" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="pending">Pending</SelectItem>
              <SelectItem value="in progress">In Progress</SelectItem>
              <SelectItem value="processing">Processing</SelectItem>
              <SelectItem value="partial">Partial</SelectItem>
              <SelectItem value="completed">Completed</SelectItem>
              <SelectItem value="canceled">Canceled</SelectItem>
              <SelectItem value="refunds">Refunds</SelectItem>
              <SelectItem value="refunded">Already Refunded</SelectItem>
              <SelectItem value="submission_failed">Placement Failed</SelectItem>
            </SelectContent>
          </Select>
          {!order.smmgen_order_id && !order.smmcost_order_id &&
            (order.services?.smmgen_service_id || order.services?.smmcost_service_id) &&
            order.status !== 'completed' &&
            order.status !== 'cancelled' &&
            order.status !== 'refunded' && (
              <Button
                onClick={() => handleReorderToSMMGen(order)}
                disabled={reorderMutation.isPending}
                variant="outline"
                size="sm"
                className="w-full min-h-[44px] text-indigo-600 hover:text-indigo-700 border-indigo-300 hover:bg-indigo-50"
                title="Send this order to SMMGen"
              >
                <RotateCcw className={`w-3 h-3 mr-1 ${reorderMutation.isPending ? 'animate-spin' : ''}`} />
                {reorderMutation.isPending ? 'Sending...' : 'Reorder to SMMGen'}
              </Button>
            )}
          {order.status === 'submission_failed' && (
            <Button
              onClick={() => safeRetryMutation.mutate(order.id)}
              disabled={safeRetryMutation.isPending}
              variant="outline"
              size="sm"
              className="w-full min-h-[44px] text-red-600 hover:text-red-700 border-red-300 hover:bg-red-50"
              title="Safely retry placing this order at the provider"
            >
              <RotateCcw className={`w-3 h-3 mr-1 ${safeRetryMutation.isPending ? 'animate-spin' : ''}`} />
              {safeRetryMutation.isPending ? 'Retrying...' : 'Safe Retry'}
            </Button>
          )}
          {(order.status === 'canceled' || order.status === 'cancelled' || order.status === 'submission_failed') &&
            order.refund_status !== 'succeeded' &&
            order.status !== 'refunded' && (
              <Button
                onClick={() => handleRefundOrder(order)}
                variant="outline"
                size="sm"
                disabled={order.refund_status === 'pending'}
                className={`w-full min-h-[44px] ${order.refund_status === 'failed'
                  ? "text-orange-600 hover:text-orange-700 border-orange-300"
                  : order.refund_status === 'pending'
                    ? "text-gray-400 border-gray-300 cursor-not-allowed"
                    : "text-red-600 hover:text-red-700"
                  }`}
                title={order.refund_status === 'pending' ? 'Refund in progress...' : undefined}
              >
                {order.refund_status === 'failed'
                  ? 'Manual Refund'
                  : order.refund_status === 'pending'
                    ? 'Refund Pending...'
                    : 'Refund'}
              </Button>
            )}
          {(order.status === 'canceled' || order.status === 'cancelled' || order.status === 'submission_failed') &&
            (order.refund_status === 'succeeded' || order.status === 'refunded') && (
              <div className="w-full min-h-[44px] flex items-center justify-center text-xs text-gray-500 italic">
                Already Refunded
              </div>
            )}
        </div>
      </div>
    );
  }, [handleOrderStatusUpdate, handleRefundOrder, handleReorderToSMMGen, reorderMutation.isPending]);

  if (isLoading) {
    return (
      <div className="bg-white border border-gray-200 rounded-lg p-4 sm:p-6 shadow-sm">
        <div className="space-y-4">
          <div className="h-8 bg-gray-200 rounded animate-pulse w-1/3"></div>
          <div className="h-12 bg-gray-200 rounded animate-pulse"></div>
          <div className="space-y-2">
            {[1, 2, 3, 4, 5].map((i) => (
              <div key={i} className="h-24 bg-gray-200 rounded animate-pulse"></div>
            ))}
          </div>
        </div>
      </div>
    );
  }

  const useVirtualScroll = paginatedOrders.length > VIRTUAL_SCROLL_THRESHOLD;

  return (
    <div className="bg-white border border-gray-200 rounded-lg p-4 sm:p-6 shadow-sm w-full max-w-full overflow-hidden space-y-6">
      {/* Top Section Tab Selector */}
      <div className="flex border-b border-gray-200 pb-3 gap-2">
        <button
          onClick={() => setActiveTab('standard')}
          className={`px-4 py-2 text-sm font-bold rounded-lg transition-colors ${
            activeTab === 'standard' ? 'bg-indigo-600 text-white shadow-sm' : 'bg-gray-100 text-gray-600 hover:bg-gray-200'
          }`}
        >
          Standard Orders
        </button>
        <button
          onClick={() => setActiveTab('combo')}
          className={`px-4 py-2 text-sm font-bold rounded-lg transition-colors flex items-center gap-2 ${
            activeTab === 'combo' ? 'bg-indigo-600 text-white shadow-sm' : 'bg-gray-100 text-gray-600 hover:bg-gray-200'
          }`}
        >
          Combo Orders Builder
        </button>
      </div>

      {activeTab === 'combo' ? (
        <AdminComboOrdersView />
      ) : (
        <>
          <div className="flex flex-col gap-4 mb-6">
            <div className="flex flex-col sm:flex-row gap-4 items-start sm:items-center justify-between">
              <div className="flex items-center gap-4">
                <h2 className="text-xl sm:text-2xl font-bold text-gray-900">Orders</h2>
                <Button
                  onClick={() => {
                    refetch();
                    if (onRefresh) onRefresh();
                  }}
                  disabled={refreshing}
                  variant="outline"
                  size="sm"
                  className="flex items-center gap-2 min-h-[44px]"
                >
                  <RefreshCw className={`w-4 h-4 ${refreshing ? 'animate-spin' : ''}`} />
                  Refresh
                </Button>
                <Button
                  onClick={handleCheckPendingOrders}
                  disabled={isCheckingStatus || refreshing}
                  variant="outline"
                  size="sm"
                  className="flex items-center gap-2 min-h-[44px]"
                >
                  <CheckCircle2 className={`w-4 h-4 ${isCheckingStatus ? 'animate-spin' : ''}`} />
                  {isCheckingStatus ? 'Checking...' : 'Check Pending Orders'}
                </Button>
              </div>
            </div>
          </div>
        <div className="flex flex-col gap-3">
          <div className="flex flex-col sm:flex-row gap-3">
            <Select
              value={searchType}
              onValueChange={(value) => {
                setSearchType(value);
                setPage(1);
              }}
            >
              <SelectTrigger className="w-full sm:w-48 min-h-[44px]">
                <SelectValue placeholder="Search type" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All</SelectItem>
                <SelectItem value="service_name">Service Name</SelectItem>
                <SelectItem value="package_name">Package Name</SelectItem>
                <SelectItem value="order_id">Order ID</SelectItem>
                <SelectItem value="user_name">User Name</SelectItem>
                <SelectItem value="user_info">User Info</SelectItem>
                <SelectItem value="link">Link</SelectItem>
              </SelectContent>
            </Select>
            <div className="relative flex-1">
              <Search className="absolute left-3 top-1/2 transform -translate-y-1/2 text-gray-400 w-5 h-5" />
              <Input
                placeholder="Search by order ID, username, email, phone, service name, package name, or link..."
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                className="pl-11 h-12 text-base"
              />
            </div>
          </div>
          <div className="flex flex-col sm:flex-row gap-3">
            <div className="flex-1">
              <Input
                type="date"
                placeholder="Filter by date"
                value={dateFilter}
                onChange={(e) => {
                  setDateFilter(e.target.value);
                  setPage(1);
                }}
                className="w-full h-12 text-base"
              />
            </div>
            <Select value={statusFilter} onValueChange={(value) => {
              setStatusFilter(value);
              setPage(1);
            }}>
              <SelectTrigger className="w-full sm:w-48 min-h-[44px]">
                <Filter className="w-4 h-4 mr-2" />
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All Status</SelectItem>
                <SelectItem value="failed_to_smmgen">⚠️ Failed to SMMGen</SelectItem>
                <SelectItem value="pending">Pending</SelectItem>
                <SelectItem value="in progress">In Progress</SelectItem>
                <SelectItem value="processing">Processing</SelectItem>
                <SelectItem value="partial">Partial</SelectItem>
                <SelectItem value="completed">Completed</SelectItem>
                <SelectItem value="canceled">Canceled</SelectItem>
                <SelectItem value="refunds">Refunds</SelectItem>
                <SelectItem value="refunded">Already Refunded</SelectItem>
                <SelectItem value="submission_failed">Placement Failed</SelectItem>
              </SelectContent>
            </Select>
          </div>
        </div>

      {isLoading && paginatedOrders.length === 0 ? (
        <div className="space-y-2">
          {[1, 2, 3, 4, 5].map((i) => (
            <div key={i} className="h-24 bg-gray-200 rounded animate-pulse"></div>
          ))}
        </div>
      ) : paginatedOrders.length === 0 ? (
        <p className="text-gray-600 text-center py-8">
          {searchType === 'service_name' && searchTerm
            ? `No orders found for service: ${searchTerm}`
            : searchType === 'package_name' && searchTerm
              ? `No orders found for package: ${searchTerm}`
              : searchType === 'user_name' && searchTerm
                ? `No orders found for user: ${searchTerm}`
                : 'No orders found'}
        </p>
      ) : (
        <>
          <ResponsiveTable
            items={paginatedOrders}
            renderTableHeader={renderTableHeader}
            renderTableRow={renderTableRow}
            renderCard={renderMobileCard}
            useVirtualScroll={useVirtualScroll}
            emptyMessage="No orders found"
            minTableWidth="1500px"
            itemHeight={100}
          />

          <div className="flex items-center justify-between mt-4">
            <div className="text-sm text-gray-600">
              Showing {(page - 1) * ITEMS_PER_PAGE + 1} to {Math.min(page * ITEMS_PER_PAGE, displayTotal)} of {displayTotal} orders
              {isFetching && (
                <span className="ml-2 text-xs text-gray-500">(Loading...)</span>
              )}
            </div>
            <div className="flex items-center gap-2">
              <Button
                onClick={() => setPage(prev => Math.max(1, prev - 1))}
                disabled={page === 1}
                variant="outline"
                size="sm"
              >
                Previous
              </Button>
              <div className="flex items-center gap-1">
                {Array.from({ length: Math.min(5, totalPages) }, (_, i) => {
                  let pageNum;
                  if (totalPages <= 5) {
                    pageNum = i + 1;
                  } else if (page <= 3) {
                    pageNum = i + 1;
                  } else if (page >= totalPages - 2) {
                    pageNum = totalPages - 4 + i;
                  } else {
                    pageNum = page - 2 + i;
                  }
                  return (
                    <Button
                      key={pageNum}
                      onClick={() => setPage(pageNum)}
                      variant={page === pageNum ? "default" : "outline"}
                      size="sm"
                      className={page === pageNum ? "bg-indigo-600 hover:bg-indigo-700 text-white" : ""}
                    >
                      {pageNum}
                    </Button>
                  );
                })}
              </div>
              <Button
                onClick={() => setPage(prev => Math.min(totalPages, prev + 1))}
                disabled={page === totalPages}
                variant="outline"
                size="sm"
              >
                Next
              </Button>
            </div>
          </div>
        </>
      )}
    </>
  )}

      {/* Detail Modals */}
      <OrderErrorModal
        isOpen={!!errorModalOrder}
        onClose={() => setErrorModalOrder(null)}
        orderId={errorModalOrder?.id}
        errorDetails={errorModalOrder?.provider_error_details}
      />
    </div>
  );
});

AdminOrders.displayName = 'AdminOrders';

export default AdminOrders;


