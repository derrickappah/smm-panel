import React, { useState, useCallback, memo } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Button } from '@/components/ui/button';
import { supabase } from '@/lib/supabase';
import {
  Wallet,
  RefreshCw,
  AlertTriangle,
  XCircle,
  ArrowUpRight,
} from 'lucide-react';
import { toast } from 'sonner';

const ProviderBalancesRow = memo(({ onSectionChange }) => {
  const queryClient = useQueryClient();
  const [refreshing, setRefreshing] = useState(false);

  const { data, isLoading: loading, error: queryError, dataUpdatedAt } = useQuery({
    queryKey: ['admin', 'provider-balances'],
    queryFn: async () => {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session) {
        throw new Error('Not authenticated');
      }

      const response = await fetch('/api/admin/provider-balances', {
        method: 'GET',
        headers: {
          'Authorization': `Bearer ${session.access_token}`,
        },
      });

      if (!response.ok) {
        const errJson = await response.json().catch(() => ({}));
        throw new Error(errJson.error || `HTTP ${response.status}`);
      }

      return response.json();
    },
    staleTime: 5 * 60 * 1000,
    gcTime: 15 * 60 * 1000,
    refetchOnWindowFocus: false,
  });

  const error = queryError?.message || null;
  const lastUpdated = dataUpdatedAt ? new Date(dataUpdatedAt) : null;

  const fetchBalances = useCallback(async (isManualRefresh = false) => {
    if (!isManualRefresh) return;
    setRefreshing(true);

    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session) {
        throw new Error('Not authenticated');
      }

      const response = await fetch('/api/admin/provider-balances?refresh=true', {
        method: 'GET',
        headers: {
          'Authorization': `Bearer ${session.access_token}`,
        },
      });

      if (!response.ok) {
        const errJson = await response.json().catch(() => ({}));
        throw new Error(errJson.error || `HTTP ${response.status}`);
      }

      const result = await response.json();
      queryClient.setQueryData(['admin', 'provider-balances'], result);
      toast.success('Provider balances updated');
    } catch (err) {
      console.error('[ProviderBalancesRow] Fetch error:', err);
      toast.error(`Failed to refresh: ${err.message}`);
    } finally {
      setRefreshing(false);
    }
  }, [queryClient]);

  const handleCardClick = (tab) => {
    if (onSectionChange && tab) {
      onSectionChange(tab);
    }
  };

  const formatUSD = (val) => {
    if (val === null || val === undefined) return '--';
    return `$${Number(val).toFixed(2)}`;
  };

  const formatGHS = (val) => {
    if (val === null || val === undefined) return '--';
    return `₵${Number(val).toFixed(2)}`;
  };

  return (
    <section aria-label="External SMM provider balances" className="admin-bento-card p-5 sm:p-6">
      {/* Header bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-9 h-9 rounded-full bg-[#EEF2FF] border border-indigo-200/70 flex items-center justify-center text-indigo-600 shrink-0">
            <Wallet className="w-4 h-4" />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <h3 className="text-base font-semibold tracking-tight text-slate-900">
                SMM provider balances
              </h3>
              {data?.totals?.lowBalanceCount > 0 && (
                <span className="admin-tabular inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-amber-50 text-amber-800 border border-amber-200/80 text-[11px] font-medium">
                  <AlertTriangle className="w-3 h-3 text-amber-600" />
                  {data.totals.lowBalanceCount} low
                </span>
              )}
            </div>
            <p className="text-xs text-slate-500 mt-0.5 admin-tabular">
              Total Funds:{' '}
              <span className="font-semibold text-slate-900">
                {data?.totals?.totalUSD !== undefined ? formatUSD(data.totals.totalUSD) : '...'} USD
              </span>
              {' '}(≈{' '}
              <span className="font-semibold text-emerald-700">
                {data?.totals?.totalGHS !== undefined ? formatGHS(data.totals.totalGHS) : '...'} GHS
              </span>
              )
              {data?.exchangeRate ? ` · Rate ₵${data.exchangeRate.toFixed(2)}/$` : ''}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2.5 ml-auto">
          {lastUpdated && (
            <span className="hidden sm:inline-block text-[11px] text-slate-400 admin-tabular">
              Updated {lastUpdated.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
            </span>
          )}
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => fetchBalances(true)}
            disabled={refreshing || loading}
            className="h-8 px-3 rounded-full text-xs border-slate-200/90 text-slate-700 hover:text-indigo-700 hover:border-indigo-300 hover:bg-indigo-50/40"
            title="Refresh all provider balances"
          >
            <RefreshCw className={`w-3.5 h-3.5 mr-1.5 ${refreshing ? 'animate-spin text-indigo-600' : ''}`} />
            Refresh
          </Button>
        </div>
      </div>

      {/* Provider cards grid */}
      <div>
        {loading ? (
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-5 lg:grid-cols-9 gap-2.5">
            {[1, 2, 3, 4, 5, 6, 7, 8, 9].map((i) => (
              <div key={i} className="h-[82px] bg-[#F4F6FB] rounded-2xl animate-pulse" />
            ))}
          </div>
        ) : error && !data ? (
          <div className="flex items-center justify-between p-3.5 bg-rose-50/80 border border-rose-200/70 text-rose-800 rounded-2xl text-xs">
            <span className="flex items-center gap-2">
              <XCircle className="w-4 h-4 text-rose-500 shrink-0" />
              Failed to load provider balances: {error}
            </span>
            <Button
              size="sm"
              variant="ghost"
              onClick={() => fetchBalances(true)}
              className="h-7 px-3 rounded-full text-xs text-rose-700 hover:bg-rose-100"
            >
              Retry
            </Button>
          </div>
        ) : (
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-5 lg:grid-cols-9 gap-2.5">
            {(data?.providers || []).map((p) => {
              const isLow = p.isLow;
              const isError = p.status === 'error';
              const isNotConfigured = p.status === 'not_configured';

              return (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => handleCardClick(p.tab)}
                  className={`group relative rounded-2xl p-3 border text-left transition-all duration-150 cursor-pointer select-none focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500/40 ${
                    isLow
                      ? 'bg-amber-50/70 border-amber-200/80 hover:border-amber-400'
                      : isError
                        ? 'bg-rose-50/60 border-rose-200/70 hover:border-rose-300'
                        : isNotConfigured
                          ? 'bg-[#F4F6FB]/70 border-slate-200/60 opacity-75 hover:opacity-100'
                          : 'bg-[#F4F6FB] border-slate-200/50 hover:bg-white hover:border-indigo-300/80 hover:shadow-[0_4px_12px_-6px_rgba(79,70,229,0.2)]'
                  }`}
                >
                  <div className="flex items-center justify-between gap-1 mb-1.5">
                    <span className="text-[11px] font-semibold text-slate-700 truncate" title={p.name}>
                      {p.name}
                    </span>
                    <ArrowUpRight className="w-3 h-3 text-slate-300 group-hover:text-indigo-600 transition-colors shrink-0" />
                  </div>

                  <div className="flex items-baseline gap-1">
                    <span
                      className={`admin-tabular text-sm font-semibold tracking-tight ${
                        isLow ? 'text-amber-900' : isError ? 'text-rose-600' : 'text-slate-900'
                      }`}
                    >
                      {isNotConfigured ? 'Not set' : isError ? 'Error' : formatUSD(p.balance)}
                    </span>
                    {!isError && !isNotConfigured && (
                      <span className="text-[9px] text-slate-400 uppercase font-medium">USD</span>
                    )}
                  </div>

                  <div className="mt-0.5 flex items-center justify-between gap-1">
                    <span className="admin-tabular text-[10px] text-emerald-700 font-medium truncate">
                      {isNotConfigured || isError ? (
                        <span className="text-slate-400 text-[10px]">{p.error || 'Setup required'}</span>
                      ) : (
                        `≈ ${formatGHS(p.balanceGHS)}`
                      )}
                    </span>
                    {isLow && (
                      <span className="w-1.5 h-1.5 rounded-full bg-amber-500 shrink-0" title="Low balance (< $5)" />
                    )}
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </div>
    </section>
  );
});

ProviderBalancesRow.displayName = 'ProviderBalancesRow';

export default ProviderBalancesRow;
