import React, { memo, useMemo, useRef, useEffect, useCallback, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useAdminStats } from '@/hooks/useAdminStats';
import AnimatedNumber from '@/components/admin/AnimatedNumber';
import { AdminStatusPill } from '@/components/admin/AdminPageShell';
import {
  ArrowUpRight,
  ArrowDownRight,
  ChevronRight,
  Heart,
  Users,
  Eye,
  MessageCircle,
  Share2,
  UserCheck,
  AlertTriangle,
  CheckCircle2,
  Loader2,
  Tag,
  ShieldAlert,
  TrendingUp,
  Layers,
} from 'lucide-react';
import { supabase } from '@/lib/supabase';
import ProviderBalancesRow from '@/components/admin/ProviderBalancesRow';
import AdminDateSelector from '@/components/admin/AdminDateSelector';

function formatCompactNumber(val) {
  const n = Number(val) || 0;
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 10_000) return `${(n / 1_000).toFixed(1)}k`;
  return Math.floor(n).toLocaleString();
}

function getInitials(name, email) {
  const src = (name || email || 'U').trim();
  const parts = src.split(/\s+/).filter(Boolean);
  if (parts.length >= 2) return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
  return src.slice(0, 2).toUpperCase();
}

function formatShortTime(dateStr) {
  if (!dateStr) return '--:--';
  try {
    const d = new Date(dateStr);
    return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  } catch {
    return '--:--';
  }
}

function formatRelativeOrDate(dateStr) {
  if (!dateStr) return '';
  try {
    const d = new Date(dateStr);
    const diffMs = Date.now() - d.getTime();
    const diffMins = Math.floor(diffMs / 60000);
    if (diffMins >= 0 && diffMins < 60) return `${Math.max(1, diffMins)}m ago`;
    const diffHours = Math.floor(diffMins / 60);
    if (diffHours >= 0 && diffHours < 24) return `${diffHours}h ago`;
    return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
  } catch {
    return '';
  }
}

const AdminStats = memo(({
  selectedDate,
  todayDate,
  onDateChange,
  onRefresh,
  isRefreshing,
  dateRangeStart,
  dateRangeEnd,
  referralStats = { total_referrals: 0, pending_bonuses: 0 },
  onSectionChange,
  paymentMethodSettings = {},
  unreadTicketsCount,
  hideDesktopDateSelector = false,
}) => {
  const [pipelineView, setPipelineView] = useState('orders'); // 'orders' | 'services'
  const isToday = !selectedDate || selectedDate === todayDate;

  const yesterdayDate = useMemo(() => {
    const d = new Date();
    d.setDate(d.getDate() - 1);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }, []);

  const isYesterday = selectedDate === yesterdayDate;

  const shortDateLabel = useMemo(() => {
    if (isToday) return 'Today';
    if (isYesterday) return 'Yesterday';
    if (!selectedDate) return '';
    try {
      const parts = selectedDate.split('-');
      const d = new Date(parseInt(parts[0], 10), parseInt(parts[1], 10) - 1, parseInt(parts[2], 10));
      return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
    } catch {
      return selectedDate;
    }
  }, [isToday, isYesterday, selectedDate]);

  const { data: stats = {}, recentOrders, recentDeposits, topCustomers } = useAdminStats({
    dateRangeStart,
    dateRangeEnd,
    enabled: true,
  });

  const previousStatsRef = useRef(stats);
  useEffect(() => {
    previousStatsRef.current = stats;
  }, [stats]);
  const previousStats = previousStatsRef.current;

  // Profit Risks Catcher query (shared cache key with AdminDashboard)
  const { data: profitRisksCount = null, isLoading: loadingRisks } = useQuery({
    queryKey: ['admin', 'profit-risks'],
    queryFn: async () => {
      try {
        const { data: { session } } = await supabase.auth.getSession();
        if (!session) return 0;

        const [settingsRes, catalogRes] = await Promise.all([
          supabase
            .from('app_settings')
            .select('key, value')
            .in('key', ['rate_catcher_exchange_rate', 'rate_catcher_markup_percent']),
          fetch('/api/admin/rate-catcher', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'Authorization': `Bearer ${session.access_token}`,
            },
            body: JSON.stringify({ action: 'catalog' }),
          }),
        ]);

        let exchangeRate = 15.0;
        let markupPercent = 50.0;

        if (settingsRes.data && settingsRes.data.length > 0) {
          settingsRes.data.forEach((item) => {
            if (item.key === 'rate_catcher_exchange_rate') {
              exchangeRate = parseFloat(item.value) || 15.0;
            } else if (item.key === 'rate_catcher_markup_percent') {
              markupPercent = parseFloat(item.value) || 50.0;
            }
          });
        }

        if (!catalogRes.ok) throw new Error('API failed');
        const resData = await catalogRes.json();

        const items = resData.discrepancies || [];
        let count = 0;
        items.forEach((item) => {
          const expectedRate = item.live_rate * exchangeRate * (1 + markupPercent / 100);
          if (expectedRate > item.local_rate) {
            count++;
          }
        });
        return count;
      } catch (err) {
        console.error('Failed to fetch profit risks:', err);
        return 0;
      }
    },
    staleTime: 60 * 1000,
    gcTime: 10 * 60 * 1000,
    refetchOnWindowFocus: true,
  });

  const activePaymentMethods = useMemo(() => (
    Object.values(paymentMethodSettings).filter((enabled) => enabled === true).length
  ), [paymentMethodSettings]);

  const handleSectionClick = useCallback((section) => {
    if (onSectionChange) {
      onSectionChange(section);
    }
  }, [onSectionChange]);

  // Derived pipeline numbers for Tier 2
  const totalPeriodOrders = Number(stats.orders_today ?? stats.total_orders ?? 0);
  const pendingOrders = Number(stats.pending_orders ?? 0);
  const completedOrders = Number(stats.completed_orders ?? 0);
  const processingOrders = Number(stats.processing_orders ?? 0);
  const cancelledOrders = Number(stats.cancelled_orders ?? 0);
  const refundedOrders = Number(stats.refunded_orders ?? 0);
  const failedRefunds = Number(stats.failed_refunds ?? 0);
  const orderDenominator = Math.max(
    1,
    totalPeriodOrders,
    pendingOrders + completedOrders + processingOrders + cancelledOrders + refundedOrders
  );

  const calcPct = (val) => Math.min(100, Math.round((val / orderDenominator) * 100));
  const calcBarHeight = (val, maxVal) => {
    if (!val || !maxVal) return 14;
    return Math.max(18, Math.round((val / maxVal) * 92));
  };

  const orderStages = useMemo(() => [
    {
      id: 'total',
      label: 'All orders',
      value: totalPeriodOrders,
      prevValue: previousStats?.orders_today,
      unit: 'orders',
      pctLabel: '100%',
      heightPx: calcBarHeight(totalPeriodOrders, orderDenominator),
      variant: 'lead',
    },
    {
      id: 'pending',
      label: 'Pending',
      dotColor: 'bg-sky-500',
      value: pendingOrders,
      prevValue: previousStats?.pending_orders,
      unit: 'queued',
      pctLabel: `${calcPct(pendingOrders)}%`,
      heightPx: calcBarHeight(pendingOrders, orderDenominator),
      variant: 'neutral',
    },
    {
      id: 'processing',
      label: 'Processing',
      dotColor: 'bg-indigo-500',
      value: processingOrders,
      prevValue: previousStats?.processing_orders,
      unit: 'in progress',
      pctLabel: `${calcPct(processingOrders)}%`,
      heightPx: calcBarHeight(processingOrders, orderDenominator),
      variant: 'neutral',
    },
    {
      id: 'cancelled',
      label: 'Cancelled',
      dotColor: 'bg-amber-500',
      value: cancelledOrders,
      prevValue: previousStats?.cancelled_orders,
      unit: 'orders',
      pctLabel: `${calcPct(cancelledOrders)}%`,
      heightPx: calcBarHeight(cancelledOrders, orderDenominator),
      variant: 'neutral',
    },
    {
      id: 'refunded',
      label: 'Refunded',
      dotColor: 'bg-rose-500',
      value: refundedOrders,
      prevValue: previousStats?.refunded_orders,
      unit: failedRefunds > 0 ? `${failedRefunds} failed` : 'refunded',
      pctLabel: `${calcPct(refundedOrders)}%`,
      heightPx: calcBarHeight(refundedOrders, orderDenominator),
      variant: 'neutral',
    },
    {
      id: 'completed',
      label: 'Completed',
      value: completedOrders,
      prevValue: previousStats?.completed_orders,
      unit: 'delivered',
      pctLabel: `${calcPct(completedOrders)}% done`,
      heightPx: calcBarHeight(completedOrders, orderDenominator),
      variant: 'final',
    },
  ], [
    totalPeriodOrders,
    pendingOrders,
    processingOrders,
    cancelledOrders,
    refundedOrders,
    failedRefunds,
    completedOrders,
    orderDenominator,
    previousStats,
  ]);

  const serviceBreakdown = useMemo(() => {
    const items = [
      {
        id: 'likes',
        label: 'Likes',
        icon: Heart,
        dotColor: 'bg-rose-500',
        today: Number(stats.likes_today || 0),
        prev: previousStats?.likes_today,
        total: Number(stats.total_likes_sent || 0),
      },
      {
        id: 'followers',
        label: 'Followers',
        icon: Users,
        dotColor: 'bg-indigo-500',
        today: Number(stats.followers_today || 0),
        prev: previousStats?.followers_today,
        total: Number(stats.total_followers_sent || 0),
      },
      {
        id: 'views',
        label: 'Views',
        icon: Eye,
        dotColor: 'bg-sky-500',
        today: Number(stats.views_today || 0),
        prev: previousStats?.views_today,
        total: Number(stats.total_views_sent || 0),
      },
      {
        id: 'comments',
        label: 'Comments',
        icon: MessageCircle,
        dotColor: 'bg-emerald-500',
        today: Number(stats.comments_today || 0),
        prev: previousStats?.comments_today,
        total: Number(stats.total_comments_sent || 0),
      },
      {
        id: 'shares',
        label: 'Shares',
        icon: Share2,
        dotColor: 'bg-amber-500',
        today: Number(stats.shares_today || 0),
        prev: previousStats?.shares_today,
        total: Number(stats.total_shares_sent || 0),
      },
      {
        id: 'subscribers',
        label: 'Subscribers',
        icon: UserCheck,
        dotColor: 'bg-violet-500',
        today: Number(stats.subscribers_today || 0),
        prev: previousStats?.subscribers_today,
        total: Number(stats.total_subscribers_sent || 0),
      },
    ];
    const maxToday = Math.max(1, ...items.map((i) => i.today));
    const topId = items.reduce((best, cur) => (cur.today > best.today ? cur : best), items[0])?.id;
    return items.map((item) => ({
      ...item,
      heightPx: calcBarHeight(item.today, maxToday),
      isLeader: item.today > 0 && item.id === topId,
    }));
  }, [stats, previousStats]);

  const pendingDeposits = Number(stats.pending_deposits || 0);
  const openTickets = typeof unreadTicketsCount === 'number' ? unreadTicketsCount : Number(stats.open_tickets || 0);
  const rejectedDeposits = Number(stats.rejected_deposits || 0);
  const riskCount = typeof profitRisksCount === 'number' ? profitRisksCount : 0;

  const depositsTodayAmount = Number(stats.deposits_amount_today || 0);
  const depositsPrevDayAmount = Number(stats.deposits_amount_previous_day || 0);
  const depositsDeltaPct = useMemo(() => {
    if (depositsPrevDayAmount > 0) {
      return Math.round(((depositsTodayAmount - depositsPrevDayAmount) / depositsPrevDayAmount) * 100);
    }
    if (depositsTodayAmount > 0) return 100;
    return 0;
  }, [depositsTodayAmount, depositsPrevDayAmount]);

  const attentionCount = (pendingDeposits > 0 ? 1 : 0) + (openTickets > 0 ? 1 : 0) + (riskCount > 0 ? 1 : 0);

  return (
    <div className="space-y-4 sm:space-y-5">
      {/* Mobile / Standalone Date Selector */}
      {selectedDate && onDateChange && (
        <div className={hideDesktopDateSelector ? 'lg:hidden' : ''}>
          <AdminDateSelector
            selectedDate={selectedDate}
            todayDate={todayDate}
            onDateChange={onDateChange}
            onRefresh={onRefresh}
            isRefreshing={isRefreshing}
          />
        </div>
      )}

      {/* =====================================================================
          TIER 1: 7-Card Headline KPI Strip + BoostUpGH Indigo Spotlight Card
          ===================================================================== */}
      <section aria-label="Headline performance metrics" className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-7 gap-3">
        {/* 1. Active Users */}
        <button
          type="button"
          onClick={() => handleSectionClick('active-users-export')}
          className="admin-kpi-card text-left p-3.5 min-h-[100px] flex flex-col justify-between overflow-hidden group cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500/40"
        >
          <span className="text-xs font-medium text-slate-500 truncate">
            Active users {!isToday && `(${shortDateLabel})`}
          </span>
          <div className="flex flex-wrap items-baseline justify-between gap-x-1.5 gap-y-0.5 pt-3">
            <span className="admin-tabular text-[22px] 2xl:text-[26px] leading-none font-semibold tracking-tight text-slate-900">
              <AnimatedNumber value={stats.active_users_today || 0} previousValue={previousStats?.active_users_today} />
            </span>
            <span className="text-[11px] font-medium text-emerald-600 inline-flex items-center gap-0.5 shrink-0">
              <ArrowUpRight className="w-3 h-3" />
              Active
            </span>
          </div>
        </button>

        {/* 2. New Users */}
        <button
          type="button"
          onClick={() => handleSectionClick('users')}
          className="admin-kpi-card text-left p-3.5 min-h-[100px] flex flex-col justify-between overflow-hidden group cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500/40"
        >
          <span className="text-xs font-medium text-slate-500 truncate">
            New users {!isToday && `(${shortDateLabel})`}
          </span>
          <div className="flex flex-wrap items-baseline justify-between gap-x-1.5 gap-y-0.5 pt-3">
            <span className="admin-tabular text-[22px] 2xl:text-[26px] leading-none font-semibold tracking-tight text-slate-900">
              <AnimatedNumber value={stats.users_today || 0} previousValue={previousStats?.users_today} />
            </span>
            <span className="admin-tabular text-[11px] text-slate-500 shrink-0">
              {formatCompactNumber(stats.all_time_users || stats.total_users || 0)}
            </span>
          </div>
        </button>

        {/* 3. Orders */}
        <button
          type="button"
          onClick={() => handleSectionClick('orders')}
          className="admin-kpi-card text-left p-3.5 min-h-[100px] flex flex-col justify-between overflow-hidden group cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500/40"
        >
          <span className="text-xs font-medium text-slate-500 truncate">
            Orders {!isToday && `(${shortDateLabel})`}
          </span>
          <div className="flex flex-wrap items-baseline justify-between gap-x-1.5 gap-y-0.5 pt-3">
            <span className="admin-tabular text-[22px] 2xl:text-[26px] leading-none font-semibold tracking-tight text-slate-900">
              <AnimatedNumber value={stats.orders_today || 0} previousValue={previousStats?.orders_today} />
            </span>
            <span className="admin-tabular text-[11px] text-slate-500 shrink-0">
              {formatCompactNumber(stats.all_time_orders || stats.total_orders || 0)}
            </span>
          </div>
        </button>

        {/* 4. Completed Orders */}
        <button
          type="button"
          onClick={() => handleSectionClick('orders')}
          className="admin-kpi-card text-left p-3.5 min-h-[100px] flex flex-col justify-between overflow-hidden group cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500/40"
        >
          <span className="text-xs font-medium text-slate-500 truncate">Completed</span>
          <div className="flex flex-wrap items-baseline justify-between gap-x-1.5 gap-y-0.5 pt-3">
            <span className="admin-tabular text-[22px] 2xl:text-[26px] leading-none font-semibold tracking-tight text-slate-900">
              <AnimatedNumber value={completedOrders} previousValue={previousStats?.completed_orders} />
            </span>
            <span className="admin-tabular text-[11px] text-slate-500 shrink-0">
              {processingOrders} active
            </span>
          </div>
        </button>

        {/* 5. Pending Deposits */}
        <button
          type="button"
          onClick={() => handleSectionClick('deposits')}
          className="admin-kpi-card text-left p-3.5 min-h-[100px] flex flex-col justify-between overflow-hidden group cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500/40"
        >
          <span className="text-xs font-medium text-slate-500 truncate">Pending deposits</span>
          <div className="flex flex-wrap items-baseline justify-between gap-x-1.5 gap-y-0.5 pt-3">
            <span className="admin-tabular text-[22px] 2xl:text-[26px] leading-none font-semibold tracking-tight text-slate-900">
              {pendingDeposits}
            </span>
            <span className="admin-tabular text-[11px] text-slate-500 shrink-0">
              {stats.confirmed_deposits || 0} ok
            </span>
          </div>
        </button>

        {/* 6. Open Support / Profit Risks */}
        <button
          type="button"
          onClick={() => handleSectionClick(riskCount > 0 ? 'rate-catcher' : 'support')}
          className="admin-kpi-card text-left p-3.5 min-h-[100px] flex flex-col justify-between overflow-hidden group cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500/40"
        >
          <span className="text-xs font-medium text-slate-500 truncate">Unread tickets</span>
          <div className="flex flex-wrap items-baseline justify-between gap-x-1.5 gap-y-0.5 pt-3">
            <span className="admin-tabular text-[22px] 2xl:text-[26px] leading-none font-semibold tracking-tight text-slate-900">
              {openTickets}
            </span>
            <span
              className={`admin-tabular text-[11px] font-medium shrink-0 ${
                riskCount > 0 ? 'text-rose-600' : 'text-slate-500'
              }`}
            >
              {loadingRisks ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin inline text-slate-400" />
              ) : riskCount > 0 ? (
                `${riskCount} risks`
              ) : (
                '0 risks'
              )}
            </span>
          </div>
        </button>

        {/* 7. Spotlight KPI Card — BoostUpGH Indigo (mirrors reference's signature far-right highlight) */}
        <button
          type="button"
          onClick={() => handleSectionClick('deposits')}
          title={`vs ₵${Math.floor(depositsPrevDayAmount).toLocaleString()} previous day`}
          className="col-span-2 sm:col-span-1 rounded-[20px] bg-indigo-600 hover:bg-indigo-700 text-white p-3.5 min-h-[100px] flex flex-col justify-between text-left overflow-hidden transition-all duration-150 shadow-[0_10px_24px_-12px_rgba(79,70,229,0.65)] cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-400 focus-visible:ring-offset-2"
        >
          <div className="flex items-center justify-between gap-1.5">
            <span className="text-xs font-medium text-indigo-100 truncate">
              Deposits{!isToday ? ` (${shortDateLabel})` : ''}
            </span>
            <span
              className={`admin-tabular text-[11px] font-medium inline-flex items-center gap-0.5 shrink-0 ${
                depositsDeltaPct < 0 ? 'text-rose-200' : 'text-indigo-100'
              }`}
            >
              {depositsDeltaPct < 0 ? (
                <ArrowDownRight className="w-3 h-3" />
              ) : (
                <ArrowUpRight className="w-3 h-3" />
              )}
              {depositsDeltaPct > 0 ? `+${depositsDeltaPct}%` : `${depositsDeltaPct}%`}
            </span>
          </div>
          <div className="pt-2.5">
            <span className="admin-tabular text-[21px] 2xl:text-[24px] leading-none font-semibold tracking-tight text-white block truncate">
              ₵
              <AnimatedNumber
                value={stats.deposits_amount_today || 0}
                previousValue={previousStats?.deposits_amount_today}
                formatter={(v) => Math.floor(v).toLocaleString()}
              />
            </span>
          </div>
        </button>
      </section>

      {/* =====================================================================
          TIER 1B: Platform Totals (All-time snapshot directly under headline KPIs)
          ===================================================================== */}
      <section aria-label="Platform totals" className="admin-bento-card p-4 sm:p-5">
        <div className="flex items-center justify-between gap-2 mb-3.5">
          <div className="flex items-center gap-2 min-w-0">
            <span className="w-7 h-7 rounded-full bg-[#F4F6FB] border border-slate-200/80 text-slate-700 flex items-center justify-center shrink-0">
              <Layers className="w-3.5 h-3.5" />
            </span>
            <h2 className="text-sm sm:text-base font-semibold tracking-tight text-slate-900">
              Platform totals
            </h2>
          </div>
          <span className="px-2.5 py-0.5 rounded-full bg-[#F4F6FB] border border-slate-200/70 text-[11px] font-medium text-slate-500">
            All-time
          </span>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-2.5">
          <button
            type="button"
            onClick={() => handleSectionClick('users')}
            className="admin-inset-card hover:border-indigo-200/80 p-3 text-left transition-colors"
          >
            <p className="text-[11px] font-medium text-slate-500 truncate">Total user balances</p>
            <p className="admin-tabular text-base font-semibold text-slate-900 mt-1 truncate">
              ₵{Math.floor(stats.total_user_balances || 0).toLocaleString()}
            </p>
          </button>
          <button
            type="button"
            onClick={() => handleSectionClick('deposits')}
            className="admin-inset-card hover:border-indigo-200/80 p-3 text-left transition-colors"
          >
            <p className="text-[11px] font-medium text-slate-500 truncate">All-time deposits</p>
            <p className="admin-tabular text-base font-semibold text-slate-900 mt-1 truncate">
              ₵{Math.floor(stats.all_time_deposits_amount || stats.total_deposits_amount || 0).toLocaleString()}
            </p>
          </button>
          <button
            type="button"
            onClick={() => handleSectionClick('orders')}
            className="admin-inset-card hover:border-indigo-200/80 p-3 text-left transition-colors"
          >
            <p className="text-[11px] font-medium text-slate-500 truncate">Avg order value</p>
            <p className="admin-tabular text-base font-semibold text-slate-900 mt-1 truncate">
              ₵{Number(stats.all_time_average_order_value ?? stats.average_order_value ?? 0).toFixed(0)}
            </p>
          </button>
          <button
            type="button"
            onClick={() => handleSectionClick('services')}
            className="admin-inset-card hover:border-indigo-200/80 p-3 text-left transition-colors"
          >
            <p className="text-[11px] font-medium text-slate-500 truncate">Active services</p>
            <p className="admin-tabular text-base font-semibold text-slate-900 mt-1 truncate">
              {(stats.total_services || 0).toLocaleString()}
            </p>
          </button>
          <button
            type="button"
            onClick={() => handleSectionClick('transactions')}
            className="admin-inset-card hover:border-indigo-200/80 p-3 text-left transition-colors"
          >
            <p className="text-[11px] font-medium text-slate-500 truncate">Transactions</p>
            <p className="admin-tabular text-base font-semibold text-slate-900 mt-1 truncate">
              {(stats.all_time_transactions ?? stats.total_transactions ?? 0).toLocaleString()}
            </p>
          </button>
          <button
            type="button"
            onClick={() => handleSectionClick('payment-methods')}
            className="admin-inset-card hover:border-indigo-200/80 p-3 text-left transition-colors"
          >
            <p className="text-[11px] font-medium text-slate-500 truncate">Payment gateways</p>
            <p className="admin-tabular text-base font-semibold text-slate-900 mt-1 truncate">
              {activePaymentMethods} active
            </p>
          </button>
          <button
            type="button"
            onClick={() => handleSectionClick('referrals')}
            className="admin-inset-card hover:border-indigo-200/80 p-3 text-left transition-colors col-span-2 sm:col-span-2 lg:col-span-1"
          >
            <p className="text-[11px] font-medium text-slate-500 truncate">Referrals</p>
            <p className="admin-tabular text-base font-semibold text-slate-900 mt-1 truncate">
              {referralStats.total_referrals || 0}
              {referralStats.pending_bonuses > 0 ? ` (${referralStats.pending_bonuses})` : ''}
            </p>
          </button>
        </div>
      </section>

      {/* =====================================================================
          TIER 2: Hero Visual Breakdown Panel (Hatched-Bar Stage Cards)
          ===================================================================== */}
      <section aria-label="Operations pipeline" className="admin-bento-card p-5 sm:p-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-5">
          <div>
            <h2 className="text-lg font-semibold tracking-tight text-slate-900">
              {pipelineView === 'orders' ? 'Order pipeline' : 'Service delivery volume'}
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              {pipelineView === 'orders'
                ? `Order placement to completed fulfillment · ${shortDateLabel}`
                : `Engagement units dispatched across social platforms · ${shortDateLabel}`}
            </p>
          </div>

          <div className="flex items-center gap-2 self-start sm:self-auto">
            <div className="inline-flex items-center bg-[#F3F5FA] p-1 rounded-full border border-slate-200/60">
              <button
                type="button"
                onClick={() => setPipelineView('orders')}
                className={`px-3.5 py-1.5 rounded-full text-xs font-medium transition-colors ${
                  pipelineView === 'orders'
                    ? 'bg-slate-900 text-white shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Order pipeline
              </button>
              <button
                type="button"
                onClick={() => setPipelineView('services')}
                className={`px-3.5 py-1.5 rounded-full text-xs font-medium transition-colors ${
                  pipelineView === 'services'
                    ? 'bg-slate-900 text-white shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Service volume
              </button>
            </div>

            <button
              type="button"
              onClick={() => handleSectionClick('orders')}
              title="Open Orders table"
              aria-label="Open Orders table"
              className="h-8 w-8 rounded-full bg-[#F3F5FA] hover:bg-[#E7ECF7] border border-slate-200/60 flex items-center justify-center text-slate-600 hover:text-slate-900 transition-colors"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>
        </div>

        {pipelineView === 'orders' ? (
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
            {orderStages.map((stage) => (
              <button
                key={stage.id}
                type="button"
                onClick={() => handleSectionClick('orders')}
                className={`admin-inset-card hover:border-indigo-200/80 hover:bg-[#EFF3FB] transition-colors p-4 text-left flex flex-col justify-between min-h-[192px] group cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500/40 ${
                  stage.variant === 'final' ? 'col-span-2 sm:col-span-1' : ''
                }`}
              >
                {/* Stage Header */}
                <div className="flex items-center justify-between gap-1.5 mb-3">
                  {stage.variant === 'lead' ? (
                    <span className="px-2.5 py-0.5 rounded-full bg-[#E3E8FF] text-indigo-950 text-xs font-medium whitespace-nowrap">
                      {stage.label}
                    </span>
                  ) : stage.variant === 'final' ? (
                    <span className="px-2.5 py-0.5 rounded-full bg-slate-900 text-white text-xs font-medium whitespace-nowrap">
                      {stage.label}
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-700 whitespace-nowrap">
                      <span className={`w-2 h-2 rounded-full ${stage.dotColor} shrink-0`} />
                      {stage.label}
                    </span>
                  )}

                  <span className="admin-tabular text-[11px] font-medium text-slate-500 inline-flex items-center gap-0.5 shrink-0 whitespace-nowrap">
                    {stage.pctLabel}
                    {stage.variant !== 'final' && (
                      <ChevronRight className="w-3 h-3 text-slate-400 group-hover:translate-x-0.5 transition-transform" />
                    )}
                  </span>
                </div>

                {/* Proportional Visual Bar Area (Bottom-aligned hatched or solid indigo) */}
                <div className="h-[96px] flex items-end my-2">
                  {stage.variant === 'final' ? (
                    <div
                      className="w-full rounded-xl bg-indigo-600/90 transition-all duration-300"
                      style={{ height: `${Math.max(14, Math.min(92, stage.heightPx))}px` }}
                    />
                  ) : (
                    <div
                      className={`w-full transition-all duration-300 ${
                        stage.variant === 'lead' ? 'admin-hatch-bar-indigo' : 'admin-hatch-bar'
                      }`}
                      style={{ height: `${stage.heightPx}px` }}
                    />
                  )}
                </div>

                {/* Bottom Tabular Metric */}
                <div className="flex items-baseline gap-1.5 pt-2">
                  <span className="admin-tabular text-[26px] leading-none font-semibold tracking-tight text-slate-900">
                    <AnimatedNumber value={stage.value} previousValue={stage.prevValue} />
                  </span>
                  <span className="text-xs text-slate-500 truncate">{stage.unit}</span>
                </div>
              </button>
            ))}
          </div>
        ) : (
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
            {serviceBreakdown.map((item) => {
              const Icon = item.icon;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => handleSectionClick('orders')}
                  className="admin-inset-card hover:border-indigo-200/80 hover:bg-[#EFF3FB] transition-colors p-4 text-left flex flex-col justify-between min-h-[196px] group cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500/40"
                >
                  <div className="flex items-center justify-between gap-2 mb-3">
                    {item.isLeader ? (
                      <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-slate-900 text-white text-xs font-medium">
                        <Icon className="w-3 h-3 text-indigo-300" />
                        {item.label}
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-700">
                        <span className={`w-2 h-2 rounded-full ${item.dotColor}`} />
                        {item.label}
                      </span>
                    )}
                    <ChevronRight className="w-3.5 h-3.5 text-slate-400 group-hover:translate-x-0.5 transition-transform shrink-0" />
                  </div>

                  <div className="h-[92px] flex items-end my-2">
                    <div
                      className={`w-full transition-all duration-300 ${
                        item.isLeader ? 'rounded-xl bg-indigo-600/90' : 'admin-hatch-bar'
                      }`}
                      style={{ height: `${item.heightPx}px` }}
                    />
                  </div>

                  <div className="pt-2">
                    <p className="admin-tabular text-xl leading-none font-semibold tracking-tight text-slate-900">
                      <AnimatedNumber value={item.today} previousValue={item.prev} />
                    </p>
                    <p className="admin-tabular text-[11px] text-slate-500 mt-1 truncate">
                      {item.total.toLocaleString()} all-time
                    </p>
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </section>

      {/* =====================================================================
          TIER 3: External SMM Provider Balances Strip
          ===================================================================== */}
      <ProviderBalancesRow onSectionChange={handleSectionClick} />

      {/* =====================================================================
          TIER 4: 3-Column Activity Row (Recent Orders · Recent Deposits · Top Customers)
          ===================================================================== */}
      <section aria-label="Recent activity and top customers" className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        {/* Column 1: Recent Orders + Inset Quick Actions Tray */}
        <div className="admin-bento-card p-5 flex flex-col justify-between gap-4">
          <div>
            <div className="flex items-center justify-between gap-2 mb-4">
              <h3 className="text-base font-semibold tracking-tight text-slate-900">
                {isToday ? 'Recent orders' : `Orders · ${shortDateLabel}`}
              </h3>
              <button
                type="button"
                onClick={() => handleSectionClick('orders')}
                className="inline-flex items-center gap-0.5 text-xs font-medium text-slate-600 hover:text-indigo-600 transition-colors"
              >
                All orders
                <ChevronRight className="w-3.5 h-3.5" />
              </button>
            </div>

            {recentOrders.length === 0 ? (
              <div className="admin-inset-card py-10 px-4 text-center">
                <p className="text-sm font-medium text-slate-600">
                  {isToday ? 'No orders yet today' : `No orders placed on ${shortDateLabel}`}
                </p>
                <p className="text-xs text-slate-400 mt-1">
                  New customer orders will appear here automatically.
                </p>
              </div>
            ) : (
              <div className="divide-y divide-slate-100">
                {recentOrders.map((order) => (
                  <div
                    key={order.id}
                    onClick={() => handleSectionClick('orders')}
                    className="py-3 first:pt-0 last:pb-0 flex items-start justify-between gap-3 cursor-pointer group"
                  >
                    <div className="flex items-start gap-3 min-w-0 flex-1">
                      <span className="admin-tabular text-xs font-medium text-slate-500 pt-0.5 w-11 shrink-0">
                        {formatShortTime(order.created_at)}
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5">
                          <p className="text-[13px] font-semibold text-slate-900 group-hover:text-indigo-600 transition-colors truncate">
                            {order.promotion_package_id
                              ? order.promotion_packages?.name || 'Package'
                              : order.services?.name || 'Unknown Service'}
                          </p>
                          {order.promotion_package_id && (
                            <Tag className="w-3 h-3 text-indigo-500 shrink-0" />
                          )}
                        </div>
                        <p className="text-xs text-slate-500 truncate mt-0.5 admin-tabular">
                          {order.profiles?.name || order.profiles?.email || 'Unknown User'} · Qty {order.quantity} · ₵{Number(order.total_cost || 0).toFixed(2)}
                        </p>
                      </div>
                    </div>
                    <AdminStatusPill status={order.status} className="shrink-0 mt-0.5" />
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Inset Quick Actions Tray */}
          <div className="admin-inset-card p-3.5">
            <p className="text-[11px] font-medium text-slate-500 mb-2.5">Quick actions</p>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => handleSectionClick('deposits')}
                className="px-3 py-1.5 rounded-full border border-dashed border-slate-300 bg-white/80 hover:bg-white hover:border-indigo-400 text-xs font-medium text-slate-700 hover:text-indigo-700 transition-colors admin-tabular"
              >
                + Review Deposits{pendingDeposits > 0 ? ` (${pendingDeposits})` : ''}
              </button>
              <button
                type="button"
                onClick={() => handleSectionClick('support')}
                className="px-3 py-1.5 rounded-full border border-dashed border-slate-300 bg-white/80 hover:bg-white hover:border-indigo-400 text-xs font-medium text-slate-700 hover:text-indigo-700 transition-colors admin-tabular"
              >
                + Support{openTickets > 0 ? ` (${openTickets})` : ''}
              </button>
              <button
                type="button"
                onClick={() => handleSectionClick('users')}
                className="px-3 py-1.5 rounded-full border border-dashed border-slate-300 bg-white/80 hover:bg-white hover:border-indigo-400 text-xs font-medium text-slate-700 hover:text-indigo-700 transition-colors"
              >
                + Users
              </button>
              <button
                type="button"
                onClick={() => handleSectionClick('services')}
                className="px-3 py-1.5 rounded-full border border-dashed border-slate-300 bg-white/80 hover:bg-white hover:border-indigo-400 text-xs font-medium text-slate-700 hover:text-indigo-700 transition-colors"
              >
                + Services
              </button>
            </div>
          </div>
        </div>

        {/* Column 2: Recent Deposits Queue */}
        <div className="admin-bento-card p-5 flex flex-col">
          <div className="flex items-start justify-between gap-2 mb-4">
            <div>
              <h3 className="text-base font-semibold tracking-tight text-slate-900">
                {isToday ? 'Recent deposits' : `Deposits · ${shortDateLabel}`}
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                Latest customer top-ups & verification status
              </p>
            </div>
            {pendingDeposits > 0 ? (
              <button
                type="button"
                onClick={() => handleSectionClick('deposits')}
                className="admin-tabular px-2.5 py-1 rounded-full bg-[#E3E8FF] text-indigo-950 text-xs font-semibold shrink-0 hover:bg-indigo-200/80 transition-colors"
              >
                {pendingDeposits} pending
              </button>
            ) : (
              <button
                type="button"
                onClick={() => handleSectionClick('deposits')}
                className="inline-flex items-center gap-0.5 text-xs font-medium text-slate-600 hover:text-indigo-600 transition-colors shrink-0"
              >
                View all
                <ChevronRight className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          {recentDeposits.length === 0 ? (
            <div className="admin-inset-card py-10 px-4 text-center my-auto">
              <p className="text-sm font-medium text-slate-600">
                {isToday ? 'No deposits yet today' : `No deposits made on ${shortDateLabel}`}
              </p>
              <p className="text-xs text-slate-400 mt-1">
                Verified Paystack, Moolre, Hubtel, and manual deposits will stream here.
              </p>
            </div>
          ) : (
            <div className="space-y-2.5 flex-1">
              {recentDeposits.map((deposit) => {
                const userName = deposit.profiles?.name || deposit.profiles?.email || 'Unknown User';
                const isPending = deposit.status === 'pending';

                return (
                  <div
                    key={deposit.id}
                    className="admin-inset-card p-3.5 flex flex-col gap-2.5 hover:border-indigo-200/70 transition-colors"
                  >
                    <div className="flex items-start justify-between gap-2.5">
                      <div className="flex items-center gap-2.5 min-w-0">
                        <div className="w-9 h-9 rounded-full bg-white border border-slate-200/80 flex items-center justify-center text-xs font-semibold text-slate-700 shrink-0">
                          {getInitials(deposit.profiles?.name, deposit.profiles?.email)}
                        </div>
                        <div className="min-w-0">
                          <p className="text-[13px] font-semibold text-slate-900 truncate">
                            {userName}
                          </p>
                          <p className="admin-tabular text-xs text-slate-500 truncate">
                            ₵{Number(deposit.amount || 0).toFixed(2)}
                            {deposit.deposit_method ? ` · ${String(deposit.deposit_method).replace(/_/g, ' ')}` : ''}
                          </p>
                        </div>
                      </div>

                      <button
                        type="button"
                        onClick={() => handleSectionClick('deposits')}
                        className="px-3 py-1 rounded-full bg-white border border-slate-200/80 hover:border-indigo-300 hover:text-indigo-700 text-xs font-medium text-slate-800 transition-colors shrink-0 shadow-[0_1px_1px_rgba(15,23,42,0.03)]"
                      >
                        {isPending ? 'Review' : 'View'}
                      </button>
                    </div>

                    <div className="flex items-center justify-between gap-2 pt-0.5">
                      <AdminStatusPill status={deposit.status} />
                      <span className="admin-tabular text-[11px] text-slate-400">
                        {formatRelativeOrDate(deposit.created_at)}
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Column 3: Top Customers (Dedicated Bento Card) */}
        <div className="admin-bento-card p-5 flex flex-col">
          <div className="flex items-center justify-between gap-2 mb-4">
            <div className="flex items-center gap-2 min-w-0">
              <span className="w-7 h-7 rounded-full bg-[#EEF2FF] border border-indigo-200/70 text-indigo-600 flex items-center justify-center shrink-0">
                <TrendingUp className="w-3.5 h-3.5" />
              </span>
              <h3 className="text-base font-semibold tracking-tight text-slate-900 truncate">
                {isToday ? 'Top customers' : `Top customers · ${shortDateLabel}`}
              </h3>
            </div>
            <button
              type="button"
              onClick={() => handleSectionClick('users')}
              className="admin-tabular inline-flex items-center gap-0.5 text-xs font-medium text-slate-600 hover:text-indigo-600 transition-colors shrink-0"
            >
              View all ({topCustomers.length})
              <ChevronRight className="w-3.5 h-3.5" />
            </button>
          </div>

          {topCustomers.length === 0 ? (
            <div className="admin-inset-card py-10 px-4 text-center my-auto">
              <p className="text-sm font-medium text-slate-600">
                {isToday ? 'No customers with deposits yet' : `No deposits recorded on ${shortDateLabel}`}
              </p>
            </div>
          ) : (
            <div className="flex-1 space-y-2 max-h-[580px] overflow-y-auto pr-0.5">
              {topCustomers.map((customer) => (
                <button
                  key={customer.user_id}
                  type="button"
                  onClick={() => handleSectionClick('users')}
                  className="w-full admin-inset-card hover:border-indigo-200/70 p-3 flex items-center justify-between gap-3 text-left transition-colors group"
                >
                  <div className="flex items-center gap-2.5 min-w-0 flex-1">
                    <div className="w-8 h-8 rounded-full bg-white border border-slate-200/80 flex items-center justify-center text-xs font-semibold text-indigo-700 admin-tabular shrink-0">
                      {customer.rank}
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="text-[13px] font-semibold text-slate-900 group-hover:text-indigo-600 transition-colors truncate">
                        {customer.name}
                      </p>
                      <p className="text-[11px] text-slate-500 truncate admin-tabular">
                        {customer.email ? `${customer.email} · ` : ''}{customer.depositCount} deposit{customer.depositCount !== 1 ? 's' : ''}
                      </p>
                    </div>
                  </div>
                  <span className="admin-tabular text-sm font-semibold text-slate-900 shrink-0">
                    ₵{Number(customer.totalDeposits || 0).toFixed(2)}
                  </span>
                </button>
              ))}
            </div>
          )}
        </div>
      </section>

      {/* =====================================================================
          TIER 5: Dedicated Attention Needed Card
          ===================================================================== */}
      <section aria-label="Alerts and attention needed" className="admin-bento-card p-5 flex flex-col">
        <div className="flex items-center justify-between gap-2 mb-4">
          <div className="flex items-center gap-2.5 min-w-0">
            <span
              className={`w-8 h-8 rounded-full flex items-center justify-center shrink-0 ${
                attentionCount > 0 ? 'bg-rose-100 text-rose-600' : 'bg-emerald-100 text-emerald-600'
              }`}
            >
              {attentionCount > 0 ? (
                <ShieldAlert className="w-4 h-4" />
              ) : (
                <CheckCircle2 className="w-4 h-4" />
              )}
            </span>
            <div>
              <h3 className="text-base font-semibold tracking-tight text-slate-900">
                Attention needed
              </h3>
              <p className="text-xs text-slate-500">Items awaiting admin review or action</p>
            </div>
          </div>
          <span className="admin-tabular px-2.5 py-1 rounded-full bg-[#F4F6FB] border border-slate-200/70 text-xs font-semibold text-slate-700">
            {attentionCount} active
          </span>
        </div>

        {attentionCount === 0 && rejectedDeposits === 0 ? (
          <div className="admin-inset-card p-4 flex items-center gap-3">
            <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0" />
            <div>
              <p className="text-sm font-semibold text-slate-900">All clear</p>
              <p className="text-xs text-slate-500">No pending deposits, unread tickets, or pricing risks.</p>
            </div>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
            {riskCount > 0 && (
              <div className="admin-inset-card p-3.5 flex items-center justify-between gap-3">
                <div className="flex items-center gap-2.5 min-w-0">
                  <AlertTriangle className="w-4 h-4 text-rose-500 shrink-0" />
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-slate-900 admin-tabular">
                      {riskCount} Profit rate risk{riskCount === 1 ? '' : 's'}
                    </p>
                    <p className="text-xs text-slate-500">Provider rate exceeded local markup</p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => handleSectionClick('rate-catcher')}
                  className="px-3.5 py-1.5 rounded-full bg-white border border-slate-200/80 hover:border-indigo-300 hover:text-indigo-700 text-xs font-medium text-slate-800 transition-colors shrink-0"
                >
                  Sync
                </button>
              </div>
            )}
            {pendingDeposits > 0 && (
              <div className="admin-inset-card p-3.5 flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-sm font-semibold text-slate-900 admin-tabular">
                    {pendingDeposits} Pending deposit{pendingDeposits === 1 ? '' : 's'}
                  </p>
                  <p className="text-xs text-slate-500">Waiting for verification</p>
                </div>
                <button
                  type="button"
                  onClick={() => handleSectionClick('deposits')}
                  className="px-3.5 py-1.5 rounded-full bg-white border border-slate-200/80 hover:border-indigo-300 hover:text-indigo-700 text-xs font-medium text-slate-800 transition-colors shrink-0"
                >
                  Review
                </button>
              </div>
            )}
            {openTickets > 0 && (
              <div className="admin-inset-card p-3.5 flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-sm font-semibold text-slate-900 admin-tabular">
                    {openTickets} Unread support ticket{openTickets === 1 ? '' : 's'}
                  </p>
                  <p className="text-xs text-slate-500">Awaiting agent response</p>
                </div>
                <button
                  type="button"
                  onClick={() => handleSectionClick('support')}
                  className="px-3.5 py-1.5 rounded-full bg-white border border-slate-200/80 hover:border-indigo-300 hover:text-indigo-700 text-xs font-medium text-slate-800 transition-colors shrink-0"
                >
                  View
                </button>
              </div>
            )}
            {rejectedDeposits > 0 && (
              <div className="admin-inset-card p-3.5 flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-sm font-semibold text-slate-800 admin-tabular">
                    {rejectedDeposits} Rejected deposit{rejectedDeposits === 1 ? '' : 's'}
                  </p>
                  <p className="text-xs text-slate-500">Declined or expired transactions</p>
                </div>
                <button
                  type="button"
                  onClick={() => handleSectionClick('deposits')}
                  className="px-3.5 py-1.5 rounded-full bg-white border border-slate-200/80 hover:border-indigo-300 hover:text-indigo-700 text-xs font-medium text-slate-700 transition-colors shrink-0"
                >
                  Inspect
                </button>
              </div>
            )}
          </div>
        )}
      </section>
    </div>
  );
});

AdminStats.displayName = 'AdminStats';

export default AdminStats;
