import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Card, CardContent } from '@/components/ui/card';
import ResponsiveTable from '@/components/admin/ResponsiveTable';
import { useDebounce } from '@/hooks/useDebounce';
import { supabase } from '@/lib/supabase';
import { saveOrderStatusHistory } from '@/lib/orderStatusHistory';
import { processManualRefund } from '@/lib/refunds';
import { toast } from 'sonner';
import { 
  Send, 
  Users, 
  MessageSquare, 
  CheckCircle2, 
  ExternalLink, 
  RefreshCw,
  Search,
  Award,
  Copy,
  Check,
  Filter,
  ToggleLeft,
  ToggleRight,
  Eye,
  ChevronDown,
  Calendar,
  X
} from 'lucide-react';

const ITEMS_PER_PAGE = 25;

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

const getStatusBadgeClass = (status) => {
  const normalized = normalizeOrderStatus(status);
  if (normalized === 'completed') return 'bg-green-100 text-green-700';
  if (normalized === 'processing' || normalized === 'in progress') return 'bg-blue-100 text-blue-700';
  if (normalized === 'partial') return 'bg-orange-100 text-orange-700';
  if (normalized === 'canceled' || normalized === 'submission_failed') return 'bg-red-100 text-red-700';
  if (normalized === 'refunded' || normalized === 'refunds') return 'bg-purple-100 text-purple-700';
  return 'bg-yellow-100 text-yellow-700';
};

const getStatusOptionsForOrder = (status) => {
  const normalized = normalizeOrderStatus(status);
  if (ORDER_STATUS_OPTIONS.some((opt) => opt.value === normalized)) {
    return ORDER_STATUS_OPTIONS;
  }
  return [...ORDER_STATUS_OPTIONS, { value: normalized, label: normalized }];
};

export default function AdminTelegramCommentTasks() {
  const [activeTab, setActiveTab] = useState('orders'); // 'orders' | 'workers'
  const [orders, setOrders] = useState([]);
  const [workers, setWorkers] = useState([]);
  const [tasks, setTasks] = useState([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  // Filter states
  const [searchTerm, setSearchTerm] = useState('');
  const [searchType, setSearchType] = useState('all');
  const [statusFilter, setStatusFilter] = useState('all');
  const [dateFilter, setDateFilter] = useState('');
  const [page, setPage] = useState(1);
  const [copiedLink, setCopiedLink] = useState(null);
  const [selectedCommentsOrder, setSelectedCommentsOrder] = useState(null);
  const [selectedTasksOrder, setSelectedTasksOrder] = useState(null);
  const [updatingOrderId, setUpdatingOrderId] = useState(null);
  const ordersRef = useRef([]);

  useEffect(() => {
    ordersRef.current = orders;
  }, [orders]);

  const debouncedSearch = useDebounce(searchTerm, 150);

  // Fetch all data
  const fetchData = useCallback(async () => {
    setLoading(true);
    try {
      // 1. Fetch telegram workers
      const { data: workersData, error: workersErr } = await supabase
        .from('telegram_workers')
        .select('*')
        .order('total_comments_completed', { ascending: false });

      if (workersErr) console.warn('Workers fetch error:', workersErr);
      else setWorkers(workersData || []);

      // 2. Fetch orders routed to Telegram
      const { data: ordersData, error: ordersErr } = await supabase
        .rpc('get_admin_telegram_tasks_orders', { p_limit: 200 });

      if (ordersErr) {
        console.warn('Orders fetch error via RPC, fallback to direct query:', ordersErr);
        const { data: fallbackData } = await supabase
          .from('orders')
          .select('id, user_id, service_name, link, quantity, status, comments, created_at, completed_at')
          .order('created_at', { ascending: false })
          .limit(100);
        setOrders(fallbackData || []);
      } else {
        setOrders(ordersData || []);
      }

      // 3. Fetch completed tasks breakdown
      const { data: tasksData, error: tasksErr } = await supabase
        .from('worker_order_tasks')
        .select('id, order_id, telegram_user_id, comments_done, submitted_at, worker:worker_id(first_name, telegram_username)')
        .order('submitted_at', { ascending: false })
        .limit(200);

      if (tasksErr) console.warn('Tasks fetch error:', tasksErr);
      else setTasks(tasksData || []);

    } catch (err) {
      console.error('Error loading Telegram comments data:', err);
      toast.error('Failed to load data');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    fetchData();
  }, [fetchData]);

  // Reset page when filters change
  useEffect(() => {
    setPage(1);
  }, [debouncedSearch, searchType, statusFilter, dateFilter, activeTab]);

  const handleRefresh = () => {
    setRefreshing(true);
    fetchData();
  };

  const handleCopyLink = useCallback((link) => {
    if (!link) return;
    navigator.clipboard.writeText(link);
    setCopiedLink(link);
    toast.success('Copied link to clipboard');
    setTimeout(() => setCopiedLink(null), 2000);
  }, []);

  // Update order status directly
  const handleOrderStatusUpdate = useCallback(async (orderId, newStatus) => {
    const targetStatus = normalizeOrderStatus(newStatus);
    const prevOrder = ordersRef.current.find(o => o.id === orderId);
    const previousStatus = prevOrder?.status || null;

    if (updatingOrderId === orderId || normalizeOrderStatus(previousStatus) === targetStatus) {
      return;
    }

    setUpdatingOrderId(orderId);
    try {
      const now = new Date().toISOString();
      const updateData = {
        status: targetStatus,
        updated_at: now
      };
      if (targetStatus === 'completed') {
        updateData.completed_at = now;
      }

      const { data, error } = await supabase
        .from('orders')
        .update(updateData)
        .eq('id', orderId)
        .select('id, status, completed_at')
        .single();

      if (error) throw error;

      const savedStatus = data?.status || targetStatus;
      setOrders(prev => prev.map(o => (
        o.id === orderId
          ? {
              ...o,
              status: savedStatus,
              ...(data?.completed_at ? { completed_at: data.completed_at } : {})
            }
          : o
      )));

      saveOrderStatusHistory(orderId, targetStatus, 'manual', null, previousStatus).catch(() => {});
      toast.success(`Order status updated to ${targetStatus}`);
    } catch (err) {
      toast.error('Failed to update status: ' + (err.message || 'Unknown error'));
    } finally {
      setUpdatingOrderId(null);
    }
  }, [updatingOrderId]);

  // Quick mark complete
  const handleMarkCompleted = useCallback((orderId) => {
    return handleOrderStatusUpdate(orderId, 'completed');
  }, [handleOrderStatusUpdate]);

  // Manual refund for canceled / failed orders
  const handleRefundOrder = useCallback(async (order) => {
    if (!order?.id || updatingOrderId === order.id) return;
    if (!window.confirm('Are you sure you want to refund this order?')) return;

    setUpdatingOrderId(order.id);
    try {
      const { data: freshOrder, error: fetchError } = await supabase
        .from('orders')
        .select('id, user_id, status, refund_status, total_cost')
        .eq('id', order.id)
        .single();

      if (fetchError || !freshOrder) {
        throw new Error(fetchError?.message || 'Failed to load order details for refund');
      }

      const result = await processManualRefund(freshOrder);
      if (!result?.success) {
        throw new Error(result?.error || 'Failed to process refund');
      }

      setOrders(prev => prev.map(o => (
        o.id === order.id
          ? { ...o, status: 'refunded', refund_status: 'succeeded' }
          : o
      )));
      toast.success(result.message || 'Order refunded successfully');
    } catch (err) {
      toast.error(err.message || 'Failed to refund order');
    } finally {
      setUpdatingOrderId(null);
    }
  }, [updatingOrderId]);

  // Toggle worker active state
  const handleToggleWorker = async (workerId, currentStatus) => {
    try {
      const { error } = await supabase
        .from('telegram_workers')
        .update({ is_active: !currentStatus, updated_at: new Date().toISOString() })
        .eq('id', workerId);

      if (error) throw error;
      setWorkers(prev => prev.map(w => w.id === workerId ? { ...w, is_active: !currentStatus } : w));
      toast.success(!currentStatus ? 'Worker activated' : 'Worker deactivated');
    } catch (err) {
      toast.error('Failed to update worker status: ' + err.message);
    }
  };

  // Group tasks by order_id
  const tasksByOrder = useMemo(() => {
    const map = {};
    for (const t of tasks) {
      if (!map[t.order_id]) map[t.order_id] = [];
      map[t.order_id].push(t);
    }
    return map;
  }, [tasks]);

  // Filtered orders
  const filteredOrders = useMemo(() => {
    return orders.filter(order => {
      // Status filter
      if (statusFilter !== 'all' && normalizeOrderStatus(order.status) !== normalizeOrderStatus(statusFilter)) {
        return false;
      }

      // Date filter (compare using local calendar date YYYY-MM-DD)
      if (dateFilter) {
        const d = new Date(order.created_at);
        const orderDate = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
        if (orderDate !== dateFilter) return false;
      }

      // Search term filter
      if (debouncedSearch.trim()) {
        const s = debouncedSearch.toLowerCase().trim();
        const cleanS = s.startsWith('#') ? s.substring(1) : s;

        if (searchType === 'order_id') {
          return order.id.toLowerCase().includes(cleanS);
        } else if (searchType === 'service_name') {
          return (order.service_name || '').toLowerCase().includes(s);
        } else if (searchType === 'user_info') {
          return (
            (order.user_name || '').toLowerCase().includes(s) ||
            (order.user_email || '').toLowerCase().includes(s) ||
            (order.user_phone || '').toLowerCase().includes(s) ||
            (order.user_id || '').toLowerCase().includes(s)
          );
        } else if (searchType === 'link') {
          return (order.link || '').toLowerCase().includes(s);
        } else if (searchType === 'comments') {
          return (order.comments || '').toLowerCase().includes(s);
        } else {
          // 'all'
          return (
            order.id.toLowerCase().includes(cleanS) ||
            (order.service_name || '').toLowerCase().includes(s) ||
            (order.link || '').toLowerCase().includes(s) ||
            (order.user_name || '').toLowerCase().includes(s) ||
            (order.user_email || '').toLowerCase().includes(s) ||
            (order.user_phone || '').toLowerCase().includes(s) ||
            (order.comments || '').toLowerCase().includes(s)
          );
        }
      }

      return true;
    });
  }, [orders, statusFilter, dateFilter, debouncedSearch, searchType]);

  // Filtered workers
  const filteredWorkers = useMemo(() => {
    if (!debouncedSearch.trim()) return workers;
    const s = debouncedSearch.toLowerCase().trim();
    return workers.filter(w => 
      (w.first_name && w.first_name.toLowerCase().includes(s)) ||
      (w.telegram_username && w.telegram_username.toLowerCase().includes(s)) ||
      String(w.telegram_user_id).includes(s)
    );
  }, [workers, debouncedSearch]);

  // Pagination for orders
  const totalPages = Math.max(1, Math.ceil(filteredOrders.length / ITEMS_PER_PAGE));
  const paginatedOrders = useMemo(() => {
    const start = (page - 1) * ITEMS_PER_PAGE;
    return filteredOrders.slice(start, start + ITEMS_PER_PAGE);
  }, [filteredOrders, page]);

  // Pagination for workers
  const totalWorkerPages = Math.max(1, Math.ceil(filteredWorkers.length / ITEMS_PER_PAGE));
  const paginatedWorkers = useMemo(() => {
    const start = (page - 1) * ITEMS_PER_PAGE;
    return filteredWorkers.slice(start, start + ITEMS_PER_PAGE);
  }, [filteredWorkers, page]);

  // Summary stats
  const totalCommentsFulfilled = useMemo(() => {
    return workers.reduce((sum, w) => sum + (w.total_comments_completed || 0), 0);
  }, [workers]);

  const orderStats = useMemo(() => {
    const now = new Date();
    const todayKey = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
    const toLocalKey = (dateStr) => {
      const d = new Date(dateStr);
      return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    };

    const scopedOrders = dateFilter
      ? orders.filter(order => order.created_at && toLocalKey(order.created_at) === dateFilter)
      : orders;

    let today = 0;
    let completed = 0;
    let refunded = 0;
    let comments = 0;

    for (const order of scopedOrders) {
      if (order.created_at && toLocalKey(order.created_at) === todayKey) today++;
      const st = normalizeOrderStatus(order.status);
      if (st === 'completed') completed++;
      if (st === 'refunded' || st === 'refunds') refunded++;
      const orderTasks = tasksByOrder[order.id] || [];
      comments += order.comments_done ?? orderTasks.reduce((acc, t) => acc + (t.comments_done || 0), 0);
    }

    return {
      total: scopedOrders.length,
      today: dateFilter ? scopedOrders.length : today,
      completed,
      refunded,
      comments: dateFilter ? comments : totalCommentsFulfilled
    };
  }, [orders, dateFilter, tasksByOrder, totalCommentsFulfilled]);

  // ── Desktop Table Header for Orders ───────────────────────────────────────
  const renderTableHeader = useCallback(() => (
    <div className="grid grid-cols-[120px_110px_140px_80px_115px_170px_170px_minmax(180px,1fr)_145px] gap-4 p-4 font-semibold text-sm min-w-[1260px]">
      <div>Status</div>
      <div>Order No</div>
      <div>Progress</div>
      <div>Quantity</div>
      <div>Time</div>
      <div>User</div>
      <div>Service</div>
      <div>Link</div>
      <div>Actions</div>
    </div>
  ), []);

  // ── Desktop Table Row for Orders ──────────────────────────────────────────
  const renderTableRow = useCallback((order) => {
    const orderTasks = tasksByOrder[order.id] || [];
    const commentsDone = order.comments_done ?? orderTasks.reduce((acc, t) => acc + (t.comments_done || 0), 0);
    const progressPct = Math.min(100, Math.round((commentsDone / (order.quantity || 1)) * 100));
    const normalizedStatus = normalizeOrderStatus(order.status);
    const statusOptions = getStatusOptionsForOrder(order.status);
    const isUpdating = updatingOrderId === order.id;

    return (
      <div className="grid grid-cols-[120px_110px_140px_80px_115px_170px_170px_minmax(180px,1fr)_145px] gap-4 p-4 items-start bg-white hover:bg-gray-50 transition-colors min-h-[90px] border-b border-gray-100 last:border-b-0">
        {/* Status */}
        <div className="flex flex-col gap-1">
          <span className={`px-3 py-1.5 rounded-full text-xs font-medium flex items-center gap-1.5 w-fit ${getStatusBadgeClass(order.status)}`}>
            {order.status || 'pending'}
          </span>
        </div>

        {/* Order No */}
        <div className="flex flex-col gap-1">
          <span className="font-mono text-xs font-bold text-gray-900" title={order.id}>
            #{order.id.substring(0, 8)}
          </span>
          {order.comments && (
            <button
              type="button"
              onClick={() => setSelectedCommentsOrder(order)}
              className="text-[11px] text-indigo-600 hover:text-indigo-800 font-medium underline text-left flex items-center gap-0.5 mt-0.5"
            >
              <Eye className="w-3 h-3" />
              Comments
            </button>
          )}
        </div>

        {/* Progress */}
        <div className="flex flex-col gap-1 w-full max-w-[140px]">
          <div className="flex justify-between items-center text-xs">
            <span className="font-bold text-gray-800">{commentsDone} / {order.quantity}</span>
            <span className="text-[10px] text-gray-500 font-semibold">{progressPct}%</span>
          </div>
          <div className="w-full bg-gray-100 rounded-full h-1.5 overflow-hidden">
            <div 
              className={`h-full transition-all ${progressPct >= 100 ? 'bg-emerald-500' : 'bg-sky-500'}`}
              style={{ width: `${progressPct}%` }}
            />
          </div>
          {orderTasks.length > 0 && (
            <div className="flex flex-wrap gap-1 mt-0.5">
              {orderTasks.slice(0, 2).map((t, i) => (
                <span key={i} className="text-[9px] bg-sky-50 text-sky-700 px-1 py-0.2 rounded border border-sky-100">
                  @{t.worker?.telegram_username || t.worker?.first_name || 'Worker'} (+{t.comments_done})
                </span>
              ))}
              {orderTasks.length > 2 && (
                <span className="text-[9px] text-gray-400">+{orderTasks.length - 2}</span>
              )}
              <button
                type="button"
                onClick={() => setSelectedTasksOrder(order)}
                className="text-[10px] text-indigo-600 hover:text-indigo-800 font-medium underline flex items-center gap-0.5"
              >
                Tasks ({orderTasks.length})
              </button>
            </div>
          )}
        </div>

        {/* Quantity */}
        <div>
          <p className="text-xs font-semibold text-gray-900">{order.quantity} units</p>
        </div>

        {/* Time */}
        <div className="flex flex-col">
          <span className="text-xs text-gray-900">{new Date(order.created_at).toLocaleDateString()}</span>
          <span className="text-[10px] text-gray-500">
            {new Date(order.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
          </span>
        </div>

        {/* User */}
        <div className="flex flex-col min-w-0">
          <p className="font-medium text-gray-900 text-xs truncate" title={order.user_name || 'Unknown'}>
            {order.user_name || 'Customer'}
          </p>
          <p className="text-[11px] text-gray-500 truncate" title={order.user_email || order.user_id}>
            {order.user_email || order.user_id?.slice(0, 8)}
          </p>
          {order.user_phone && (
            <p className="text-[10px] text-gray-400 truncate">📱 {order.user_phone}</p>
          )}
        </div>

        {/* Service */}
        <div className="flex flex-col gap-1 min-w-0">
          <p className="text-xs font-medium text-gray-900 line-clamp-2" title={order.service_name}>
            {order.service_name}
          </p>
          <div className="flex items-center gap-1">
            <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-semibold bg-sky-50 text-sky-700 border border-sky-200">
              <Send className="w-2.5 h-2.5" /> Telegram Bot
            </span>
          </div>
        </div>

        {/* Link */}
        <div className="min-w-0">
          <div className="p-2 bg-gray-50 rounded-lg border border-gray-200/80 space-y-1">
            <div className="flex items-center justify-between">
              <span className="text-[9px] font-bold uppercase tracking-wider text-gray-500">Target</span>
              {order.link && (
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => handleCopyLink(order.link)}
                    className="inline-flex items-center gap-1 text-[10px] font-medium text-indigo-600 hover:text-indigo-800 bg-white px-1.5 py-0.5 rounded border border-indigo-200 active:scale-95 transition-transform"
                  >
                    {copiedLink === order.link ? (
                      <>
                        <Check className="w-3 h-3 text-emerald-600" />
                        <span className="text-emerald-700">Copied</span>
                      </>
                    ) : (
                      <>
                        <Copy className="w-3 h-3" />
                        <span>Copy</span>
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
                    <ExternalLink className="w-3 h-3" />
                  </a>
                </div>
              )}
            </div>
            <p className="text-[11px] font-mono text-gray-700 truncate" title={order.link}>
              {order.link || 'No link'}
            </p>
            {order.link && order.link.includes('(null)') && (
              <span className="inline-block mt-1 text-[10px] font-medium text-amber-700 bg-amber-50 px-1.5 py-0.5 rounded border border-amber-200">
                ⚠️ Corrupted TikTok link (app glitch)
              </span>
            )}
          </div>
        </div>

        {/* Actions */}
        <div className="flex flex-col gap-1.5">
          <Select
            value={normalizedStatus}
            disabled={isUpdating}
            onValueChange={(val) => handleOrderStatusUpdate(order.id, val)}
          >
            <SelectTrigger className="h-8 text-xs">
              <SelectValue placeholder="Select status" />
            </SelectTrigger>
            <SelectContent>
              {statusOptions.map((opt) => (
                <SelectItem key={opt.value} value={opt.value}>
                  {opt.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          {normalizedStatus !== 'completed' && (
            <Button
              size="sm"
              variant="outline"
              disabled={isUpdating}
              className="h-7 text-[11px] font-medium text-emerald-600 hover:text-emerald-700 hover:bg-emerald-50 border-emerald-300"
              onClick={() => handleMarkCompleted(order.id)}
            >
              <CheckCircle2 className="w-3 h-3 mr-1" />
              Complete
            </Button>
          )}
          {(normalizedStatus === 'canceled' || normalizedStatus === 'submission_failed') &&
            order.refund_status !== 'succeeded' && (
              <Button
                size="sm"
                variant="outline"
                disabled={isUpdating || order.refund_status === 'pending'}
                className="h-7 text-[11px] font-medium text-red-600 hover:text-red-700 hover:bg-red-50 border-red-300"
                onClick={() => handleRefundOrder(order)}
              >
                {order.refund_status === 'pending' ? 'Refunding...' : 'Refund'}
              </Button>
            )}
        </div>
      </div>
    );
  }, [handleOrderStatusUpdate, handleMarkCompleted, handleRefundOrder, handleCopyLink, copiedLink, tasksByOrder, updatingOrderId]);

  // ── Mobile Card for Orders ────────────────────────────────────────────────
  const renderMobileCard = useCallback((order) => {
    const orderTasks = tasksByOrder[order.id] || [];
    const commentsDone = order.comments_done ?? orderTasks.reduce((acc, t) => acc + (t.comments_done || 0), 0);
    const progressPct = Math.min(100, Math.round((commentsDone / (order.quantity || 1)) * 100));
    const normalizedStatus = normalizeOrderStatus(order.status);
    const statusOptions = getStatusOptionsForOrder(order.status);
    const isUpdating = updatingOrderId === order.id;

    return (
      <div className="bg-white p-4 rounded-xl border border-gray-200 shadow-sm space-y-3">
        {/* Top Header */}
        <div className="flex items-center justify-between">
          <span className={`px-3 py-1 rounded-full text-xs font-medium ${getStatusBadgeClass(order.status)}`}>
            {order.status || 'pending'}
          </span>
          <span className="font-mono text-xs font-bold text-gray-900">
            #{order.id.substring(0, 8)}
          </span>
        </div>

        {/* Progress Bar */}
        <div className="space-y-1">
          <div className="flex justify-between items-center text-xs">
            <span className="font-semibold text-gray-700">Progress: {commentsDone} / {order.quantity} comments</span>
            <span className="font-bold text-sky-600">{progressPct}%</span>
          </div>
          <div className="w-full bg-gray-100 rounded-full h-2 overflow-hidden">
            <div 
              className={`h-full transition-all ${progressPct >= 100 ? 'bg-emerald-500' : 'bg-sky-500'}`}
              style={{ width: `${progressPct}%` }}
            />
          </div>
        </div>

        {/* Service & User Details */}
        <div className="space-y-1 pt-1 border-t border-gray-100">
          <p className="text-xs text-gray-500">Service</p>
          <p className="text-sm font-semibold text-gray-900">{order.service_name}</p>
          <div className="flex items-center gap-1 mt-1">
            <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-semibold bg-sky-50 text-sky-700 border border-sky-200">
              <Send className="w-2.5 h-2.5" /> Telegram Bot
            </span>
          </div>
        </div>

        <div className="space-y-1 pt-1 border-t border-gray-100">
          <p className="text-xs text-gray-500">User</p>
          <p className="text-sm font-medium text-gray-900">{order.user_name || 'Customer'}</p>
          <p className="text-xs text-gray-500">{order.user_email || order.user_id?.slice(0, 8)}</p>
          {order.user_phone && <p className="text-xs text-gray-400">📱 {order.user_phone}</p>}
        </div>

        {/* Target Link Box */}
        <div className="p-2.5 bg-gray-50 rounded-lg border border-gray-200/80 space-y-1">
          <div className="flex items-center justify-between">
            <span className="text-[10px] font-bold uppercase tracking-wider text-gray-500">Target Post</span>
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
                      <span>Copy</span>
                    </>
                  )}
                </button>
                <a
                  href={order.link.startsWith('http') ? order.link : `https://${order.link}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="p-1 text-gray-500 hover:text-indigo-600 rounded bg-white border border-gray-200 active:scale-95"
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                </a>
              </div>
            )}
          </div>
          <p className="text-xs font-mono text-gray-800 break-all select-all">
            {order.link || 'No link provided'}
          </p>
          {order.link && order.link.includes('(null)') && (
            <p className="mt-1 text-[11px] text-amber-700 bg-amber-50 p-1.5 rounded border border-amber-200">
              ⚠️ <b>Corrupted TikTok Link:</b> Customer's TikTok app glitch generated <code>(null)</code> without the video ID.
            </p>
          )}
        </div>

        {/* Custom Comments */}
        {order.comments && (
          <div className="p-2 bg-indigo-50/60 rounded-lg border border-indigo-100 text-xs text-indigo-950">
            <p className="font-semibold text-[11px] text-indigo-700 mb-0.5">Custom Comments / Instructions:</p>
            <p className="whitespace-pre-line font-mono text-[11px] break-words">{order.comments}</p>
          </div>
        )}

        {/* Actions */}
        <div className="pt-3 border-t border-gray-200 space-y-2.5">
          <div className="space-y-1">
            <label
              htmlFor={`mobile-order-status-${order.id}`}
              className="block text-[11px] font-semibold uppercase tracking-wider text-gray-500"
            >
              {isUpdating ? 'Updating Status...' : 'Change Status'}
            </label>
            <div className="relative">
              <select
                id={`mobile-order-status-${order.id}`}
                aria-label="Change order status"
                value={normalizedStatus}
                disabled={isUpdating}
                onChange={(e) => handleOrderStatusUpdate(order.id, e.target.value)}
                className="w-full min-h-[44px] appearance-none rounded-md border border-gray-300 bg-white px-3 pr-9 py-2 text-sm font-medium text-gray-900 shadow-sm focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/20 disabled:opacity-60 disabled:cursor-not-allowed"
              >
                {statusOptions.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
              <ChevronDown className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 h-4 w-4 text-gray-500" />
            </div>
          </div>
          {normalizedStatus !== 'completed' && (
            <Button
              onClick={() => handleMarkCompleted(order.id)}
              disabled={isUpdating}
              variant="outline"
              size="sm"
              className="w-full min-h-[44px] text-emerald-600 hover:text-emerald-700 border-emerald-300 hover:bg-emerald-50 font-medium"
            >
              <CheckCircle2 className="w-4 h-4 mr-1.5" />
              Mark Completed
            </Button>
          )}
          {(normalizedStatus === 'canceled' || normalizedStatus === 'submission_failed') &&
            order.refund_status !== 'succeeded' && (
              <Button
                onClick={() => handleRefundOrder(order)}
                disabled={isUpdating || order.refund_status === 'pending'}
                variant="outline"
                size="sm"
                className="w-full min-h-[44px] text-red-600 hover:text-red-700 border-red-300 hover:bg-red-50 font-medium"
              >
                {order.refund_status === 'pending' ? 'Refund Pending...' : 'Refund'}
              </Button>
            )}
        </div>
      </div>
    );
  }, [handleOrderStatusUpdate, handleMarkCompleted, handleRefundOrder, handleCopyLink, copiedLink, tasksByOrder, updatingOrderId]);

  // ── Desktop Table for Workers ─────────────────────────────────────────────
  const renderWorkersTableHeader = useCallback(() => (
    <div className="grid grid-cols-12 gap-4 p-4 font-semibold text-sm min-w-[1000px]">
      <div className="col-span-1">Rank</div>
      <div className="col-span-3">Worker</div>
      <div className="col-span-2">Telegram ID</div>
      <div className="col-span-2">Comments Done</div>
      <div className="col-span-2">Orders Fulfilled</div>
      <div className="col-span-1">Status</div>
      <div className="col-span-1">Actions</div>
    </div>
  ), []);

  const renderWorkersTableRow = useCallback((w, idx) => {
    const medal = idx === 0 ? '🥇' : idx === 1 ? '🥈' : idx === 2 ? '🥉' : `#${idx + 1}`;
    return (
      <div className="grid grid-cols-12 gap-4 p-4 items-center bg-white hover:bg-gray-50 transition-colors min-h-[60px] border-b border-gray-100 last:border-b-0">
        <div className="col-span-1 font-bold text-sm">{medal}</div>
        <div className="col-span-3">
          <p className="font-semibold text-gray-900 text-sm">{w.first_name || 'Worker'}</p>
          <p className="text-xs text-gray-500">@{w.telegram_username || 'no_username'}</p>
        </div>
        <div className="col-span-2">
          <span className="font-mono text-xs bg-gray-50 px-2 py-0.5 rounded border border-gray-200">
            {w.telegram_user_id}
          </span>
        </div>
        <div className="col-span-2 font-bold text-emerald-600 text-sm">
          {w.total_comments_completed || 0}
        </div>
        <div className="col-span-2 font-medium text-gray-700 text-sm">
          {w.total_orders_completed || 0}
        </div>
        <div className="col-span-1">
          <span className={`px-2 py-0.5 rounded-full text-[11px] font-semibold ${
            w.is_active ? 'bg-green-100 text-green-700' : 'bg-red-100 text-red-700'
          }`}>
            {w.is_active ? 'Active' : 'Disabled'}
          </span>
        </div>
        <div className="col-span-1">
          <Button
            size="sm"
            variant="ghost"
            onClick={() => handleToggleWorker(w.id, w.is_active)}
            className="h-8 px-2"
          >
            {w.is_active ? (
              <ToggleRight className="w-5 h-5 text-emerald-600" />
            ) : (
              <ToggleLeft className="w-5 h-5 text-gray-400" />
            )}
          </Button>
        </div>
      </div>
    );
  }, []);

  const renderWorkersCard = useCallback((w, idx) => {
    const medal = idx === 0 ? '🥇' : idx === 1 ? '🥈' : idx === 2 ? '🥉' : `#${idx + 1}`;
    return (
      <div className="bg-white p-4 rounded-xl border border-gray-200 shadow-sm space-y-2">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <span className="text-base">{medal}</span>
            <div>
              <p className="font-bold text-sm text-gray-900">{w.first_name || 'Worker'}</p>
              <p className="text-xs text-gray-500">@{w.telegram_username || 'no_username'}</p>
            </div>
          </div>
          <span className={`px-2 py-0.5 rounded-full text-xs font-semibold ${
            w.is_active ? 'bg-green-100 text-green-700' : 'bg-red-100 text-red-700'
          }`}>
            {w.is_active ? 'Active' : 'Disabled'}
          </span>
        </div>
        <div className="flex justify-between items-center text-xs pt-2 border-t border-gray-100">
          <span className="text-gray-500">Telegram ID: <code className="font-mono text-gray-700">{w.telegram_user_id}</code></span>
          <span className="font-bold text-emerald-600">{w.total_comments_completed || 0} comments</span>
        </div>
        <div className="pt-2 flex justify-end">
          <Button
            size="sm"
            variant="outline"
            onClick={() => handleToggleWorker(w.id, w.is_active)}
            className="text-xs"
          >
            {w.is_active ? 'Deactivate Worker' : 'Activate Worker'}
          </Button>
        </div>
      </div>
    );
  }, []);

  if (loading && orders.length === 0 && workers.length === 0) {
    return (
      <div className="bg-white border border-gray-200 rounded-lg p-4 sm:p-6 shadow-sm">
        <div className="space-y-4">
          <div className="h-8 bg-gray-200 rounded animate-pulse w-1/3"></div>
          <div className="h-12 bg-gray-200 rounded animate-pulse"></div>
          <div className="space-y-2">
            {[1, 2, 3, 4, 5].map((i) => (
              <div key={i} className="h-20 bg-gray-200 rounded animate-pulse"></div>
            ))}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="bg-white border border-gray-200 rounded-lg p-4 sm:p-6 shadow-sm w-full max-w-full overflow-hidden space-y-6">
      {/* Top Tab Selector */}
      <div className="flex border-b border-gray-200 pb-3 gap-2">
        <button
          onClick={() => { setActiveTab('orders'); setPage(1); }}
          className={`px-4 py-2 text-sm font-bold rounded-lg transition-colors flex items-center gap-2 ${
            activeTab === 'orders' ? 'bg-indigo-600 text-white shadow-sm' : 'bg-gray-100 text-gray-600 hover:bg-gray-200'
          }`}
        >
          <Send className="w-4 h-4" />
          Telegram Tasks ({orders.length})
        </button>
        <button
          onClick={() => { setActiveTab('workers'); setPage(1); }}
          className={`px-4 py-2 text-sm font-bold rounded-lg transition-colors flex items-center gap-2 ${
            activeTab === 'workers' ? 'bg-indigo-600 text-white shadow-sm' : 'bg-gray-100 text-gray-600 hover:bg-gray-200'
          }`}
        >
          <Award className="w-4 h-4" />
          Worker Leaderboard ({workers.length})
        </button>
      </div>

      {/* Header with Title, Date Picker, and Refresh */}
      <div className="flex flex-col gap-4">
        <div className="flex flex-col sm:flex-row gap-4 items-start sm:items-center justify-between">
          <div className="flex items-center gap-4">
            <h2 className="text-xl sm:text-2xl font-bold text-gray-900 flex items-center gap-2">
              <Send className="w-6 h-6 text-indigo-600" />
              {activeTab === 'orders' ? 'Telegram Comment Tasks' : 'Telegram Worker Leaderboard'}
            </h2>
          </div>
          <div className="flex items-center gap-2 w-full sm:w-auto">
            {activeTab === 'orders' && (
              <div className="relative flex-1 sm:w-48">
                <Calendar className="absolute left-3 top-1/2 transform -translate-y-1/2 text-gray-400 w-4 h-4 pointer-events-none" />
                <Input
                  type="date"
                  aria-label="Filter by date"
                  value={dateFilter}
                  onChange={(e) => {
                    setDateFilter(e.target.value);
                    setPage(1);
                  }}
                  className="w-full h-11 text-sm pl-9 pr-8"
                />
                {dateFilter && (
                  <button
                    type="button"
                    onClick={() => {
                      setDateFilter('');
                      setPage(1);
                    }}
                    aria-label="Clear date filter"
                    className="absolute right-2.5 top-1/2 transform -translate-y-1/2 text-gray-400 hover:text-gray-700"
                  >
                    <X className="w-4 h-4" />
                  </button>
                )}
              </div>
            )}
            <Button
              onClick={handleRefresh}
              disabled={refreshing}
              variant="outline"
              size="sm"
              className="flex items-center gap-2 min-h-[44px] shrink-0"
            >
              <RefreshCw className={`w-4 h-4 ${refreshing ? 'animate-spin' : ''}`} />
              Refresh
            </Button>
          </div>
        </div>
      </div>

      {/* Quick Metrics Bar */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-4">
        <Card className="bg-sky-50 border-sky-200 shadow-none">
          <CardContent className="p-4 flex items-center gap-3">
            <div className="p-2.5 bg-sky-100 text-sky-700 rounded-xl">
              <Users className="w-5 h-5" />
            </div>
            <div>
              <p className="text-xs text-sky-700 font-medium">Workers</p>
              <p className="text-xl font-bold text-sky-950">{workers.length}</p>
            </div>
          </CardContent>
        </Card>

        <Card className="bg-emerald-50 border-emerald-200 shadow-none">
          <CardContent className="p-4 flex items-center gap-3">
            <div className="p-2.5 bg-emerald-100 text-emerald-700 rounded-xl">
              <MessageSquare className="w-5 h-5" />
            </div>
            <div>
              <p className="text-xs text-emerald-700 font-medium">Comments</p>
              <p className="text-xl font-bold text-emerald-950">{orderStats.comments.toLocaleString()}</p>
            </div>
          </CardContent>
        </Card>

        <Card className="bg-indigo-50 border-indigo-200 shadow-none">
          <CardContent className="p-4 flex items-center gap-3">
            <div className="p-2.5 bg-indigo-100 text-indigo-700 rounded-xl">
              <Send className="w-5 h-5" />
            </div>
            <div>
              <p className="text-xs text-indigo-700 font-medium">Total Orders</p>
              <p className="text-xl font-bold text-indigo-950">{orderStats.total}</p>
            </div>
          </CardContent>
        </Card>

        <Card className="bg-amber-50 border-amber-200 shadow-none">
          <CardContent className="p-4 flex items-center gap-3">
            <div className="p-2.5 bg-amber-100 text-amber-700 rounded-xl">
              <Calendar className="w-5 h-5" />
            </div>
            <div>
              <p className="text-xs text-amber-700 font-medium">{dateFilter ? 'Selected Date' : 'Today'}</p>
              <p className="text-xl font-bold text-amber-950">{orderStats.today}</p>
            </div>
          </CardContent>
        </Card>

        <Card className="bg-green-50 border-green-200 shadow-none">
          <CardContent className="p-4 flex items-center gap-3">
            <div className="p-2.5 bg-green-100 text-green-700 rounded-xl">
              <CheckCircle2 className="w-5 h-5" />
            </div>
            <div>
              <p className="text-xs text-green-700 font-medium">Completed</p>
              <p className="text-xl font-bold text-green-950">{orderStats.completed}</p>
            </div>
          </CardContent>
        </Card>

        <Card className="bg-purple-50 border-purple-200 shadow-none">
          <CardContent className="p-4 flex items-center gap-3">
            <div className="p-2.5 bg-purple-100 text-purple-700 rounded-xl">
              <RefreshCw className="w-5 h-5" />
            </div>
            <div>
              <p className="text-xs text-purple-700 font-medium">Refunded</p>
              <p className="text-xl font-bold text-purple-950">{orderStats.refunded}</p>
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Filter and Search Bar (matching AdminOrders.jsx) */}
      <div className="flex flex-col gap-3">
        <div className="flex flex-col sm:flex-row gap-3">
          {activeTab === 'orders' && (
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
                <SelectItem value="order_id">Order ID</SelectItem>
                <SelectItem value="service_name">Service Name</SelectItem>
                <SelectItem value="user_info">User Info</SelectItem>
                <SelectItem value="link">Link</SelectItem>
                <SelectItem value="comments">Comments</SelectItem>
              </SelectContent>
            </Select>
          )}

          <div className="relative flex-1">
            <Search className="absolute left-3 top-1/2 transform -translate-y-1/2 text-gray-400 w-5 h-5" />
            <Input
              placeholder={activeTab === 'orders' 
                ? "Search by order ID, username, email, phone, service name, comments, or link..." 
                : "Search workers by name, username, or telegram ID..."}
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              className="pl-11 h-12 text-base"
            />
          </div>
        </div>

        {activeTab === 'orders' && (
          <div className="flex flex-col sm:flex-row gap-3">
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
                {ORDER_STATUS_OPTIONS.map((opt) => (
                  <SelectItem key={opt.value} value={opt.value}>
                    {opt.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        )}
      </div>

      {/* Main Content Area */}
      {activeTab === 'orders' ? (
        paginatedOrders.length === 0 ? (
          <div className="text-center py-12 bg-white rounded-xl border border-gray-200 text-gray-500">
            No telegram comment orders found matching your search or filters.
          </div>
        ) : (
          <>
            <ResponsiveTable
              items={paginatedOrders}
              renderTableHeader={renderTableHeader}
              renderTableRow={renderTableRow}
              renderCard={renderMobileCard}
              useVirtualScroll={false}
              emptyMessage="No orders found"
              minTableWidth="1260px"
              itemHeight={90}
            />

            {/* Pagination Controls */}
            <div className="flex flex-wrap items-center justify-between gap-2 mt-4">
              <div className="text-sm text-gray-600">
                Showing {(page - 1) * ITEMS_PER_PAGE + 1} to {Math.min(page * ITEMS_PER_PAGE, filteredOrders.length)} of {filteredOrders.length} orders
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
        )
      ) : (
        /* Worker Leaderboard Tab */
        paginatedWorkers.length === 0 ? (
          <div className="text-center py-12 bg-white rounded-xl border border-gray-200 text-gray-500">
            No workers found matching your search.
          </div>
        ) : (
          <>
            <ResponsiveTable
              items={paginatedWorkers}
              renderTableHeader={renderWorkersTableHeader}
              renderTableRow={renderWorkersTableRow}
              renderCard={renderWorkersCard}
              useVirtualScroll={false}
              emptyMessage="No workers found"
              minTableWidth="1000px"
              itemHeight={60}
            />

            {/* Pagination Controls for Workers */}
            <div className="flex flex-wrap items-center justify-between gap-2 mt-4">
              <div className="text-sm text-gray-600">
                Showing {(page - 1) * ITEMS_PER_PAGE + 1} to {Math.min(page * ITEMS_PER_PAGE, filteredWorkers.length)} of {filteredWorkers.length} workers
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
                  {Array.from({ length: Math.min(5, totalWorkerPages) }, (_, i) => {
                    let pageNum;
                    if (totalWorkerPages <= 5) {
                      pageNum = i + 1;
                    } else if (page <= 3) {
                      pageNum = i + 1;
                    } else if (page >= totalWorkerPages - 2) {
                      pageNum = totalWorkerPages - 4 + i;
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
                  onClick={() => setPage(prev => Math.min(totalWorkerPages, prev + 1))}
                  disabled={page === totalWorkerPages}
                  variant="outline"
                  size="sm"
                >
                  Next
                </Button>
              </div>
            </div>
          </>
        )
      )}

      {/* Custom Comments Modal */}
      <Dialog open={!!selectedCommentsOrder} onOpenChange={() => setSelectedCommentsOrder(null)}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <MessageSquare className="w-5 h-5 text-indigo-600" />
              Buyer Comment Instructions
            </DialogTitle>
          </DialogHeader>
          <div className="space-y-4 pt-2">
            <div>
              <p className="text-xs text-gray-500">Order ID</p>
              <p className="font-mono text-sm font-bold text-gray-900">#{selectedCommentsOrder?.id}</p>
            </div>
            <div>
              <p className="text-xs text-gray-500">Service</p>
              <p className="text-sm font-medium text-gray-900">{selectedCommentsOrder?.service_name}</p>
            </div>
            <div className="p-3 bg-gray-50 rounded-lg border border-gray-200">
              <p className="text-xs font-semibold text-gray-700 mb-1">Required Comments / Script:</p>
              <p className="text-sm font-mono whitespace-pre-wrap text-gray-800 break-words">
                {selectedCommentsOrder?.comments || 'No specific comments provided.'}
              </p>
            </div>
            <div className="flex justify-end pt-2">
              <Button onClick={() => setSelectedCommentsOrder(null)} variant="outline">
                Close
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      {/* Related Worker Tasks Modal */}
      <Dialog open={!!selectedTasksOrder} onOpenChange={() => setSelectedTasksOrder(null)}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Users className="w-5 h-5 text-indigo-600" />
              Related Worker Tasks
            </DialogTitle>
          </DialogHeader>
          <div className="space-y-4 pt-2">
            <div className="flex items-center justify-between text-xs text-gray-500">
              <span>Order ID: <strong className="font-mono text-gray-900">#{selectedTasksOrder?.id?.substring(0, 8)}</strong></span>
              <span>Quantity: <strong className="text-gray-900">{selectedTasksOrder?.quantity || 0}</strong></span>
            </div>
            <div className="max-h-72 overflow-y-auto divide-y divide-gray-100 border border-gray-200 rounded-lg">
              {(selectedTasksOrder ? (tasksByOrder[selectedTasksOrder.id] || []) : []).length === 0 ? (
                <div className="p-4 text-center text-sm text-gray-500">
                  No worker tasks recorded for this order yet.
                </div>
              ) : (
                (tasksByOrder[selectedTasksOrder.id] || []).map((t) => (
                  <div key={t.id} className="p-3 flex items-center justify-between gap-3 bg-white">
                    <div className="min-w-0">
                      <p className="text-sm font-semibold text-gray-900 truncate">
                        {t.worker?.first_name || 'Worker'}{' '}
                        <span className="text-xs font-normal text-gray-500">
                          @{t.worker?.telegram_username || t.telegram_user_id}
                        </span>
                      </p>
                      <p className="text-[11px] text-gray-500">
                        {t.submitted_at ? new Date(t.submitted_at).toLocaleString() : ''}
                      </p>
                    </div>
                    <span className="shrink-0 px-2.5 py-1 rounded-full text-xs font-bold bg-emerald-50 text-emerald-700 border border-emerald-200">
                      +{t.comments_done} comment{t.comments_done === 1 ? '' : 's'}
                    </span>
                  </div>
                ))
              )}
            </div>
            <div className="flex justify-end pt-2">
              <Button onClick={() => setSelectedTasksOrder(null)} variant="outline">
                Close
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
