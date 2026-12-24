import React, { useState, useEffect, useCallback, useRef } from 'react';
import {
  Search,
  RefreshCw,
  Copy,
  Check,
  ChevronDown,
  ChevronUp,
  ExternalLink,
  Package,
  AlertCircle,
  ChevronLeft,
  ChevronRight,
  ShoppingBag,
  Wallet,
} from 'lucide-react';
import { formatDistanceToNow, format } from 'date-fns';
import { toast } from 'sonner';
import { supabase } from '@/lib/supabase';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';

interface UserOrdersPanelProps {
  userId: string;
}

interface OrderRecord {
  id: string;
  api_order_id?: string | number | null;
  user_id: string;
  link?: string | null;
  quantity?: number | null;
  quantity_max?: number | null;
  total_cost?: number | string | null;
  status?: string | null;
  start_count?: number | null;
  remains?: number | null;
  smmgen_order_id?: string | null;
  smmcost_order_id?: string | null;
  jbsmmpanel_order_id?: number | string | null;
  worldofsmm_order_id?: string | null;
  g1618_order_id?: string | null;
  oldsmm_order_id?: string | null;
  apiowner_order_id?: string | null;
  tiksta_order_id?: string | null;
  smmraja_order_id?: string | null;
  smmtake_order_id?: string | null;
  quickmedia_order_id?: string | null;
  dynamic_provider?: string | null;
  dynamic_order_id?: string | null;
  component_provider_order_ids?: Array<{
    provider?: string | null;
    provider_order_id?: string | number | null;
    status?: string | null;
  }> | null;
  service_name?: string | null;
  last_provider_error?: string | null;
  refund_status?: string | null;
  created_at: string;
  completed_at?: string | null;
  services?: {
    id?: string;
    name?: string;
    platform?: string;
    service_type?: string;
  } | null;
  promotion_packages?: {
    id?: string;
    name?: string;
    platform?: string;
    service_type?: string;
  } | null;
}

interface UserSummary {
  totalOrders: number;
  totalSpent: number;
}

const PAGE_SIZE = 20;

const STATUS_OPTIONS = [
  { value: 'all', label: 'All Statuses' },
  { value: 'pending', label: 'Pending' },
  { value: 'processing', label: 'Processing' },
  { value: 'in progress', label: 'In Progress' },
  { value: 'completed', label: 'Completed' },
  { value: 'partial', label: 'Partial' },
  { value: 'canceled', label: 'Canceled' },
  { value: 'refunded', label: 'Refunded' },
  { value: 'submission_failed', label: 'Submission Failed' },
];

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const PROVIDER_LABELS: Record<string, string> = {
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

function isPlaceholderId(order: OrderRecord, value: unknown): boolean {
  if (value === null || value === undefined) return true;
  const text = String(value).trim();
  if (text === '' || text === '0') return true;
  if (text.toLowerCase().includes('not placed')) return true;
  return UUID_RE.test(text) && text === String(order.id);
}

function formatProviderName(provider?: string | null): string {
  if (!provider) return 'Provider';
  return PROVIDER_LABELS[provider.toLowerCase()] || provider;
}

function getProviderIds(order: OrderRecord): Array<{ provider: string; providerId: string }> {
  const results: Array<{ provider: string; providerId: string }> = [];
  const seen = new Set<string>();

  const add = (provider: string, rawVal: unknown) => {
    if (isPlaceholderId(order, rawVal)) return;
    const providerId = String(rawVal).trim();
    const key = `${provider}:${providerId}`;
    if (seen.has(key)) return;
    seen.add(key);
    results.push({ provider, providerId });
  };

  // Priority order matching AdminOrders.jsx
  add(formatProviderName(order.dynamic_provider || 'dynamic'), order.dynamic_order_id);
  add('SMM Raja', order.smmraja_order_id);
  add('SMM Take', order.smmtake_order_id);
  add('QuickMedia', order.quickmedia_order_id);
  add('Tiksta', order.tiksta_order_id);
  add('ApiOwner', order.apiowner_order_id);
  add('OldSMM', order.oldsmm_order_id);
  add('G1618', order.g1618_order_id);
  add('WorldOfSMM', order.worldofsmm_order_id);
  add('SMMCost', order.smmcost_order_id);
  add('JBSMMPanel', order.jbsmmpanel_order_id);
  add('SMMGen', order.smmgen_order_id);

  if (Array.isArray(order.component_provider_order_ids)) {
    for (const comp of order.component_provider_order_ids) {
      if (!comp || isPlaceholderId(order, comp.provider_order_id)) continue;
      add(formatProviderName(comp.provider), comp.provider_order_id);
    }
  }

  return results;
}

function getStatusBadgeClass(status?: string | null): string {
  const s = (status || '').toLowerCase();
  if (s === 'completed') return 'bg-emerald-100 text-emerald-800 border-emerald-200';
  if (s === 'in progress' || s === 'processing') return 'bg-blue-100 text-blue-800 border-blue-200';
  if (s === 'pending') return 'bg-amber-100 text-amber-800 border-amber-200';
  if (s === 'partial') return 'bg-purple-100 text-purple-800 border-purple-200';
  if (s === 'refunded') return 'bg-cyan-100 text-cyan-800 border-cyan-200';
  if (s === 'canceled' || s === 'cancelled' || s === 'submission_failed') {
    return 'bg-red-100 text-red-800 border-red-200';
  }
  return 'bg-slate-100 text-slate-700 border-slate-200';
}

function formatStatusLabel(status?: string | null): string {
  if (!status) return 'Unknown';
  return status
    .replace(/_/g, ' ')
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

function formatCurrency(amount: number | string | null | undefined): string {
  const num = Number(amount);
  if (!Number.isFinite(num)) return '₵0.00';
  return `₵${num.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

export const UserOrdersPanel: React.FC<UserOrdersPanelProps> = ({ userId }) => {
  const [orders, setOrders] = useState<OrderRecord[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(0);
  const [searchInput, setSearchInput] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [summary, setSummary] = useState<UserSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [expandedIds, setExpandedIds] = useState<Record<string, boolean>>({});
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Debounce search input
  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedSearch(searchInput.trim());
      setPage(0);
    }, 300);
    return () => clearTimeout(timer);
  }, [searchInput]);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
    };
  }, []);

  const fetchUserOrders = useCallback(
    async (opts?: { includeSummary?: boolean; isRefresh?: boolean }) => {
      if (!userId) return;
      if (opts?.isRefresh) {
        setRefreshing(true);
      } else {
        setLoading(true);
      }
      setError(null);

      try {
        const sessionRes = await supabase.auth.getSession();
        const token = sessionRes.data.session?.access_token;

        let loadedViaApi = false;
        if (token) {
          try {
            const response = await fetch('/api/admin/orders-list', {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                Authorization: `Bearer ${token}`,
              },
              body: JSON.stringify({
                userId,
                page,
                limit: PAGE_SIZE,
                statusFilter,
                searchTerm: debouncedSearch,
                searchType: 'all',
                includeUserSummary: Boolean(opts?.includeSummary),
              }),
            });

            if (response.ok) {
              const result = await response.json();
              if (result.success) {
                setOrders(Array.isArray(result.orders) ? result.orders : []);
                setTotal(typeof result.total === 'number' ? result.total : 0);
                if (result.userSummary) {
                  setSummary(result.userSummary);
                }
                loadedViaApi = true;
              }
            }
          } catch {
            // Fall back to direct Supabase query below (e.g. local dev without /api proxy)
          }
        }

        if (!loadedViaApi) {
          const from = page * PAGE_SIZE;
          const to = from + PAGE_SIZE - 1;

          let query = supabase
            .from('orders')
            .select(
              `id, api_order_id, user_id, link, quantity, total_cost, status, start_count, remains,
               smmgen_order_id, smmcost_order_id, jbsmmpanel_order_id, worldofsmm_order_id,
               g1618_order_id, oldsmm_order_id, apiowner_order_id, tiksta_order_id,
               smmraja_order_id, smmtake_order_id, quickmedia_order_id,
               dynamic_provider, dynamic_order_id, component_provider_order_ids, service_name, last_provider_error,
               refund_status, created_at, completed_at,
               services ( id, name, platform, service_type ),
               promotion_packages ( id, name, platform, service_type )`,
              { count: 'exact' }
            )
            .eq('user_id', userId);

          if (statusFilter && statusFilter !== 'all') {
            query = query.eq('status', statusFilter);
          }

          if (debouncedSearch) {
            const pattern = `%${debouncedSearch}%`;
            const isUuid = /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/.test(debouncedSearch);
            const isNumeric = /^\d+$/.test(debouncedSearch);
            const conds = [
              `link.ilike.${pattern}`,
              `smmgen_order_id.ilike.${pattern}`,
              `smmcost_order_id.ilike.${pattern}`,
              `worldofsmm_order_id.ilike.${pattern}`,
              `g1618_order_id.ilike.${pattern}`,
              `oldsmm_order_id.ilike.${pattern}`,
              `apiowner_order_id.ilike.${pattern}`,
              `tiksta_order_id.ilike.${pattern}`,
              `smmraja_order_id.ilike.${pattern}`,
              `smmtake_order_id.ilike.${pattern}`,
              `quickmedia_order_id.ilike.${pattern}`,
              `dynamic_order_id.ilike.${pattern}`,
            ];
            if (isUuid) conds.push(`id.eq.${debouncedSearch}`);
            if (isNumeric) conds.push(`jbsmmpanel_order_id.eq.${debouncedSearch}`);
            query = query.or(conds.join(','));
          }

          const { data: rows, error: dbErr, count } = await query
            .order('created_at', { ascending: false })
            .range(from, to);

          if (dbErr) throw dbErr;

          setOrders(Array.isArray(rows) ? rows : []);
          setTotal(typeof count === 'number' ? count : rows?.length || 0);

          if (opts?.includeSummary) {
            const { data: summaryRows } = await supabase
              .from('orders')
              .select('total_cost, status')
              .eq('user_id', userId);

            if (Array.isArray(summaryRows)) {
              let totalSpent = 0;
              for (const row of summaryRows) {
                const st = String(row.status || '').toLowerCase();
                if (st !== 'canceled' && st !== 'cancelled' && st !== 'refunded') {
                  totalSpent += Number(row.total_cost) || 0;
                }
              }
              setSummary({
                totalOrders: summaryRows.length,
                totalSpent: Number(totalSpent.toFixed(2)),
              });
            }
          }
        }
      } catch (err: any) {
        setError(err?.message || 'Unable to load orders');
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [userId, page, statusFilter, debouncedSearch]
  );

  // Initial load & when filters/page change
  const hasLoadedSummaryRef = useRef(false);
  useEffect(() => {
    const shouldFetchSummary = !hasLoadedSummaryRef.current;
    hasLoadedSummaryRef.current = true;
    fetchUserOrders({ includeSummary: shouldFetchSummary });
  }, [fetchUserOrders]);

  const handleRefresh = () => {
    fetchUserOrders({ includeSummary: true, isRefresh: true });
  };

  const handleStatusChange = (val: string) => {
    setStatusFilter(val);
    setPage(0);
  };

  const toggleExpand = (orderId: string) => {
    setExpandedIds((prev) => ({ ...prev, [orderId]: !prev[orderId] }));
  };

  const handleCopy = async (e: React.MouseEvent, value: string, label: string, key: string) => {
    e.stopPropagation();
    try {
      await navigator.clipboard.writeText(value);
      setCopiedKey(key);
      toast.success(`${label} copied`);
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
      copyTimerRef.current = setTimeout(() => setCopiedKey(null), 1500);
    } catch {
      toast.error(`Failed to copy ${label}`);
    }
  };

  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const startIndex = total === 0 ? 0 : page * PAGE_SIZE + 1;
  const endIndex = Math.min(total, (page + 1) * PAGE_SIZE);

  return (
    <div className="space-y-4">
      {/* Summary Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-200 bg-slate-50/80 px-3.5 py-2.5">
        <div className="flex flex-wrap items-center gap-4">
          <div className="flex items-center gap-2">
            <div className="flex h-8 w-8 items-center justify-center rounded-md bg-indigo-50 text-indigo-600">
              <ShoppingBag className="h-4 w-4" />
            </div>
            <div>
              <p className="text-[11px] font-medium uppercase tracking-wide text-slate-500">
                Total Orders
              </p>
              <p className="text-sm font-semibold text-slate-900 tabular-nums">
                {summary ? summary.totalOrders.toLocaleString() : '—'}
              </p>
            </div>
          </div>

          <div className="h-6 w-px bg-slate-200 hidden sm:block" />

          <div className="flex items-center gap-2">
            <div className="flex h-8 w-8 items-center justify-center rounded-md bg-emerald-50 text-emerald-600">
              <Wallet className="h-4 w-4" />
            </div>
            <div>
              <p className="text-[11px] font-medium uppercase tracking-wide text-slate-500">
                Total Spent
              </p>
              <p className="text-sm font-semibold text-slate-900 tabular-nums">
                {summary ? formatCurrency(summary.totalSpent) : '—'}
              </p>
            </div>
          </div>
        </div>

        <Button
          variant="outline"
          size="sm"
          onClick={handleRefresh}
          disabled={loading || refreshing}
          className="h-8 gap-1.5 text-xs"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`} />
          Refresh
        </Button>
      </div>

      {/* Search & Filter Controls */}
      <div className="flex flex-col sm:flex-row gap-2">
        <div className="relative flex-1">
          <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
          <Input
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
            placeholder="Search by Order ID, Provider ID, or link..."
            className="pl-8 h-9 text-sm"
          />
        </div>
        <Select value={statusFilter} onValueChange={handleStatusChange}>
          <SelectTrigger className="w-full sm:w-44 h-9 text-sm">
            <SelectValue placeholder="All Statuses" />
          </SelectTrigger>
          <SelectContent>
            {STATUS_OPTIONS.map((opt) => (
              <SelectItem key={opt.value} value={opt.value}>
                {opt.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      {/* Error State */}
      {error && (
        <div className="rounded-lg border border-red-200 bg-red-50 p-3 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2 text-sm text-red-700">
            <AlertCircle className="h-4 w-4 shrink-0" />
            <span>{error}</span>
          </div>
          <Button variant="outline" size="sm" onClick={handleRefresh} className="h-7 text-xs">
            Retry
          </Button>
        </div>
      )}

      {/* Loading Skeleton */}
      {loading ? (
        <div className="space-y-2.5">
          {[1, 2, 3, 4].map((n) => (
            <div
              key={n}
              className="rounded-lg border border-slate-200 p-3.5 animate-pulse space-y-2"
            >
              <div className="flex justify-between gap-2">
                <div className="h-4 w-2/3 rounded bg-slate-200" />
                <div className="h-5 w-20 rounded-full bg-slate-200" />
              </div>
              <div className="flex gap-3">
                <div className="h-3.5 w-20 rounded bg-slate-100" />
                <div className="h-3.5 w-16 rounded bg-slate-100" />
                <div className="h-3.5 w-24 rounded bg-slate-100" />
              </div>
            </div>
          ))}
        </div>
      ) : orders.length === 0 ? (
        <div className="rounded-lg border border-dashed border-slate-200 py-10 px-4 text-center">
          <Package className="h-8 w-8 text-slate-300 mx-auto mb-2" />
          <p className="text-sm font-medium text-slate-700">No orders found</p>
          <p className="text-xs text-slate-500 mt-0.5">
            {debouncedSearch || statusFilter !== 'all'
              ? 'Try clearing your search or status filter.'
              : 'This user has not placed any orders yet.'}
          </p>
        </div>
      ) : (
        <div className="space-y-2.5">
          {orders.map((order) => {
            const isExpanded = Boolean(expandedIds[order.id]);
            const providerIds = getProviderIds(order);
            const serviceTitle =
              order.services?.name ||
              order.promotion_packages?.name ||
              order.service_name ||
              'Unknown Service';
            const platform = order.services?.platform || order.promotion_packages?.platform;
            const createdDate = order.created_at ? new Date(order.created_at) : null;
            const isValidDate = createdDate && !Number.isNaN(createdDate.getTime());

            return (
              <div
                key={order.id}
                className="rounded-lg border border-slate-200 bg-white hover:border-slate-300 transition-colors"
              >
                {/* Compact Header */}
                <div
                  role="button"
                  tabIndex={0}
                  onClick={() => toggleExpand(order.id)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      toggleExpand(order.id);
                    }
                  }}
                  className="p-3 cursor-pointer select-none"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        {platform && (
                          <span className="text-[10px] font-semibold uppercase tracking-wide px-1.5 py-0.5 rounded bg-slate-100 text-slate-600 shrink-0">
                            {platform}
                          </span>
                        )}
                        <span className="text-sm font-medium text-slate-900 truncate">
                          {serviceTitle}
                        </span>
                      </div>

                      <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-500">
                        <span className="tabular-nums font-medium text-slate-700">
                          Qty: {order.quantity?.toLocaleString() ?? '—'}
                        </span>
                        <span className="tabular-nums font-semibold text-slate-900">
                          {formatCurrency(order.total_cost)}
                        </span>
                        {isValidDate && (
                          <span title={format(createdDate, 'PPpp')}>
                            {formatDistanceToNow(createdDate, { addSuffix: true })}
                          </span>
                        )}
                      </div>
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      <Badge
                        variant="outline"
                        className={`text-[11px] font-medium px-2 py-0.5 ${getStatusBadgeClass(order.status)}`}
                      >
                        {formatStatusLabel(order.status)}
                      </Badge>
                      {isExpanded ? (
                        <ChevronUp className="h-4 w-4 text-slate-400" />
                      ) : (
                        <ChevronDown className="h-4 w-4 text-slate-400" />
                      )}
                    </div>
                  </div>

                  {/* Quick One-Click Copy Row */}
                  <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={(e) => handleCopy(e, order.id, 'Order ID', `id-${order.id}`)}
                      className="h-6 px-2 text-[11px] font-mono text-slate-600 gap-1"
                    >
                      {copiedKey === `id-${order.id}` ? (
                        <Check className="h-3 w-3 text-emerald-600" />
                      ) : (
                        <Copy className="h-3 w-3" />
                      )}
                      ID: {order.id.slice(0, 8)}
                    </Button>

                    {providerIds.map((p, idx) => (
                      <Button
                        key={`${p.provider}-${p.providerId}-${idx}`}
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={(e) =>
                          handleCopy(
                            e,
                            p.providerId,
                            `${p.provider} Order ID`,
                            `prov-${order.id}-${idx}`
                          )
                        }
                        className="h-6 px-2 text-[11px] font-mono text-indigo-700 border-indigo-200 bg-indigo-50/50 hover:bg-indigo-50 gap-1"
                      >
                        {copiedKey === `prov-${order.id}-${idx}` ? (
                          <Check className="h-3 w-3 text-emerald-600" />
                        ) : (
                          <Copy className="h-3 w-3" />
                        )}
                        {p.provider}: {p.providerId}
                      </Button>
                    ))}

                    {order.link && (
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={(e) => handleCopy(e, order.link!, 'Link', `link-${order.id}`)}
                        className="h-6 px-2 text-[11px] text-slate-600 gap-1 max-w-[200px]"
                      >
                        {copiedKey === `link-${order.id}` ? (
                          <Check className="h-3 w-3 text-emerald-600 shrink-0" />
                        ) : (
                          <Copy className="h-3 w-3 shrink-0" />
                        )}
                        <span className="truncate">Copy Link</span>
                      </Button>
                    )}
                  </div>
                </div>

                {/* Expanded Details */}
                {isExpanded && (
                  <div className="border-t border-slate-100 bg-slate-50/60 px-3 py-2.5 text-xs space-y-2 rounded-b-lg">
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      <div>
                        <span className="text-slate-500 block">Full Order ID</span>
                        <span className="font-mono text-slate-800 break-all">{order.id}</span>
                      </div>
                      <div>
                        <span className="text-slate-500 block">Provider Order ID{providerIds.length > 1 ? 's' : ''}</span>
                        <span className="font-mono text-slate-800">
                          {providerIds.length > 0
                            ? providerIds.map((p) => `${p.provider} (#${p.providerId})`).join(', ')
                            : 'Not assigned'}
                        </span>
                      </div>
                      <div>
                        <span className="text-slate-500 block">Created At</span>
                        <span className="text-slate-800">
                          {isValidDate ? format(createdDate, 'PPpp') : '—'}
                        </span>
                      </div>
                      {order.completed_at && (
                        <div>
                          <span className="text-slate-500 block">Completed At</span>
                          <span className="text-slate-800">
                            {format(new Date(order.completed_at), 'PPpp')}
                          </span>
                        </div>
                      )}
                      <div>
                        <span className="text-slate-500 block">Start Count / Remains</span>
                        <span className="text-slate-800 tabular-nums">
                          {order.start_count ?? '—'} / {order.remains ?? '—'}
                        </span>
                      </div>
                      {order.refund_status && (
                        <div>
                          <span className="text-slate-500 block">Refund Status</span>
                          <span className="text-slate-800 capitalize">{order.refund_status}</span>
                        </div>
                      )}
                    </div>

                    {order.link && (
                      <div>
                        <span className="text-slate-500 block mb-0.5">Target Link</span>
                        <a
                          href={order.link}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 text-indigo-600 hover:text-indigo-700 hover:underline break-all"
                        >
                          {order.link}
                          <ExternalLink className="h-3 w-3 shrink-0" />
                        </a>
                      </div>
                    )}

                    {order.last_provider_error && (
                      <div className="rounded bg-red-50 border border-red-200 p-2 text-red-700">
                        <span className="font-semibold block mb-0.5">Last Provider Error</span>
                        <span className="break-words">{order.last_provider_error}</span>
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* Pagination */}
      {total > PAGE_SIZE && (
        <div className="flex items-center justify-between pt-2 border-t border-slate-100 text-xs text-slate-600">
          <span className="tabular-nums">
            Showing {startIndex}–{endIndex} of {total.toLocaleString()}
          </span>
          <div className="flex items-center gap-1.5">
            <Button
              variant="outline"
              size="sm"
              disabled={page === 0 || loading}
              onClick={() => setPage((p) => Math.max(0, p - 1))}
              className="h-7 px-2 text-xs gap-1"
            >
              <ChevronLeft className="h-3.5 w-3.5" />
              Prev
            </Button>
            <span className="px-2 tabular-nums">
              {page + 1} / {totalPages}
            </span>
            <Button
              variant="outline"
              size="sm"
              disabled={page + 1 >= totalPages || loading}
              onClick={() => setPage((p) => p + 1)}
              className="h-7 px-2 text-xs gap-1"
            >
              Next
              <ChevronRight className="h-3.5 w-3.5" />
            </Button>
          </div>
        </div>
      )}
    </div>
  );
};
