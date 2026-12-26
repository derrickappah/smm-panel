import React, { memo, useState, useMemo, useCallback, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { supabase } from '@/lib/supabase';
import { useDebounce } from '@/hooks/useDebounce';
import { useUpdateOrder } from '@/hooks/useAdminOrders';
import { processManualRefund } from '@/lib/refunds';
import { getNextAutoCompleteDelayMs } from '@/lib/autoCompleteConfig';
import {
  formatWatchDuration,
  getWatchStatusMeta,
  getAutoCompleteCountdownMeta,
  getAdminProcessedMeta,
  applyOptimisticAdminProcessed,
} from '@/lib/mandatoryVideoOrders';
import { formatOrderQuantityDisplay, hasVariableQuantityRange } from '@/lib/packageQuantityRange';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Checkbox } from '@/components/ui/checkbox';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from '@/components/ui/dialog';
import {
  Video,
  PlayCircle,
  RefreshCw,
  Search,
  CheckCircle2,
  Clock,
  AlertTriangle,
  Copy,
  Check,
  ExternalLink,
  RotateCcw,
  Settings2,
  Eye,
  Timer,
  Package,
  Tag,
  Globe,
  ClipboardCheck,
  Undo2,
  CheckSquare,
  ChevronDown,
} from 'lucide-react';
import { toast } from 'sonner';

const PAGE_SIZE = 50;

const ORDER_STATUS_OPTIONS = [
  { value: 'pending', label: 'Pending' },
  { value: 'processing', label: 'Processing' },
  { value: 'in progress', label: 'In Progress' },
  { value: 'partial', label: 'Partial' },
  { value: 'completed', label: 'Completed' },
  { value: 'canceled', label: 'Canceled' },
  { value: 'refunds', label: 'Refunds' },
  { value: 'refunded', label: 'Refunded' },
  { value: 'submission_failed', label: 'Placement Failed' },
];

const normalizeOrderStatus = (status) => {
  const normalized = String(status || 'pending').trim().toLowerCase();
  if (!normalized) return 'pending';
  if (normalized === 'cancelled') return 'canceled';
  return normalized;
};

const getStatusOptionsForOrder = (status) => {
  const normalized = normalizeOrderStatus(status);
  if (ORDER_STATUS_OPTIONS.some((opt) => opt.value === normalized)) {
    return ORDER_STATUS_OPTIONS;
  }
  return [...ORDER_STATUS_OPTIONS, { value: normalized, label: normalized }];
};

const ORDER_STATUS_BADGE = {
  completed: 'bg-emerald-100 text-emerald-800 border-emerald-200',
  processing: 'bg-indigo-100 text-indigo-800 border-indigo-200',
  'in progress': 'bg-blue-100 text-blue-800 border-blue-200',
  pending: 'bg-amber-100 text-amber-800 border-amber-200',
  partial: 'bg-orange-100 text-orange-800 border-orange-200',
  canceled: 'bg-rose-100 text-rose-800 border-rose-200',
  cancelled: 'bg-rose-100 text-rose-800 border-rose-200',
  refunded: 'bg-gray-100 text-gray-800 border-gray-300',
  refunds: 'bg-purple-100 text-purple-800 border-purple-200',
  submission_failed: 'bg-red-100 text-red-800 border-red-200',
};

const getStatusBadgeClass = (status) =>
  ORDER_STATUS_BADGE[String(status || '').toLowerCase()] || 'bg-gray-100 text-gray-800 border-gray-200';

const formatOrderDate = (iso) => {
  if (!iso) return 'N/A';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return 'N/A';
  return d.toLocaleString();
};

const isFinalizedStatus = (status) =>
  ['completed', 'canceled', 'cancelled', 'refunded', 'partial'].includes(String(status || '').toLowerCase());

async function fetchFallbackFromSupabase({
  page,
  statusFilter,
  videoWatchFilter,
  videoTargetFilter,
  adminProcessedFilter = 'all',
  dateFilter,
  searchTerm,
}) {
  const from = page * PAGE_SIZE;
  const to = from + PAGE_SIZE - 1;

  let watchQuery = supabase
    .from('post_order_video_watches')
    .select(
      'id, user_id, order_id, service_id, promotion_package_id, source_type, video_url, video_title, watched_seconds, duration_seconds, max_progress, completed, completed_at, dismissed_on_error, created_at, updated_at',
      { count: 'exact' }
    )
    .order('created_at', { ascending: false });

  if (videoWatchFilter === 'watched') watchQuery = watchQuery.eq('completed', true);
  else if (videoWatchFilter === 'pending') watchQuery = watchQuery.eq('completed', false).eq('dismissed_on_error', false);
  else if (videoWatchFilter === 'dismissed') watchQuery = watchQuery.eq('dismissed_on_error', true);

  if (videoTargetFilter === 'global') watchQuery = watchQuery.eq('source_type', 'global');
  else if (videoTargetFilter.startsWith('service:')) {
    watchQuery = watchQuery.eq('service_id', videoTargetFilter.slice('service:'.length));
  } else if (videoTargetFilter.startsWith('package:')) {
    watchQuery = watchQuery.eq('promotion_package_id', videoTargetFilter.slice('package:'.length));
  }

  const { data: watchRows, count, error: watchError } = await watchQuery.range(from, to);

  if (watchError) {
    return {
      orders: [],
      total: 0,
      catalog: { services: [], packages: [], serviceSchemaReady: false },
      summary: { watchTableReady: false, schemaReady: false, totalWatches: 0, watchedCount: 0, pendingWatchCount: 0, dismissedCount: 0 },
    };
  }

  const orderIds = (watchRows || []).map((w) => String(w.order_id));
  let ordersData = [];
  let adminProcessedSchemaReady = true;
  if (orderIds.length > 0) {
    let { data, error: ordErr } = await supabase
      .from('orders')
      .select(
        'id, api_order_id, user_id, service_id, promotion_package_id, link, quantity, total_cost, status, service_name, created_at, completed_at, refund_status, auto_complete_at, admin_processed, admin_processed_at, admin_processed_by, admin_processed_by_name, services(id, name, platform, post_order_video_enabled, post_order_video_title, post_order_video_url, auto_complete_enabled, auto_complete_minutes), promotion_packages(id, name, platform, post_order_video_enabled, post_order_video_title, post_order_video_url, auto_complete_enabled, auto_complete_minutes), profiles(name, email, phone_number)'
      )
      .in('id', orderIds);

    if (ordErr && String(ordErr.message || '').toLowerCase().includes('admin_processed')) {
      adminProcessedSchemaReady = false;
      const retry = await supabase
        .from('orders')
        .select(
          'id, api_order_id, user_id, service_id, promotion_package_id, link, quantity, total_cost, status, service_name, created_at, completed_at, refund_status, auto_complete_at, services(id, name, platform, post_order_video_enabled, post_order_video_title, post_order_video_url, auto_complete_enabled, auto_complete_minutes), promotion_packages(id, name, platform, post_order_video_enabled, post_order_video_title, post_order_video_url, auto_complete_enabled, auto_complete_minutes), profiles(name, email, phone_number)'
        )
        .in('id', orderIds);
      data = retry.data;
    }

    ordersData = data || [];
  }

  const orderMap = new Map(ordersData.map((o) => [String(o.id), o]));
  let merged = (watchRows || [])
    .map((w) => {
      const order = orderMap.get(String(w.order_id));
      if (!order) return null;
      return { ...order, video_watch: w };
    })
    .filter(Boolean);

  if (adminProcessedSchemaReady && adminProcessedFilter && adminProcessedFilter !== 'all') {
    merged = merged.filter((o) => {
      const meta = getAdminProcessedMeta(o);
      return adminProcessedFilter === 'processed'
        ? meta.isProcessed
        : !meta.isProcessed && !meta.isExcluded;
    });
  }
  if (statusFilter && statusFilter !== 'all') {
    merged = merged.filter((o) => String(o.status || '').toLowerCase() === statusFilter.toLowerCase());
  }
  if (dateFilter) {
    merged = merged.filter((o) => String(o.created_at || '').startsWith(dateFilter));
  }
  if (searchTerm && searchTerm.trim()) {
    const needle = searchTerm.trim().toLowerCase();
    merged = merged.filter((o) => {
      const hay = `${o.id} ${o.link || ''} ${o.service_name || ''} ${o.services?.name || ''} ${o.promotion_packages?.name || ''} ${o.profiles?.email || ''} ${o.profiles?.name || ''}`.toLowerCase();
      return hay.includes(needle);
    });
  }

  return {
    orders: merged,
    total: count || merged.length,
    catalog: { services: [], packages: [], serviceSchemaReady: true },
    summary: {
      watchTableReady: true,
      schemaReady: true,
      adminProcessedSchemaReady,
      totalWatches: count || merged.length,
      watchedCount: merged.filter((o) => o.video_watch?.completed).length,
      pendingWatchCount: merged.filter((o) => o.video_watch && !o.video_watch.completed && !o.video_watch.dismissed_on_error).length,
      dismissedCount: merged.filter((o) => o.video_watch?.dismissed_on_error).length,
      adminProcessedCount: merged.filter((o) => o.admin_processed).length,
      needsProcessingCount: merged.filter((o) => {
        const meta = getAdminProcessedMeta(o);
        return !meta.isProcessed && !meta.isExcluded;
      }).length,
    },
  };
}

const AdminMandatoryVideoOrders = memo(({ onRefresh, refreshing = false }) => {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const updateOrderMutation = useUpdateOrder();

  const [orders, setOrders] = useState([]);
  const [totalCount, setTotalCount] = useState(0);
  const [catalog, setCatalog] = useState({ services: [], packages: [], serviceSchemaReady: true });
  const [summary, setSummary] = useState({
    watchTableReady: true,
    schemaReady: true,
    adminProcessedSchemaReady: true,
    totalWatches: 0,
    watchedCount: 0,
    pendingWatchCount: 0,
    dismissedCount: 0,
    adminProcessedCount: 0,
    needsProcessingCount: 0,
  });

  const [loading, setLoading] = useState(true);
  const [syncingDue, setSyncingDue] = useState(false);
  const [page, setPage] = useState(0);

  const [statusFilter, setStatusFilter] = useState('all');
  const [videoWatchFilter, setVideoWatchFilter] = useState('all');
  const [videoTargetFilter, setVideoTargetFilter] = useState('all');
  const [adminProcessedFilter, setAdminProcessedFilter] = useState('all');
  const [dateFilter, setDateFilter] = useState('');
  const [searchInput, setSearchInput] = useState('');
  const debouncedSearch = useDebounce(searchInput, 350);

  const [copiedId, setCopiedId] = useState(null);
  const [previewVideo, setPreviewVideo] = useState(null);
  const [updatingOrderId, setUpdatingOrderId] = useState(null);
  const [selectedOrderIds, setSelectedOrderIds] = useState(() => new Set());
  const [nowMs, setNowMs] = useState(() => Date.now());

  const fetchOrders = useCallback(async () => {
    setLoading(true);
    try {
      const { data: { session } } = await supabase.auth.getSession();
      const token = session?.access_token;

      if (token) {
        const res = await fetch('/api/admin/orders-list', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({
            page,
            limit: PAGE_SIZE,
            statusFilter,
            dateFilter,
            searchTerm: debouncedSearch,
            searchType: 'all',
            mandatoryVideoOnly: true,
            videoWatchFilter,
            videoTargetFilter,
            adminProcessedFilter,
          }),
        });

        if (res.ok) {
          const json = await res.json();
          if (json.success) {
            setOrders(json.orders || []);
            setTotalCount(json.total || 0);
            if (json.catalog) setCatalog(json.catalog);
            if (json.summary) setSummary((prev) => ({ ...prev, ...json.summary }));
            setLoading(false);
            return;
          }
        }
      }

      const fallback = await fetchFallbackFromSupabase({
        page,
        statusFilter,
        videoWatchFilter,
        videoTargetFilter,
        adminProcessedFilter,
        dateFilter,
        searchTerm: debouncedSearch,
      });
      setOrders(fallback.orders);
      setTotalCount(fallback.total);
      setCatalog(fallback.catalog);
      setSummary((prev) => ({ ...prev, ...fallback.summary }));
    } catch (err) {
      console.error('[AdminMandatoryVideoOrders] Fetch failed:', err);
      toast.error(err?.message || 'Failed to load mandatory video service orders');
    } finally {
      setLoading(false);
    }
  }, [page, statusFilter, dateFilter, debouncedSearch, videoWatchFilter, videoTargetFilter, adminProcessedFilter]);

  useEffect(() => {
    fetchOrders();
  }, [fetchOrders]);

  // Reset to page 0 and clear bulk selection whenever filters change
  useEffect(() => {
    setPage(0);
    setSelectedOrderIds(new Set());
  }, [statusFilter, dateFilter, debouncedSearch, videoWatchFilter, videoTargetFilter, adminProcessedFilter]);

  useEffect(() => {
    setSelectedOrderIds(new Set());
  }, [page]);

  // Live 1s countdown tick while any visible order has an active auto-complete timer
  const hasActiveCountdown = useMemo(
    () =>
      orders.some(
        (o) =>
          o?.auto_complete_at &&
          !isFinalizedStatus(o.status) &&
          new Date(o.auto_complete_at).getTime() > nowMs
      ),
    [orders, nowMs]
  );

  useEffect(() => {
    if (!hasActiveCountdown) return undefined;
    const interval = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(interval);
  }, [hasActiveCountdown]);

  // Schedule an automatic refresh right after the soonest auto_complete_at deadline elapses
  useEffect(() => {
    const delayMs = getNextAutoCompleteDelayMs(orders);
    if (delayMs === null) return undefined;
    const timer = setTimeout(() => {
      setNowMs(Date.now());
      fetchOrders();
    }, delayMs);
    return () => clearTimeout(timer);
  }, [orders, fetchOrders]);

  const handleSyncDueOrders = useCallback(async () => {
    setSyncingDue(true);
    try {
      await fetchOrders();
      if (onRefresh) onRefresh();
      toast.success('Synced auto-complete timers & mandatory video orders');
    } finally {
      setSyncingDue(false);
    }
  }, [fetchOrders, onRefresh]);

  const handleCopy = useCallback(async (text, key) => {
    try {
      await navigator.clipboard.writeText(String(text));
      setCopiedId(key);
      setTimeout(() => setCopiedId((prev) => (prev === key ? null : prev)), 1500);
    } catch {
      toast.error('Failed to copy');
    }
  }, []);

  const handleStatusChange = useCallback(
    async (order, newStatus) => {
      setUpdatingOrderId(order.id);
      try {
        const updates = { status: newStatus };
        if (newStatus === 'completed' && !order.completed_at) {
          updates.completed_at = new Date().toISOString();
        }
        await updateOrderMutation.mutateAsync({ orderId: order.id, updates });
        setOrders((prev) =>
          prev.map((o) => (o.id === order.id ? { ...o, ...updates } : o))
        );
        queryClient.invalidateQueries({ queryKey: ['admin', 'orders'] });
        toast.success(`Order #${String(order.id).slice(0, 8)} updated to ${newStatus}`);
      } catch (err) {
        toast.error(err?.message || 'Failed to update order status');
      } finally {
        setUpdatingOrderId(null);
      }
    },
    [updateOrderMutation, queryClient]
  );

  const handleManualRefundOrder = useCallback(
    async (order) => {
      if (!window.confirm(`Refund order #${String(order.id).slice(0, 8)} (₵${Number(order.total_cost || 0).toFixed(2)})?`)) {
        return;
      }
      setUpdatingOrderId(order.id);
      try {
        const res = await processManualRefund(order);
        if (res?.success) {
          setOrders((prev) =>
            prev.map((o) =>
              o.id === order.id ? { ...o, status: 'refunded', refund_status: 'succeeded' } : o
            )
          );
          toast.success('Order refunded successfully');
          fetchOrders();
        } else {
          toast.error(res?.error || 'Failed to process refund');
        }
      } catch (err) {
        toast.error(err?.message || 'Refund failed');
      } finally {
        setUpdatingOrderId(null);
      }
    },
    [fetchOrders]
  );

  const handleToggleAdminProcessed = useCallback(
    async (orderIdsInput, nextProcessed) => {
      const ids = Array.from(
        new Set(
          (Array.isArray(orderIdsInput) ? orderIdsInput : [orderIdsInput])
            .map((id) => String(id || '').trim())
            .filter(Boolean)
        )
      );
      if (ids.length === 0) return;

      const isSingle = ids.length === 1;
      const targetProcessed = Boolean(nextProcessed);
      const idSet = new Set(ids);

      // Snapshot previous state for atomic rollback on failure
      const previousOrders = orders;
      const previousTotalCount = totalCount;

      const optimistic = applyOptimisticAdminProcessed(orders, {
        orderIds: ids,
        processed: targetProcessed,
        adminName: 'You',
        processedAt: new Date().toISOString(),
        adminProcessedFilter,
      });

      setOrders(optimistic.orders);
      setSummary((prev) => ({
        ...prev,
        adminProcessedCount: Math.max(0, (prev.adminProcessedCount ?? 0) + optimistic.processedDelta),
        needsProcessingCount: Math.max(0, (prev.needsProcessingCount ?? 0) + optimistic.needsDelta),
      }));
      if (optimistic.visibleRemovedCount > 0) {
        setTotalCount((prev) => Math.max(0, prev - optimistic.visibleRemovedCount));
      }
      if (!isSingle) {
        setSelectedOrderIds(new Set());
      } else {
        setSelectedOrderIds((prev) => {
          if (!prev.has(ids[0]) || optimistic.visibleRemovedCount === 0) return prev;
          const next = new Set(prev);
          next.delete(ids[0]);
          return next;
        });
      }

      const rollbackOptimistic = () => {
        const previousById = new Map(previousOrders.map((o) => [String(o.id), o]));
        setOrders((current) => {
          // Restore any removed rows or revert modified rows cleanly without clobbering unrelated concurrent edits
          if (optimistic.visibleRemovedCount > 0) {
            return previousOrders;
          }
          return current.map((o) => (idSet.has(String(o.id)) ? previousById.get(String(o.id)) || o : o));
        });
        setSummary((prev) => ({
          ...prev,
          adminProcessedCount: Math.max(0, (prev.adminProcessedCount ?? 0) - optimistic.processedDelta),
          needsProcessingCount: Math.max(0, (prev.needsProcessingCount ?? 0) - optimistic.needsDelta),
        }));
        if (optimistic.visibleRemovedCount > 0) {
          setTotalCount(previousTotalCount);
        }
      };

      try {
        const { data: { session } } = await supabase.auth.getSession();
        const token = session?.access_token;
        let updatedRows = null;

        if (token) {
          try {
            const res = await fetch('/api/admin/orders-list', {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                Authorization: `Bearer ${token}`,
              },
              body: JSON.stringify({
                action: 'set_admin_processed',
                orderIds: ids,
                processed: targetProcessed,
              }),
            });

            const json = await res.json().catch(() => ({}));
            if (res.status === 409 || json?.migrationRequired) {
              rollbackOptimistic();
              setSummary((prev) => ({ ...prev, adminProcessedSchemaReady: false }));
              toast.error(
                json?.error ||
                  'Please run supabase/migrations/20261117_admin_processed_orders.sql in Supabase SQL Editor first.'
              );
              return;
            }

            if (res.ok && json?.success) {
              updatedRows = json.updatedOrders || [];
            }
          } catch (apiErr) {
            console.warn('[AdminMandatoryVideoOrders] API processed update failed, trying direct Supabase:', apiErr);
          }
        }

        if (!updatedRows) {
          const adminName =
            session?.user?.user_metadata?.name || session?.user?.email || 'Admin';
          const payload = targetProcessed
            ? {
                admin_processed: true,
                admin_processed_at: new Date().toISOString(),
                admin_processed_by: session?.user?.id || null,
                admin_processed_by_name: adminName,
              }
            : {
                admin_processed: false,
                admin_processed_at: null,
                admin_processed_by: null,
                admin_processed_by_name: null,
              };

          const { data: directData, error: directErr } = await supabase
            .from('orders')
            .update(payload)
            .in('id', ids)
            .select('id, admin_processed, admin_processed_at, admin_processed_by, admin_processed_by_name');

          if (directErr) {
            if (String(directErr.message || '').toLowerCase().includes('admin_processed')) {
              rollbackOptimistic();
              setSummary((prev) => ({ ...prev, adminProcessedSchemaReady: false }));
              toast.error(
                'Database migration required: run supabase/migrations/20261117_admin_processed_orders.sql in Supabase SQL Editor.'
              );
              return;
            }
            throw directErr;
          }
          updatedRows = directData || [];
        }

        // Silently reconcile authoritative server fields without reloading the table
        if (updatedRows.length > 0) {
          const updatedById = new Map(updatedRows.map((row) => [String(row.id), row]));
          setOrders((prev) =>
            prev.map((o) => {
              const updated = updatedById.get(String(o.id));
              return updated ? { ...o, ...updated } : o;
            })
          );
        }

        toast.success(
          ids.length === 1
            ? targetProcessed
              ? `Order #${ids[0].slice(0, 8)} marked as processed`
              : `Order #${ids[0].slice(0, 8)} marked as unprocessed`
            : targetProcessed
              ? `${ids.length} orders marked as processed`
              : `${ids.length} orders marked as unprocessed`
        );
      } catch (err) {
        rollbackOptimistic();
        toast.error(err?.message || 'Failed to update processed status');
      }
    },
    [orders, totalCount, adminProcessedFilter]
  );

  const toggleSelectOrder = useCallback((orderId, checked) => {
    const id = String(orderId);
    setSelectedOrderIds((prev) => {
      const next = new Set(prev);
      if (checked) next.add(id);
      else next.delete(id);
      return next;
    });
  }, []);

  const allVisibleSelected = useMemo(
    () => orders.length > 0 && orders.every((o) => selectedOrderIds.has(String(o.id))),
    [orders, selectedOrderIds]
  );

  const toggleSelectAllVisible = useCallback(
    (checked) => {
      if (!checked) {
        setSelectedOrderIds(new Set());
        return;
      }
      setSelectedOrderIds(new Set(orders.map((o) => String(o.id))));
    },
    [orders]
  );

  const resetFilters = useCallback(() => {
    setStatusFilter('all');
    setVideoWatchFilter('all');
    setVideoTargetFilter('all');
    setAdminProcessedFilter('all');
    setDateFilter('');
    setSearchInput('');
    setSelectedOrderIds(new Set());
    setPage(0);
  }, []);

  const activeAutoCompletingOnPage = useMemo(
    () =>
      orders.filter((o) => o.auto_complete_at && !isFinalizedStatus(o.status)).length,
    [orders]
  );

  const totalPages = Math.max(1, Math.ceil(totalCount / PAGE_SIZE));

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="bg-white border border-gray-200 rounded-xl p-5 shadow-sm">
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
          <div className="flex items-start gap-3">
            <div className="p-2.5 rounded-xl bg-indigo-50 text-indigo-600 border border-indigo-100 shrink-0">
              <PlayCircle className="w-6 h-6" />
            </div>
            <div>
              <div className="flex items-center gap-2 flex-wrap">
                <h2 className="text-xl font-bold text-gray-900">
                  Mandatory Video Service Orders
                </h2>
                <span className="text-xs font-medium px-2.5 py-0.5 rounded-full bg-indigo-100 text-indigo-700 border border-indigo-200">
                  90% Watch Lock + Auto-Complete
                </span>
              </div>
              <p className="text-sm text-gray-600 mt-1">
                Track customer video completion progress, watch statuses, auto-completion countdowns, and fulfillment for mandatory post-order video services and packages.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Button
              variant="outline"
              size="sm"
              onClick={() => navigate('/admin/services')}
              className="gap-1.5"
            >
              <Settings2 className="w-4 h-4" />
              Video Services ({catalog.services?.length || 0})
            </Button>
            <Button
              variant="outline"
              size="sm"
              onClick={() => navigate('/admin/promotion-packages')}
              className="gap-1.5"
            >
              <Tag className="w-4 h-4" />
              Packages ({catalog.packages?.length || 0})
            </Button>
            <Button
              variant="outline"
              size="sm"
              onClick={() => navigate('/admin/payment-methods')}
              className="gap-1.5"
            >
              <Globe className="w-4 h-4" />
              Global Fallback
            </Button>
            <Button
              size="sm"
              onClick={handleSyncDueOrders}
              disabled={syncingDue || loading || refreshing}
              className="gap-1.5 bg-indigo-600 hover:bg-indigo-700 text-white"
            >
              <RefreshCw className={`w-4 h-4 ${syncingDue || loading ? 'animate-spin' : ''}`} />
              Sync &amp; Refresh
            </Button>
          </div>
        </div>
      </div>

      {/* Pre-migration warning if SQL migrations haven't been run yet */}
      {(summary.schemaReady === false || summary.adminProcessedSchemaReady === false) && (
        <div className="bg-amber-50 border border-amber-300 rounded-xl p-4 flex items-start gap-3">
          <AlertTriangle className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
          <div className="text-sm text-amber-900">
            <p className="font-semibold">Database migration required on live Supabase</p>
            <p className="mt-0.5 text-amber-800">
              One or more mandatory video, auto-complete, or admin processing columns/tables are not yet created in Supabase. Run{' '}
              {summary.schemaReady === false && (
                <>
                  <code className="px-1.5 py-0.5 rounded bg-amber-100 text-amber-950 text-xs">
                    supabase/migrations/20261115_post_order_mandatory_videos.sql
                  </code>
                  {', '}
                  <code className="px-1.5 py-0.5 rounded bg-amber-100 text-amber-950 text-xs">
                    supabase/migrations/20261116_auto_complete_orders.sql
                  </code>
                  {summary.adminProcessedSchemaReady === false ? ', and ' : ''}
                </>
              )}
              {summary.adminProcessedSchemaReady === false && (
                <code className="px-1.5 py-0.5 rounded bg-amber-100 text-amber-950 text-xs">
                  supabase/migrations/20261117_admin_processed_orders.sql
                </code>
              )}{' '}
              in Supabase Dashboard → SQL Editor.
            </p>
          </div>
        </div>
      )}

      {/* Summary Stats */}
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-4">
        <button
          type="button"
          onClick={() =>
            setAdminProcessedFilter((prev) => (prev === 'unprocessed' ? 'all' : 'unprocessed'))
          }
          className={`text-left bg-white rounded-xl p-4 shadow-sm border transition-all ${
            adminProcessedFilter === 'unprocessed'
              ? 'border-amber-500 ring-2 ring-amber-200'
              : 'border-amber-200 hover:border-amber-400'
          }`}
        >
          <div className="flex items-center justify-between text-xs font-medium text-amber-800">
            <span>Needs Processing</span>
            <ClipboardCheck className="w-4 h-4 text-amber-600" />
          </div>
          <div className="mt-2 text-2xl font-bold text-amber-700">
            {summary.needsProcessingCount ?? 0}
          </div>
          <p className="mt-1 text-xs text-gray-600">
            {summary.adminProcessedCount ?? 0} processed by admin • Click to filter
          </p>
        </button>

        <div className="bg-white border border-gray-200 rounded-xl p-4 shadow-sm">
          <div className="flex items-center justify-between text-xs font-medium text-gray-500">
            <span>Filtered Orders</span>
            <Video className="w-4 h-4 text-indigo-500" />
          </div>
          <div className="mt-2 text-2xl font-bold text-gray-900">{totalCount}</div>
          <p className="mt-1 text-xs text-gray-500">
            {summary.totalWatches} total watch logs recorded
          </p>
        </div>

        <div className="bg-white border border-emerald-200 rounded-xl p-4 shadow-sm">
          <div className="flex items-center justify-between text-xs font-medium text-emerald-700">
            <span>Watched (&gt;= 90%)</span>
            <CheckCircle2 className="w-4 h-4 text-emerald-600" />
          </div>
          <div className="mt-2 text-2xl font-bold text-emerald-700">
            {summary.watchedCount}
          </div>
          <p className="mt-1 text-xs text-gray-500">
            Users who completed the video lock
          </p>
        </div>

        <div className="bg-white border border-amber-200 rounded-xl p-4 shadow-sm">
          <div className="flex items-center justify-between text-xs font-medium text-amber-700">
            <span>Pending Watch</span>
            <Clock className="w-4 h-4 text-amber-600" />
          </div>
          <div className="mt-2 text-2xl font-bold text-amber-700">
            {summary.pendingWatchCount}
          </div>
          <p className="mt-1 text-xs text-gray-500">
            Dismissed on error: {summary.dismissedCount}
          </p>
        </div>

        <div className="bg-white border border-blue-200 rounded-xl p-4 shadow-sm">
          <div className="flex items-center justify-between text-xs font-medium text-blue-700">
            <span>Active Auto-Complete Timers</span>
            <Timer className="w-4 h-4 text-blue-600" />
          </div>
          <div className="mt-2 text-2xl font-bold text-blue-700">
            {activeAutoCompletingOnPage}
          </div>
          <p className="mt-1 text-xs text-gray-500">
            Counting down on current page
          </p>
        </div>
      </div>

      {/* Configured Video Services & Packages Quick Filter Chips */}
      {(catalog.services?.length > 0 || catalog.packages?.length > 0) && (
        <div className="bg-white border border-gray-200 rounded-xl p-4 shadow-sm">
          <div className="flex items-center justify-between gap-2 mb-2.5">
            <span className="text-xs font-semibold uppercase tracking-wide text-gray-500">
              Configured Mandatory Video Services &amp; Packages
            </span>
            {videoTargetFilter !== 'all' && (
              <button
                type="button"
                onClick={() => setVideoTargetFilter('all')}
                className="text-xs font-medium text-indigo-600 hover:underline"
              >
                Show all video targets
              </button>
            )}
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => setVideoTargetFilter(videoTargetFilter === 'global' ? 'all' : 'global')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium border transition-colors ${
                videoTargetFilter === 'global'
                  ? 'bg-indigo-600 text-white border-indigo-600'
                  : 'bg-gray-50 text-gray-700 border-gray-200 hover:bg-gray-100'
              }`}
            >
              <Globe className="w-3.5 h-3.5" />
              Global Fallback
            </button>

            {(catalog.services || []).map((svc) => {
              const key = `service:${svc.id}`;
              const active = videoTargetFilter === key;
              return (
                <button
                  key={svc.id}
                  type="button"
                  onClick={() => setVideoTargetFilter(active ? 'all' : key)}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium border transition-colors ${
                    active
                      ? 'bg-indigo-600 text-white border-indigo-600'
                      : 'bg-indigo-50/70 text-indigo-900 border-indigo-200 hover:bg-indigo-100'
                  }`}
                >
                  <Package className="w-3.5 h-3.5 shrink-0" />
                  <span className="truncate max-w-[200px]">{svc.name}</span>
                  {svc.auto_complete_enabled && (
                    <span
                      className={`px-1.5 py-0.2 rounded text-[10px] font-semibold ${
                        active ? 'bg-indigo-500 text-white' : 'bg-white text-indigo-700 border border-indigo-200'
                      }`}
                    >
                      Auto {svc.auto_complete_minutes ?? 1}m
                    </span>
                  )}
                </button>
              );
            })}

            {(catalog.packages || []).map((pkg) => {
              const key = `package:${pkg.id}`;
              const active = videoTargetFilter === key;
              return (
                <button
                  key={pkg.id}
                  type="button"
                  onClick={() => setVideoTargetFilter(active ? 'all' : key)}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium border transition-colors ${
                    active
                      ? 'bg-purple-600 text-white border-purple-600'
                      : 'bg-purple-50/70 text-purple-900 border-purple-200 hover:bg-purple-100'
                  }`}
                >
                  <Tag className="w-3.5 h-3.5 shrink-0" />
                  <span className="truncate max-w-[200px]">{pkg.name}</span>
                  {pkg.auto_complete_enabled && (
                    <span
                      className={`px-1.5 py-0.2 rounded text-[10px] font-semibold ${
                        active ? 'bg-purple-500 text-white' : 'bg-white text-purple-700 border border-purple-200'
                      }`}
                    >
                      Auto {pkg.auto_complete_minutes ?? 1}m
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* Filter Bar */}
      <div className="bg-white border border-gray-200 rounded-xl p-4 shadow-sm space-y-3">
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-7 gap-3">
          <div className="relative xl:col-span-2">
            <Search className="w-4 h-4 text-gray-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <Input
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              placeholder="Search order ID, email, user, link, service..."
              className="pl-9"
            />
          </div>

          <Select value={adminProcessedFilter} onValueChange={setAdminProcessedFilter}>
            <SelectTrigger>
              <SelectValue placeholder="Admin Processing" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All Processing States</SelectItem>
              <SelectItem value="unprocessed">Needs Processing</SelectItem>
              <SelectItem value="processed">Processed by Admin</SelectItem>
            </SelectContent>
          </Select>

          <Select value={videoWatchFilter} onValueChange={setVideoWatchFilter}>
            <SelectTrigger>
              <SelectValue placeholder="Video Watch State" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All Watch States</SelectItem>
              <SelectItem value="watched">Watched (&gt;= 90%)</SelectItem>
              <SelectItem value="pending">Pending Watch</SelectItem>
              <SelectItem value="dismissed">Dismissed (Error)</SelectItem>
            </SelectContent>
          </Select>

          <Select value={statusFilter} onValueChange={setStatusFilter}>
            <SelectTrigger>
              <SelectValue placeholder="Order Status" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All Order Statuses</SelectItem>
              <SelectItem value="processing_group">Active (Pending / Processing)</SelectItem>
              <SelectItem value="processing">Processing</SelectItem>
              <SelectItem value="pending">Pending</SelectItem>
              <SelectItem value="in progress">In Progress</SelectItem>
              <SelectItem value="completed">Completed</SelectItem>
              <SelectItem value="canceled">Canceled</SelectItem>
              <SelectItem value="refunded">Refunded</SelectItem>
            </SelectContent>
          </Select>

          <Input
            type="date"
            value={dateFilter}
            onChange={(e) => setDateFilter(e.target.value)}
            aria-label="Filter by order date"
          />

          <Button variant="outline" onClick={resetFilters} className="w-full">
            Reset Filters
          </Button>
        </div>

        {/* Bulk Processing Toolbar */}
        {!loading && orders.length > 0 && (
          <div className="pt-2 border-t border-gray-100 flex flex-wrap items-center justify-between gap-3">
            <label className="inline-flex items-center gap-2 text-xs font-medium text-gray-700 cursor-pointer select-none">
              <Checkbox
                checked={allVisibleSelected}
                onCheckedChange={(checked) => toggleSelectAllVisible(Boolean(checked))}
                aria-label="Select all orders on this page"
              />
              <span>
                Select all on page ({selectedOrderIds.size} selected)
              </span>
            </label>

            {selectedOrderIds.size > 0 && (
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  size="sm"
                  onClick={() => handleToggleAdminProcessed(Array.from(selectedOrderIds), true)}
                  className="h-8 text-xs bg-emerald-600 hover:bg-emerald-700 text-white gap-1.5"
                >
                  <CheckSquare className="w-3.5 h-3.5" />
                  Mark {selectedOrderIds.size} Processed
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => handleToggleAdminProcessed(Array.from(selectedOrderIds), false)}
                  className="h-8 text-xs gap-1.5"
                >
                  <Undo2 className="w-3.5 h-3.5" />
                  Mark Unprocessed
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => setSelectedOrderIds(new Set())}
                  className="h-8 text-xs text-gray-600"
                >
                  Clear
                </Button>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Orders List */}
      <div className="bg-white border border-gray-200 rounded-xl shadow-sm overflow-hidden">
        {loading ? (
          <div className="p-8 space-y-3">
            {[1, 2, 3, 4].map((i) => (
              <div key={i} className="h-16 bg-gray-100 rounded-lg animate-pulse" />
            ))}
          </div>
        ) : orders.length === 0 ? (
          <div className="p-12 text-center">
            <PlayCircle className="w-12 h-12 text-gray-300 mx-auto mb-3" />
            <h3 className="text-base font-semibold text-gray-900">
              No Mandatory Video Service Orders Found
            </h3>
            <p className="text-sm text-gray-500 mt-1 max-w-md mx-auto">
              Orders placed on services or packages with Post-Order Mandatory Video enabled (or triggered by the Global Video Fallback) will appear here with real-time watch progress and auto-complete countdowns.
            </p>
            <div className="mt-4 flex justify-center gap-2">
              <Button variant="outline" size="sm" onClick={resetFilters}>
                Clear Filters
              </Button>
              <Button size="sm" onClick={() => navigate('/admin/services')}>
                Configure Services
              </Button>
            </div>
          </div>
        ) : (
          <>
            {/* Desktop Table */}
            <div className="hidden lg:block overflow-x-auto">
              <table className="w-full text-sm text-left">
                <thead className="bg-gray-50 border-b border-gray-200 text-xs font-semibold uppercase text-gray-600">
                  <tr>
                    <th className="pl-4 pr-2 py-3 w-10">
                      <Checkbox
                        checked={allVisibleSelected}
                        onCheckedChange={(checked) => toggleSelectAllVisible(Boolean(checked))}
                        aria-label="Select all visible orders"
                      />
                    </th>
                    <th className="px-4 py-3">Order &amp; Date</th>
                    <th className="px-4 py-3">Customer</th>
                    <th className="px-4 py-3">Service / Link</th>
                    <th className="px-4 py-3">Video Watch Progress</th>
                    <th className="px-4 py-3">Status &amp; Auto-Complete</th>
                    <th className="px-4 py-3">Manual Fulfillment</th>
                    <th className="px-4 py-3">Qty / Cost</th>
                    <th className="px-4 py-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-200">
                  {orders.map((order) => {
                    const watch = order.video_watch || null;
                    const watchMeta = getWatchStatusMeta(watch);
                    const processedMeta = getAdminProcessedMeta(order);
                    const countdown = getAutoCompleteCountdownMeta(order, nowMs);
                    const sourceObj = order.promotion_package_id ? order.promotion_packages : order.services;
                    const displayServiceName =
                      sourceObj?.name || order.service_name || order.combo_name || 'Unknown Service';
                    const videoUrl =
                      watch?.video_url || sourceObj?.post_order_video_url || null;
                    const videoTitle =
                      watch?.video_title || sourceObj?.post_order_video_title || 'Mandatory Order Video';
                    const isUpdating = updatingOrderId === order.id;
                    const isSelected = selectedOrderIds.has(String(order.id));

                    return (
                      <tr
                        key={order.id}
                        className={`align-top transition-colors ${
                          processedMeta.isProcessed
                            ? 'bg-emerald-50/30 hover:bg-emerald-50/50'
                            : 'hover:bg-gray-50/70'
                        }`}
                      >
                        <td className="pl-4 pr-2 py-3.5">
                          <Checkbox
                            checked={isSelected}
                            onCheckedChange={(checked) => toggleSelectOrder(order.id, Boolean(checked))}
                            aria-label={`Select order ${String(order.id).slice(0, 8)}`}
                          />
                        </td>

                        {/* Order ID & Date */}
                        <td className="px-4 py-3.5 whitespace-nowrap">
                          <div className="flex items-center gap-1.5">
                            <span className="font-mono font-semibold text-gray-900">
                              #{String(order.id).slice(0, 8)}
                            </span>
                            <button
                              type="button"
                              onClick={() => handleCopy(order.id, `id-${order.id}`)}
                              className="text-gray-400 hover:text-gray-700"
                              title="Copy Full Order ID"
                            >
                              {copiedId === `id-${order.id}` ? (
                                <Check className="w-3.5 h-3.5 text-emerald-600" />
                              ) : (
                                <Copy className="w-3.5 h-3.5" />
                              )}
                            </button>
                          </div>
                          {order.api_order_id && (
                            <div className="text-[11px] font-medium text-indigo-600 mt-0.5">
                              API #{order.api_order_id}
                            </div>
                          )}
                          <div className="text-xs text-gray-500 mt-1">
                            {formatOrderDate(order.created_at)}
                          </div>
                        </td>

                        {/* Customer */}
                        <td className="px-4 py-3.5">
                          <div className="font-medium text-gray-900">
                            {order.profiles?.name || 'Customer'}
                          </div>
                          <div className="text-xs text-gray-600 break-all">
                            {order.profiles?.email || order.user_id}
                          </div>
                          {order.profiles?.phone_number && (
                            <div className="text-xs text-gray-500 mt-0.5">
                              {order.profiles.phone_number}
                            </div>
                          )}
                        </td>

                        {/* Service & Link */}
                        <td className="px-4 py-3.5 max-w-[260px]">
                          <div className="font-medium text-gray-900 line-clamp-2">
                            {displayServiceName}
                          </div>
                          <div className="flex flex-wrap gap-1 mt-1">
                            <span className="text-[11px] px-2 py-0.5 rounded bg-indigo-50 text-indigo-700 border border-indigo-200">
                              {order.promotion_package_id ? 'Package' : 'Service'}
                            </span>
                            {sourceObj?.auto_complete_enabled && (
                              <span className="text-[11px] px-2 py-0.5 rounded bg-blue-50 text-blue-700 border border-blue-200">
                                Auto {sourceObj.auto_complete_minutes ?? 1}m
                              </span>
                            )}
                          </div>
                          {order.link && (
                            <div className="mt-1.5 flex items-center gap-1.5 text-xs text-blue-600">
                              <a
                                href={order.link}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="truncate max-w-[210px] hover:underline inline-flex items-center gap-1"
                              >
                                <span className="truncate">{order.link}</span>
                                <ExternalLink className="w-3 h-3 shrink-0" />
                              </a>
                            </div>
                          )}
                        </td>

                        {/* Video Watch Progress */}
                        <td className="px-4 py-3.5 min-w-[230px]">
                          <div className="flex items-center justify-between gap-2">
                            <span
                              className={`inline-flex items-center px-2 py-0.5 rounded-full text-xs font-medium border ${watchMeta.badgeClass}`}
                            >
                              {watchMeta.label}
                            </span>
                            <span className="text-[11px] text-gray-500">
                              {watchMeta.sourceLabel}
                            </span>
                          </div>

                          <div className="mt-2 w-full bg-gray-100 rounded-full h-2 overflow-hidden">
                            <div
                              className={`h-full transition-all duration-300 ${watchMeta.barClass}`}
                              style={{ width: `${watchMeta.percent}%` }}
                            />
                          </div>

                          <div className="mt-1.5 flex items-center justify-between text-xs text-gray-600 gap-2">
                            <span className="truncate max-w-[140px]" title={videoTitle}>
                              {videoTitle}
                            </span>
                            {watch && (
                              <span className="font-mono text-[11px] text-gray-500 shrink-0">
                                {formatWatchDuration(watch.watched_seconds)}
                                {watch.duration_seconds
                                  ? ` / ${formatWatchDuration(watch.duration_seconds)}`
                                  : ''}
                              </span>
                            )}
                          </div>

                          {videoUrl && (
                            <button
                              type="button"
                              onClick={() => setPreviewVideo({ url: videoUrl, title: videoTitle, orderId: order.id })}
                              className="mt-1.5 inline-flex items-center gap-1 text-xs font-medium text-indigo-600 hover:text-indigo-800"
                            >
                              <Eye className="w-3.5 h-3.5" />
                              Preview Video
                            </button>
                          )}
                        </td>

                        {/* Order Status & Auto-Complete Countdown */}
                        <td className="px-4 py-3.5 whitespace-nowrap">
                          <span
                            className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-semibold border capitalize ${getStatusBadgeClass(
                              order.status
                            )}`}
                          >
                            {order.status || 'unknown'}
                          </span>

                          {countdown && (
                            <div
                              className={`mt-1.5 inline-flex items-center gap-1 px-2 py-0.5 rounded border text-[11px] font-medium block ${countdown.tone}`}
                            >
                              <Timer className="w-3 h-3 shrink-0" />
                              <span>{countdown.label}</span>
                            </div>
                          )}

                          {order.completed_at && (
                            <div className="text-[11px] text-gray-500 mt-1">
                              Completed: {formatOrderDate(order.completed_at)}
                            </div>
                          )}
                        </td>

                        {/* Manual Fulfillment */}
                        <td className="px-4 py-3.5 min-w-[180px]">
                          <span
                            className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-semibold border ${processedMeta.badgeClass}`}
                          >
                            {processedMeta.isProcessed ? (
                              <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                            ) : (
                              <Clock className="w-3.5 h-3.5 shrink-0" />
                            )}
                            <span>{processedMeta.label}</span>
                          </span>

                          {processedMeta.isProcessed && (
                            <div className="text-[11px] text-gray-600 mt-1 space-y-0.5">
                              {processedMeta.byName && <div>By: {processedMeta.byName}</div>}
                              {processedMeta.processedAt && (
                                <div>{formatOrderDate(processedMeta.processedAt)}</div>
                              )}
                            </div>
                          )}

                          {!processedMeta.isExcluded && (
                            <div className="mt-2">
                              <Button
                                size="sm"
                                variant={processedMeta.isProcessed ? 'outline' : 'default'}
                                disabled={isUpdating}
                                onClick={() =>
                                  handleToggleAdminProcessed(order.id, !processedMeta.isProcessed)
                                }
                                className={
                                  processedMeta.isProcessed
                                    ? 'h-7 px-2.5 text-xs text-gray-700 border-gray-300 hover:bg-gray-100'
                                    : 'h-7 px-2.5 text-xs bg-emerald-600 hover:bg-emerald-700 text-white'
                                }
                              >
                                {processedMeta.isProcessed ? (
                                  <>
                                    <Undo2 className="w-3.5 h-3.5 mr-1" />
                                    Undo
                                  </>
                                ) : (
                                  <>
                                    <ClipboardCheck className="w-3.5 h-3.5 mr-1" />
                                    Mark Processed
                                  </>
                                )}
                              </Button>
                            </div>
                          )}
                        </td>

                        {/* Cost / Quantity */}
                        <td className="px-4 py-3.5 whitespace-nowrap">
                          <div className="font-semibold text-gray-900">
                            ₵{Number(order.total_cost || 0).toFixed(2)}
                          </div>
                          <div className="text-xs text-gray-500">
                            Qty: {formatOrderQuantityDisplay(order)}
                            {hasVariableQuantityRange(order) ? ' (Est.)' : ''}
                          </div>
                        </td>

                        {/* Actions */}
                        <td className="px-4 py-3.5 text-right whitespace-nowrap">
                          <div className="flex flex-col items-end gap-2">
                            <Select
                              value={normalizeOrderStatus(order.status)}
                              onValueChange={(val) => handleStatusChange(order, val)}
                              disabled={isUpdating}
                            >
                              <SelectTrigger className="w-[140px] h-8 text-xs">
                                <SelectValue placeholder="Select status" />
                              </SelectTrigger>
                              <SelectContent>
                                {getStatusOptionsForOrder(order.status).map((opt) => (
                                  <SelectItem key={opt.value} value={opt.value}>
                                    {opt.label}
                                  </SelectItem>
                                ))}
                              </SelectContent>
                            </Select>

                            <div className="flex items-center gap-1.5">
                              {!isFinalizedStatus(order.status) && (
                                <Button
                                  size="sm"
                                  variant="outline"
                                  disabled={isUpdating}
                                  onClick={() => handleStatusChange(order, 'completed')}
                                  className="h-7 px-2 text-xs text-emerald-700 border-emerald-200 hover:bg-emerald-50"
                                >
                                  <CheckCircle2 className="w-3.5 h-3.5 mr-1" />
                                  Complete
                                </Button>
                              )}

                              {order.refund_status !== 'succeeded' &&
                                String(order.status || '').toLowerCase() !== 'refunded' && (
                                  <Button
                                    size="sm"
                                    variant="outline"
                                    disabled={isUpdating}
                                    onClick={() => handleManualRefundOrder(order)}
                                    className="h-7 px-2 text-xs text-rose-700 border-rose-200 hover:bg-rose-50"
                                  >
                                    <RotateCcw className="w-3.5 h-3.5 mr-1" />
                                    Refund
                                  </Button>
                                )}
                            </div>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {/* Mobile Cards */}
            <div className="lg:hidden divide-y divide-gray-200">
              {orders.map((order) => {
                const watch = order.video_watch || null;
                const watchMeta = getWatchStatusMeta(watch);
                const processedMeta = getAdminProcessedMeta(order);
                const countdown = getAutoCompleteCountdownMeta(order, nowMs);
                const sourceObj = order.promotion_package_id ? order.promotion_packages : order.services;
                const displayServiceName =
                  sourceObj?.name || order.service_name || order.combo_name || 'Unknown Service';
                const videoUrl = watch?.video_url || sourceObj?.post_order_video_url || null;
                const videoTitle = watch?.video_title || sourceObj?.post_order_video_title || 'Mandatory Order Video';
                const isUpdating = updatingOrderId === order.id;
                const isSelected = selectedOrderIds.has(String(order.id));

                return (
                  <div
                    key={order.id}
                    className={`p-4 space-y-3 ${processedMeta.isProcessed ? 'bg-emerald-50/30' : ''}`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex items-start gap-2.5">
                        <Checkbox
                          checked={isSelected}
                          onCheckedChange={(checked) => toggleSelectOrder(order.id, Boolean(checked))}
                          aria-label={`Select order ${String(order.id).slice(0, 8)}`}
                          className="mt-0.5"
                        />
                        <div>
                          <div className="flex items-center gap-1.5">
                            <span className="font-mono font-semibold text-sm text-gray-900">
                              #{String(order.id).slice(0, 8)}
                            </span>
                            <button
                              type="button"
                              onClick={() => handleCopy(order.id, `mobile-id-${order.id}`)}
                              className="text-gray-400 hover:text-gray-700"
                              title="Copy Full Order ID"
                            >
                              {copiedId === `mobile-id-${order.id}` ? (
                                <Check className="w-3.5 h-3.5 text-emerald-600" />
                              ) : (
                                <Copy className="w-3.5 h-3.5" />
                              )}
                            </button>
                          </div>
                          <div className="text-xs text-gray-500">
                            {formatOrderDate(order.created_at)}
                          </div>
                        </div>
                      </div>
                      <div className="flex flex-col items-end gap-1">
                        <span
                          className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-semibold border capitalize ${getStatusBadgeClass(
                            order.status
                          )}`}
                        >
                          {order.status}
                        </span>
                        <span
                          className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold border ${processedMeta.badgeClass}`}
                        >
                          {processedMeta.isProcessed ? (
                            <CheckCircle2 className="w-3 h-3" />
                          ) : (
                            <Clock className="w-3 h-3" />
                          )}
                          <span>{processedMeta.label}</span>
                        </span>
                      </div>
                    </div>

                    <div>
                      <div className="font-medium text-sm text-gray-900">{displayServiceName}</div>
                      <div className="text-xs text-gray-600 mt-0.5">
                        {order.profiles?.name || 'Customer'} • {order.profiles?.email || order.user_id}
                      </div>
                      <div className="text-xs text-gray-500 mt-0.5">
                        Qty: {formatOrderQuantityDisplay(order)}
                        {hasVariableQuantityRange(order) ? ' (Est.)' : ''} • ₵
                        {Number(order.total_cost || 0).toFixed(2)}
                      </div>
                      {order.link && (
                        <div className="mt-1.5 flex items-center justify-between gap-2 bg-blue-50/60 border border-blue-100 rounded-md px-2.5 py-1.5">
                          <a
                            href={order.link}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="text-xs text-blue-700 hover:underline inline-flex items-center gap-1 min-w-0 flex-1"
                          >
                            <span className="truncate">{order.link}</span>
                            <ExternalLink className="w-3 h-3 shrink-0" />
                          </a>
                          <button
                            type="button"
                            onClick={() => handleCopy(order.link, `mobile-link-${order.id}`)}
                            className="text-blue-600 hover:text-blue-800 shrink-0 p-0.5"
                            title="Copy Link"
                          >
                            {copiedId === `mobile-link-${order.id}` ? (
                              <Check className="w-3.5 h-3.5 text-emerald-600" />
                            ) : (
                              <Copy className="w-3.5 h-3.5" />
                            )}
                          </button>
                        </div>
                      )}
                    </div>

                    <div className="bg-gray-50 rounded-lg p-2.5 space-y-1.5 border border-gray-200">
                      <div className="flex items-center justify-between gap-2">
                        <span
                          className={`inline-flex items-center px-2 py-0.5 rounded-full text-xs font-medium border ${watchMeta.badgeClass}`}
                        >
                          {watchMeta.label}
                        </span>
                        <span className="text-[11px] text-gray-500">{watchMeta.sourceLabel}</span>
                      </div>
                      <div className="w-full bg-gray-200 rounded-full h-1.5 overflow-hidden">
                        <div
                          className={`h-full ${watchMeta.barClass}`}
                          style={{ width: `${watchMeta.percent}%` }}
                        />
                      </div>
                      <div className="flex items-center justify-between text-xs text-gray-600">
                        <span className="truncate">{videoTitle}</span>
                        {videoUrl && (
                          <button
                            type="button"
                            onClick={() => setPreviewVideo({ url: videoUrl, title: videoTitle, orderId: order.id })}
                            className="text-indigo-600 font-medium inline-flex items-center gap-1 shrink-0"
                          >
                            <Eye className="w-3.5 h-3.5" />
                            Preview
                          </button>
                        )}
                      </div>
                    </div>

                    {countdown && (
                      <div
                        className={`inline-flex items-center gap-1 px-2.5 py-1 rounded border text-xs font-medium ${countdown.tone}`}
                      >
                        <Timer className="w-3.5 h-3.5" />
                        <span>{countdown.label}</span>
                      </div>
                    )}

                    {processedMeta.isProcessed && (processedMeta.byName || processedMeta.processedAt) && (
                      <div className="text-[11px] text-emerald-800 bg-emerald-50 border border-emerald-200 rounded px-2.5 py-1">
                        Processed{processedMeta.byName ? ` by ${processedMeta.byName}` : ''}
                        {processedMeta.processedAt ? ` • ${formatOrderDate(processedMeta.processedAt)}` : ''}
                      </div>
                    )}

                    <div className="pt-2 border-t border-gray-200 space-y-2.5">
                      <div className="space-y-1">
                        <label
                          htmlFor={`mobile-video-order-status-${order.id}`}
                          className="block text-[11px] font-semibold uppercase tracking-wider text-gray-500"
                        >
                          {isUpdating ? 'Updating Status...' : 'Change Status'}
                        </label>
                        <div className="relative">
                          <select
                            id={`mobile-video-order-status-${order.id}`}
                            aria-label="Change order status"
                            value={normalizeOrderStatus(order.status)}
                            disabled={isUpdating}
                            onChange={(e) => handleStatusChange(order, e.target.value)}
                            className="w-full min-h-[44px] appearance-none rounded-md border border-gray-300 bg-white px-3 pr-9 py-2 text-sm font-medium text-gray-900 shadow-sm focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/20 disabled:opacity-60 disabled:cursor-not-allowed"
                          >
                            {getStatusOptionsForOrder(order.status).map((opt) => (
                              <option key={opt.value} value={opt.value}>
                                {opt.label}
                              </option>
                            ))}
                          </select>
                          <ChevronDown className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 h-4 w-4 text-gray-500" />
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        {!processedMeta.isExcluded && (
                          <Button
                            size="sm"
                            variant={processedMeta.isProcessed ? 'outline' : 'default'}
                            disabled={isUpdating}
                            onClick={() =>
                              handleToggleAdminProcessed(order.id, !processedMeta.isProcessed)
                            }
                            className={
                              processedMeta.isProcessed
                                ? 'text-gray-700 border-gray-300'
                                : 'bg-emerald-600 hover:bg-emerald-700 text-white'
                            }
                          >
                            {processedMeta.isProcessed ? (
                              <>
                                <Undo2 className="w-3.5 h-3.5 mr-1" />
                                Undo Processed
                              </>
                            ) : (
                              <>
                                <ClipboardCheck className="w-3.5 h-3.5 mr-1" />
                                Mark Processed
                              </>
                            )}
                          </Button>
                        )}
                        {!isFinalizedStatus(order.status) && (
                          <Button
                            size="sm"
                            variant="outline"
                            disabled={isUpdating}
                            onClick={() => handleStatusChange(order, 'completed')}
                            className="text-emerald-700 border-emerald-200"
                          >
                            Complete Now
                          </Button>
                        )}
                        {order.refund_status !== 'succeeded' &&
                          String(order.status || '').toLowerCase() !== 'refunded' && (
                            <Button
                              size="sm"
                              variant="outline"
                              disabled={isUpdating}
                              onClick={() => handleManualRefundOrder(order)}
                              className="text-rose-700 border-rose-200"
                            >
                              Refund
                            </Button>
                          )}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Pagination */}
            <div className="flex flex-col sm:flex-row items-center justify-between gap-3 px-4 py-3 bg-gray-50 border-t border-gray-200">
              <div className="text-xs text-gray-600">
                Showing page <span className="font-semibold">{page + 1}</span> of{' '}
                <span className="font-semibold">{totalPages}</span> ({totalCount} total orders)
              </div>
              <div className="flex items-center gap-2">
                <Button
                  variant="outline"
                  size="sm"
                  disabled={page === 0 || loading}
                  onClick={() => setPage((p) => Math.max(0, p - 1))}
                >
                  Previous
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  disabled={page + 1 >= totalPages || loading}
                  onClick={() => setPage((p) => p + 1)}
                >
                  Next
                </Button>
              </div>
            </div>
          </>
        )}
      </div>

      {/* Video Preview Dialog */}
      <Dialog open={Boolean(previewVideo)} onOpenChange={(open) => !open && setPreviewVideo(null)}>
        <DialogContent className="sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <PlayCircle className="w-5 h-5 text-indigo-600" />
              <span>{previewVideo?.title || 'Mandatory Order Video'}</span>
            </DialogTitle>
            <DialogDescription>
              Order #{previewVideo?.orderId ? String(previewVideo.orderId).slice(0, 8) : ''} assigned post-order mandatory video
            </DialogDescription>
          </DialogHeader>
          {previewVideo?.url && (
            <div className="space-y-3">
              <video
                src={previewVideo.url}
                controls
                autoPlay
                playsInline
                className="w-full max-h-[60vh] rounded-lg bg-black"
              />
              <div className="flex items-center justify-between text-xs text-gray-500 gap-2">
                <span className="truncate">{previewVideo.url}</span>
                <a
                  href={previewVideo.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-indigo-600 hover:underline inline-flex items-center gap-1 shrink-0"
                >
                  Open URL
                  <ExternalLink className="w-3.5 h-3.5" />
                </a>
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
});

AdminMandatoryVideoOrders.displayName = 'AdminMandatoryVideoOrders';

export default AdminMandatoryVideoOrders;
