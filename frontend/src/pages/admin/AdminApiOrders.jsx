import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { supabase } from '@/lib/supabase';
import { useDebounce } from '@/hooks/useDebounce';
import { checkOrdersStatusBatch } from '@/lib/orderStatusCheck';
import { processManualRefund } from '@/lib/refunds';
import OrderErrorModal from '@/components/admin/OrderErrorModal';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog';
import {
  Code,
  Search,
  RefreshCw,
  Copy,
  Check,
  ExternalLink,
  RotateCcw,
  ChevronLeft,
  ChevronRight,
  Eye,
  AlertTriangle,
  CheckCircle2,
  Clock,
  DollarSign,
  ShoppingCart
} from 'lucide-react';
import { toast } from 'sonner';

const PAGE_SIZE = 50;

const ORDER_TYPES = [
  'all',
  'Default',
  'Package',
  'Custom Comments',
  'Mentions',
  'Mentions with Hashtags',
  'Mentions Custom List',
  'Mentions Hashtag',
  'Mentions User Followers',
  'Mentions Media Likers',
  'Custom Comments Package',
  'Comment Likes',
  'Poll',
  'Invites from Groups',
  'Subscriptions',
  'Web Traffic'
];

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
  { key: 'smmgen_order_id', label: 'SMMGen' }
];

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const resolveProviderInfo = (order) => {
  for (const col of PROVIDER_ID_COLUMNS) {
    const val = order?.[col.key];
    if (val === null || val === undefined) continue;
    const text = String(val).trim();
    if (!text || text === '0' || text.toLowerCase().includes('not placed')) continue;
    if (UUID_RE.test(text) && text === String(order?.id)) continue;
    return {
      provider: col.label || order?.dynamic_provider || 'Dynamic',
      orderId: text
    };
  }
  const comps = Array.isArray(order?.component_provider_order_ids)
    ? order.component_provider_order_ids.filter(Boolean)
    : [];
  const hit = comps.find((c) => c.provider_order_id);
  if (hit) {
    return {
      provider: hit.provider || 'Provider',
      orderId: String(hit.provider_order_id)
    };
  }
  return null;
};

const getStatusBadgeClass = (status) => {
  const s = String(status || '').toLowerCase();
  switch (s) {
    case 'completed':
      return 'bg-emerald-100 text-emerald-800 border-emerald-200';
    case 'processing':
    case 'in progress':
      return 'bg-blue-100 text-blue-800 border-blue-200';
    case 'partial':
      return 'bg-amber-100 text-amber-800 border-amber-200';
    case 'canceled':
    case 'cancelled':
    case 'failed':
      return 'bg-red-100 text-red-800 border-red-200';
    case 'refunded':
      return 'bg-purple-100 text-purple-800 border-purple-200';
    default:
      return 'bg-yellow-100 text-yellow-800 border-yellow-200';
  }
};

const AdminApiOrders = ({ onRefresh }) => {
  const [orders, setOrders] = useState([]);
  const [totalCount, setTotalCount] = useState(0);
  const [summaryStats, setSummaryStats] = useState({
    totalOrders: 0,
    totalRevenue: 0,
    activeCount: 0,
    completedCount: 0,
    refundedCount: 0
  });
  const [loading, setLoading] = useState(true);
  const [syncingBatch, setSyncingBatch] = useState(false);
  const [page, setPage] = useState(0);
  const [statusFilter, setStatusFilter] = useState('all');
  const [orderTypeFilter, setOrderTypeFilter] = useState('all');
  const [dateFilter, setDateFilter] = useState('');
  const [searchInput, setSearchInput] = useState('');
  const debouncedSearch = useDebounce(searchInput, 350);

  const [copiedId, setCopiedId] = useState(null);
  const [selectedOrderParams, setSelectedOrderParams] = useState(null);
  const [errorModalOrder, setErrorModalOrder] = useState(null);
  const [updatingOrderId, setUpdatingOrderId] = useState(null);

  const fetchSummaryStats = useCallback(async () => {
    try {
      const { data, error } = await supabase
        .from('orders')
        .select('status, total_cost, refund_status')
        .not('api_order_params', 'is', null);

      if (error || !data) return;

      let revenue = 0;
      let active = 0;
      let completed = 0;
      let refunded = 0;

      for (const row of data) {
        const st = String(row.status || '').toLowerCase();
        const isRef = st === 'refunded' || row.refund_status === 'succeeded' || st === 'canceled' || st === 'cancelled';
        if (isRef) {
          refunded += 1;
        } else {
          revenue += parseFloat(row.total_cost || 0);
          if (st === 'completed') completed += 1;
          else if (['pending', 'processing', 'in progress'].includes(st)) active += 1;
        }
      }

      setSummaryStats({
        totalOrders: data.length,
        totalRevenue: revenue,
        activeCount: active,
        completedCount: completed,
        refundedCount: refunded
      });
    } catch (err) {
      console.warn('Failed to load API order stats:', err);
    }
  }, []);

  const fetchApiOrders = useCallback(async () => {
    setLoading(true);
    try {
      const { data: { session } } = await supabase.auth.getSession();
      const token = session?.access_token;

      if (token) {
        const res = await fetch('/api/admin/orders-list', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`
          },
          body: JSON.stringify({
            page,
            limit: PAGE_SIZE,
            statusFilter,
            dateFilter,
            searchTerm: debouncedSearch,
            searchType: 'all',
            apiOnly: true,
            orderTypeFilter
          })
        });

        if (res.ok) {
          const json = await res.json();
          if (json.success) {
            setOrders(json.orders || []);
            setTotalCount(json.total || 0);
            setLoading(false);
            return;
          }
        }
      }

      // Direct Supabase fallback
      const from = page * PAGE_SIZE;
      const to = from + PAGE_SIZE - 1;
      let q = supabase
        .from('orders')
        .select(
          `id, api_order_id, user_id, service_id, promotion_package_id, link, quantity, total_cost, status,
           start_count, remains, runs, interval, api_order_params,
           smmgen_order_id, smmcost_order_id, jbsmmpanel_order_id, worldofsmm_order_id, g1618_order_id, oldsmm_order_id, apiowner_order_id, tiksta_order_id, smmraja_order_id, smmtake_order_id, quickmedia_order_id,
           component_provider_order_ids, service_name, dynamic_provider, dynamic_order_id, comments, last_provider_error, provider_error_details,
           created_at, completed_at, refund_status, last_status_check,
           services(id, api_service_id, name, platform, service_type),
           promotion_packages(id, api_service_id, name, platform, service_type),
           profiles(name, email, phone_number, role)`,
          { count: 'exact' }
        )
        .not('api_order_params', 'is', null)
        .order('created_at', { ascending: false });

      if (statusFilter !== 'all') {
        if (statusFilter === 'refunded') {
          q = q.or('status.eq.refunded,refund_status.eq.succeeded');
        } else if (statusFilter === 'canceled') {
          q = q.or('status.eq.canceled,status.eq.cancelled');
        } else {
          q = q.eq('status', statusFilter);
        }
      }

      if (orderTypeFilter !== 'all') {
        q = q.contains('api_order_params', { order_type: orderTypeFilter });
      }

      if (dateFilter) {
        const start = new Date(`${dateFilter}T00:00:00.000Z`).toISOString();
        const end = new Date(`${dateFilter}T23:59:59.999Z`).toISOString();
        q = q.gte('created_at', start).lte('created_at', end);
      }

      if (debouncedSearch.trim()) {
        const term = debouncedSearch.trim();
        if (/^\d+$/.test(term)) {
          q = q.or(`api_order_id.eq.${term},jbsmmpanel_order_id.eq.${term},link.ilike.%${term}%`);
        } else {
          q = q.or(`link.ilike.%${term}%,service_name.ilike.%${term}%`);
        }
      }

      const { data, count, error } = await q.range(from, to);
      if (error) throw error;
      setOrders(data || []);
      setTotalCount(count || 0);
    } catch (err) {
      console.error('Error loading API orders:', err);
      toast.error('Failed to load API orders');
    } finally {
      setLoading(false);
    }
  }, [page, statusFilter, orderTypeFilter, dateFilter, debouncedSearch]);

  useEffect(() => {
    fetchApiOrders();
  }, [fetchApiOrders]);

  useEffect(() => {
    fetchSummaryStats();
  }, [fetchSummaryStats]);

  // Reset to page 0 when filters change
  useEffect(() => {
    setPage(0);
  }, [statusFilter, orderTypeFilter, dateFilter, debouncedSearch]);

  const handleCopy = (text, label) => {
    navigator.clipboard.writeText(String(text));
    setCopiedId(String(text));
    toast.success(`${label} copied`);
    setTimeout(() => setCopiedId(null), 1800);
  };

  const handleSyncActiveStatuses = async () => {
    const activeOrders = orders.filter((o) =>
      ['pending', 'processing', 'in progress'].includes(String(o.status || '').toLowerCase())
    );
    if (activeOrders.length === 0) {
      toast.info('No active orders on this page to sync');
      return;
    }

    setSyncingBatch(true);
    try {
      const result = await checkOrdersStatusBatch(activeOrders, {
        concurrency: 5,
        minIntervalMinutes: 0
      });
      toast.success(`Synced ${result.checked} API orders (${result.updated} updated)`);
      await Promise.all([fetchApiOrders(), fetchSummaryStats()]);
    } catch (err) {
      toast.error('Failed to sync order statuses');
    } finally {
      setSyncingBatch(false);
    }
  };

  const handleStatusChange = async (order, newStatus) => {
    setUpdatingOrderId(order.id);
    try {
      const updates = {
        status: newStatus,
        last_status_check: new Date().toISOString()
      };
      if (newStatus === 'completed') {
        updates.completed_at = new Date().toISOString();
        updates.remains = 0;
      }

      const { error } = await supabase.from('orders').update(updates).eq('id', order.id);
      if (error) throw error;

      toast.success(`Order #${order.api_order_id || order.id.slice(0, 8)} updated to ${newStatus}`);
      await Promise.all([fetchApiOrders(), fetchSummaryStats()]);
    } catch (err) {
      toast.error(err.message || 'Failed to update status');
    } finally {
      setUpdatingOrderId(null);
    }
  };

  const handleRefundOrder = async (order) => {
    if (!window.confirm(`Refund ₵${Number(order.total_cost || 0).toFixed(2)} for API Order #${order.api_order_id || order.id.slice(0, 8)}?`)) {
      return;
    }
    setUpdatingOrderId(order.id);
    try {
      const res = await processManualRefund(order);
      if (res?.success) {
        toast.success(`Refunded ₵${Number(order.total_cost || 0).toFixed(2)} to user`);
        await Promise.all([fetchApiOrders(), fetchSummaryStats()]);
        onRefresh?.();
      } else {
        toast.error(res?.error || 'Refund failed');
      }
    } catch (err) {
      toast.error(err.message || 'Refund failed');
    } finally {
      setUpdatingOrderId(null);
    }
  };

  const totalPages = useMemo(() => Math.max(1, Math.ceil(totalCount / PAGE_SIZE)), [totalCount]);

  return (
    <div className="space-y-6">
      {/* Header & Summary Cards */}
      <div className="bg-white border border-gray-200 rounded-lg p-4 sm:p-6 shadow-sm">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 mb-6">
          <div className="flex items-center gap-3">
            <div className="p-2.5 rounded-lg bg-indigo-600 text-white">
              <Code className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-xl font-bold text-gray-900">API v2 Orders</h2>
              <p className="text-xs sm:text-sm text-gray-500">
                Orders placed programmatically through <code className="font-mono text-indigo-600">POST /api/v2</code>
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Button
              variant="outline"
              size="sm"
              onClick={handleSyncActiveStatuses}
              disabled={syncingBatch || loading}
              className="text-xs"
            >
              <RefreshCw className={`w-3.5 h-3.5 mr-1.5 ${syncingBatch ? 'animate-spin' : ''}`} />
              {syncingBatch ? 'Syncing Upstream...' : 'Sync Active Status'}
            </Button>
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                fetchApiOrders();
                fetchSummaryStats();
              }}
              disabled={loading}
              className="text-xs"
            >
              <RefreshCw className={`w-3.5 h-3.5 mr-1.5 ${loading ? 'animate-spin' : ''}`} />
              Refresh
            </Button>
          </div>
        </div>

        {/* KPI Cards */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 sm:gap-4">
          <div className="p-3.5 rounded-lg bg-gray-50 border border-gray-200">
            <div className="flex items-center justify-between text-xs text-gray-500 mb-1">
              <span>Total API Orders</span>
              <ShoppingCart className="w-4 h-4 text-indigo-600" />
            </div>
            <p className="text-xl sm:text-2xl font-bold text-gray-900">
              {summaryStats.totalOrders.toLocaleString()}
            </p>
          </div>

          <div className="p-3.5 rounded-lg bg-emerald-50/60 border border-emerald-200">
            <div className="flex items-center justify-between text-xs text-emerald-700 mb-1">
              <span>Net API Revenue</span>
              <DollarSign className="w-4 h-4 text-emerald-600" />
            </div>
            <p className="text-xl sm:text-2xl font-bold text-emerald-800">
              ₵{summaryStats.totalRevenue.toFixed(2)}
            </p>
          </div>

          <div className="p-3.5 rounded-lg bg-blue-50/60 border border-blue-200">
            <div className="flex items-center justify-between text-xs text-blue-700 mb-1">
              <span>Active / In Progress</span>
              <Clock className="w-4 h-4 text-blue-600" />
            </div>
            <p className="text-xl sm:text-2xl font-bold text-blue-800">
              {summaryStats.activeCount.toLocaleString()}
            </p>
          </div>

          <div className="p-3.5 rounded-lg bg-purple-50/60 border border-purple-200">
            <div className="flex items-center justify-between text-xs text-purple-700 mb-1">
              <span>Completed / Refunded</span>
              <CheckCircle2 className="w-4 h-4 text-purple-600" />
            </div>
            <p className="text-xl sm:text-2xl font-bold text-purple-800">
              {summaryStats.completedCount} / {summaryStats.refundedCount}
            </p>
          </div>
        </div>
      </div>

      {/* Filters & Search Bar */}
      <div className="bg-white border border-gray-200 rounded-lg p-4 shadow-sm space-y-3">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <div className="relative">
            <Search className="w-4 h-4 text-gray-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <Input
              placeholder="Search API Order ID (e.g. 23501), email, link..."
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              className="pl-9 text-sm"
            />
          </div>

          <Select value={statusFilter} onValueChange={setStatusFilter}>
            <SelectTrigger className="text-sm">
              <SelectValue placeholder="Filter by status" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All Statuses</SelectItem>
              <SelectItem value="pending">Pending</SelectItem>
              <SelectItem value="processing">Processing</SelectItem>
              <SelectItem value="in progress">In Progress</SelectItem>
              <SelectItem value="completed">Completed</SelectItem>
              <SelectItem value="partial">Partial</SelectItem>
              <SelectItem value="canceled">Canceled</SelectItem>
              <SelectItem value="refunded">Refunded</SelectItem>
              <SelectItem value="failed">Failed</SelectItem>
            </SelectContent>
          </Select>

          <Select value={orderTypeFilter} onValueChange={setOrderTypeFilter}>
            <SelectTrigger className="text-sm">
              <SelectValue placeholder="Filter by API Order Type" />
            </SelectTrigger>
            <SelectContent>
              {ORDER_TYPES.map((t) => (
                <SelectItem key={t} value={t}>
                  {t === 'all' ? 'All 15 Order Types' : t}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>

          <div className="flex items-center gap-2">
            <Input
              type="date"
              value={dateFilter}
              onChange={(e) => setDateFilter(e.target.value)}
              className="text-sm flex-1"
            />
            {(dateFilter || statusFilter !== 'all' || orderTypeFilter !== 'all' || searchInput) && (
              <Button
                variant="ghost"
                size="sm"
                onClick={() => {
                  setDateFilter('');
                  setStatusFilter('all');
                  setOrderTypeFilter('all');
                  setSearchInput('');
                }}
                className="text-xs text-gray-500"
              >
                Reset
              </Button>
            )}
          </div>
        </div>
      </div>

      {/* Orders Table */}
      <div className="bg-white border border-gray-200 rounded-lg shadow-sm overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-sm text-left divide-y divide-gray-200">
            <thead className="bg-gray-100 text-xs uppercase text-gray-700 font-semibold">
              <tr>
                <th className="px-4 py-3">API Order ID</th>
                <th className="px-4 py-3">User</th>
                <th className="px-4 py-3">Service & Type</th>
                <th className="px-4 py-3">Link / Target</th>
                <th className="px-4 py-3">Qty / Counts</th>
                <th className="px-4 py-3">Charge</th>
                <th className="px-4 py-3">Upstream Provider</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3">Created</th>
                <th className="px-4 py-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-200 bg-white">
              {loading ? (
                Array.from({ length: 6 }).map((_, i) => (
                  <tr key={i}>
                    <td colSpan={10} className="px-4 py-4">
                      <div className="h-6 bg-gray-100 rounded animate-pulse" />
                    </td>
                  </tr>
                ))
              ) : orders.length === 0 ? (
                <tr>
                  <td colSpan={10} className="px-4 py-12 text-center text-gray-500">
                    No API orders found matching your filters.
                  </td>
                </tr>
              ) : (
                orders.map((order) => {
                  const apiOrderId = order.api_order_id || order.id?.slice(0, 8);
                  const orderType = order.api_order_params?.order_type || 'Default';
                  const serviceName =
                    order.service_name ||
                    order.services?.name ||
                    order.promotion_packages?.name ||
                    'Service';
                  const apiServiceId =
                    order.services?.api_service_id ||
                    order.promotion_packages?.api_service_id ||
                    null;
                  const providerInfo = resolveProviderInfo(order);
                  const isRefunded =
                    String(order.status || '').toLowerCase() === 'refunded' ||
                    order.refund_status === 'succeeded';

                  return (
                    <tr key={order.id} className="hover:bg-gray-50/80">
                      {/* API Order ID */}
                      <td className="px-4 py-3 whitespace-nowrap">
                        <div className="flex items-center gap-1.5">
                          <span className="font-mono font-bold text-indigo-700">
                            #{apiOrderId}
                          </span>
                          <button
                            type="button"
                            onClick={() => handleCopy(apiOrderId, 'API Order ID')}
                            className="text-gray-400 hover:text-gray-700"
                            title="Copy API Order ID"
                          >
                            {copiedId === String(apiOrderId) ? (
                              <Check className="w-3.5 h-3.5 text-emerald-600" />
                            ) : (
                              <Copy className="w-3.5 h-3.5" />
                            )}
                          </button>
                        </div>
                        <div className="text-[11px] font-mono text-gray-400">
                          {order.id?.slice(0, 8)}
                        </div>
                      </td>

                      {/* User */}
                      <td className="px-4 py-3">
                        <div className="font-medium text-gray-900 truncate max-w-[160px]">
                          {order.profiles?.name || 'User'}
                        </div>
                        <div className="text-xs text-gray-500 truncate max-w-[160px]">
                          {order.profiles?.email || order.user_id?.slice(0, 8)}
                        </div>
                      </td>

                      {/* Service & Order Type */}
                      <td className="px-4 py-3 max-w-[220px]">
                        <div className="flex items-center gap-1.5 flex-wrap mb-0.5">
                          {apiServiceId && (
                            <span className="px-1.5 py-0.5 text-[11px] font-mono font-semibold bg-gray-100 text-gray-800 rounded border border-gray-200">
                              ID:{apiServiceId}
                            </span>
                          )}
                          <span className="px-2 py-0.5 text-[11px] font-medium bg-indigo-50 text-indigo-700 rounded border border-indigo-200">
                            {orderType}
                          </span>
                        </div>
                        <div className="text-xs text-gray-800 font-medium line-clamp-2" title={serviceName}>
                          {serviceName}
                        </div>
                      </td>

                      {/* Link */}
                      <td className="px-4 py-3 max-w-[200px]">
                        <div className="flex items-center gap-1.5">
                          <a
                            href={order.link}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="text-xs font-mono text-blue-600 hover:underline truncate block max-w-[165px]"
                            title={order.link}
                          >
                            {order.link}
                          </a>
                          <ExternalLink className="w-3 h-3 text-gray-400 flex-shrink-0" />
                        </div>
                        {order.runs && (
                          <span className="text-[11px] text-gray-500">
                            Runs: {order.runs} (Interval: {order.interval || 0}m)
                          </span>
                        )}
                      </td>

                      {/* Quantity / Start / Remains */}
                      <td className="px-4 py-3 whitespace-nowrap text-xs">
                        <div className="font-semibold text-gray-900">
                          Qty: {Number(order.quantity || 0).toLocaleString()}
                        </div>
                        <div className="text-gray-500">
                          Start: {order.start_count ?? 0} | Rem: {order.remains ?? order.quantity ?? 0}
                        </div>
                      </td>

                      {/* Charge */}
                      <td className="px-4 py-3 whitespace-nowrap">
                        <span className="font-bold text-gray-900">
                          ₵{Number(order.total_cost || 0).toFixed(2)}
                        </span>
                        {isRefunded && (
                          <div className="text-[11px] font-medium text-purple-600">Refunded</div>
                        )}
                      </td>

                      {/* Upstream Provider */}
                      <td className="px-4 py-3 whitespace-nowrap text-xs">
                        {providerInfo ? (
                          <div>
                            <span className="font-semibold text-gray-800">{providerInfo.provider}</span>
                            <div className="font-mono text-gray-500">#{providerInfo.orderId}</div>
                          </div>
                        ) : order.last_provider_error ? (
                          <button
                            type="button"
                            onClick={() => setErrorModalOrder(order)}
                            className="inline-flex items-center gap-1 text-xs text-red-600 hover:underline font-medium"
                          >
                            <AlertTriangle className="w-3.5 h-3.5" />
                            View Error
                          </button>
                        ) : (
                          <span className="text-gray-400">Local / Unsubmitted</span>
                        )}
                      </td>

                      {/* Status */}
                      <td className="px-4 py-3 whitespace-nowrap">
                        <select
                          aria-label="Order Status"
                          disabled={updatingOrderId === order.id}
                          value={String(order.status || 'pending').toLowerCase()}
                          onChange={(e) => handleStatusChange(order, e.target.value)}
                          className={`text-xs font-semibold px-2.5 py-1 rounded-full border cursor-pointer focus:outline-none ${getStatusBadgeClass(
                            order.status
                          )}`}
                        >
                          <option value="pending">Pending</option>
                          <option value="processing">Processing</option>
                          <option value="in progress">In Progress</option>
                          <option value="completed">Completed</option>
                          <option value="partial">Partial</option>
                          <option value="canceled">Canceled</option>
                          <option value="refunded">Refunded</option>
                          <option value="failed">Failed</option>
                        </select>
                      </td>

                      {/* Created */}
                      <td className="px-4 py-3 whitespace-nowrap text-xs text-gray-500">
                        <div>{new Date(order.created_at).toLocaleDateString()}</div>
                        <div>{new Date(order.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</div>
                      </td>

                      {/* Actions */}
                      <td className="px-4 py-3 whitespace-nowrap text-right">
                        <div className="inline-flex items-center gap-1.5">
                          <Button
                            variant="outline"
                            size="sm"
                            onClick={() => setSelectedOrderParams(order)}
                            className="h-7 px-2 text-xs"
                            title="View API Parameters"
                          >
                            <Eye className="w-3.5 h-3.5 mr-1" />
                            Params
                          </Button>
                          {!isRefunded && (
                            <Button
                              variant="outline"
                              size="sm"
                              disabled={updatingOrderId === order.id}
                              onClick={() => handleRefundOrder(order)}
                              className="h-7 px-2 text-xs text-red-600 border-red-200 hover:bg-red-50"
                              title="Refund Order"
                            >
                              <RotateCcw className="w-3.5 h-3.5 mr-1" />
                              Refund
                            </Button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        {/* Pagination Footer */}
        <div className="px-4 py-3 bg-gray-50 border-t border-gray-200 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 text-xs text-gray-600">
          <div>
            Showing <span className="font-semibold">{orders.length}</span> of{' '}
            <span className="font-semibold">{totalCount.toLocaleString()}</span> API orders (Page{' '}
            {page + 1} of {totalPages})
          </div>
          <div className="flex items-center gap-2">
            <Button
              variant="outline"
              size="sm"
              disabled={page === 0 || loading}
              onClick={() => setPage((p) => Math.max(0, p - 1))}
              className="h-8 px-2.5 text-xs"
            >
              <ChevronLeft className="w-4 h-4 mr-1" />
              Prev
            </Button>
            <Button
              variant="outline"
              size="sm"
              disabled={page + 1 >= totalPages || loading}
              onClick={() => setPage((p) => p + 1)}
              className="h-8 px-2.5 text-xs"
            >
              Next
              <ChevronRight className="w-4 h-4 ml-1" />
            </Button>
          </div>
        </div>
      </div>

      {/* API Order Payload / Parameters Dialog */}
      <Dialog open={Boolean(selectedOrderParams)} onOpenChange={() => setSelectedOrderParams(null)}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>
              API Order #{selectedOrderParams?.api_order_id || selectedOrderParams?.id?.slice(0, 8)} Parameters
            </DialogTitle>
          </DialogHeader>
          {selectedOrderParams && (
            <div className="space-y-4 text-sm">
              <div className="grid grid-cols-2 gap-2 text-xs bg-gray-50 p-3 rounded border border-gray-200">
                <div>
                  <span className="text-gray-500">Internal UUID:</span>
                  <p className="font-mono text-gray-900 break-all">{selectedOrderParams.id}</p>
                </div>
                <div>
                  <span className="text-gray-500">API Order ID:</span>
                  <p className="font-mono font-bold text-indigo-700">
                    #{selectedOrderParams.api_order_id || 'N/A'}
                  </p>
                </div>
                <div>
                  <span className="text-gray-500">Order Type:</span>
                  <p className="font-semibold text-gray-900">
                    {selectedOrderParams.api_order_params?.order_type || 'Default'}
                  </p>
                </div>
                <div>
                  <span className="text-gray-500">Charge:</span>
                  <p className="font-semibold text-gray-900">
                    ₵{Number(selectedOrderParams.total_cost || 0).toFixed(2)} GHS
                  </p>
                </div>
              </div>

              <div>
                <p className="text-xs font-semibold text-gray-700 mb-1.5">
                  Submitted API Parameters (JSON)
                </p>
                <pre className="bg-gray-900 text-gray-100 rounded-md p-3.5 text-xs font-mono overflow-x-auto max-h-72">
                  <code>
                    {JSON.stringify(selectedOrderParams.api_order_params || {}, null, 2)}
                  </code>
                </pre>
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>

      {/* Provider Error Modal */}
      {errorModalOrder && (
        <OrderErrorModal
          order={errorModalOrder}
          isOpen={Boolean(errorModalOrder)}
          onClose={() => setErrorModalOrder(null)}
        />
      )}
    </div>
  );
};

export default AdminApiOrders;
