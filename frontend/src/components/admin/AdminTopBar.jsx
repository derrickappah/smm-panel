import React, { memo, useMemo } from 'react';
import { cn } from '@/lib/utils';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import AdminDateSelector from '@/components/admin/AdminDateSelector';
import { ADMIN_SECTION_TITLES, getGroupForSection } from './adminNavConfig';
import {
  Search,
  Bell,
  RefreshCw,
  RefreshCcw,
  ChevronRight,
  AlertTriangle,
  DollarSign,
  MessageSquare,
  Wallet,
  CheckCircle2,
} from 'lucide-react';

function getGreeting() {
  const hour = new Date().getHours();
  if (hour < 12) return 'Good morning';
  if (hour < 17) return 'Good afternoon';
  return 'Good evening';
}

const AdminTopBar = memo(({
  user,
  activeSection,
  onSectionChange,
  onOpenCommandPalette,
  onRefresh,
  refreshing = false,
  onSyncOrders,
  syncingOrders = false,
  selectedDate,
  todayDate,
  onDateChange,
  alerts = {},
}) => {
  const isDashboard = activeSection === 'dashboard';
  const firstName = useMemo(() => {
    const raw = (user?.name || '').trim();
    if (!raw) return 'Admin';
    return raw.split(/\s+/)[0];
  }, [user?.name]);

  const activeGroup = useMemo(() => getGroupForSection(activeSection), [activeSection]);
  const sectionTitle = ADMIN_SECTION_TITLES[activeSection] || 'Admin';

  const pendingDeposits = alerts.pending_deposits || 0;
  const openTickets = alerts.open_tickets || 0;
  const profitRisks = alerts.profit_risks || 0;
  const lowBalanceProviders = alerts.low_balance_providers || 0;
  const totalAlerts = pendingDeposits + openTickets + profitRisks + lowBalanceProviders;

  const primaryCta = useMemo(() => {
    if (isDashboard) {
      if (pendingDeposits > 0) {
        return { label: `Deposits (${pendingDeposits})`, section: 'deposits' };
      }
      return { label: 'View Orders', section: 'orders' };
    }
    return { label: 'Dashboard', section: 'dashboard' };
  }, [isDashboard, pendingDeposits]);

  return (
    <header className="hidden lg:flex items-center justify-between gap-3 pb-1">
      {/* Left: Greeting or Section Heading (no eyebrow above heading) */}
      <div className="min-w-0 flex items-baseline gap-2.5 overflow-hidden">
        <h1 className="text-[20px] xl:text-[22px] 2xl:text-[25px] font-semibold tracking-tight text-slate-900 truncate leading-tight">
          {isDashboard ? `${getGreeting()}, ${firstName}` : sectionTitle}
        </h1>
        {!isDashboard && activeGroup && (
          <span className="text-xs font-medium text-slate-500 bg-white/80 border border-slate-200/70 px-2.5 py-0.5 rounded-full shrink-0">
            {activeGroup.label}
          </span>
        )}
      </div>

      {/* Right: Search Pill, Date Filter Pill, Alerts Bell, Refresh, Primary Pill CTA */}
      <div className="flex items-center gap-2 shrink-0">
        {/* Command Search Pill */}
        <button
          type="button"
          onClick={onOpenCommandPalette}
          className="h-10 w-32 xl:w-36 2xl:w-52 px-3 rounded-full bg-white border border-slate-200/80 hover:border-indigo-300 text-slate-400 hover:text-slate-600 flex items-center gap-2 text-[13px] transition-colors shadow-[0_1px_2px_rgba(15,23,42,0.03)] focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500/40"
        >
          <Search className="w-4 h-4 text-slate-400 shrink-0" />
          <span className="flex-1 text-left truncate">Search</span>
          <kbd className="hidden 2xl:inline-flex text-[10px] font-medium text-slate-400 bg-[#F4F6FB] border border-slate-200/80 px-1.5 py-0.5 rounded-md shrink-0">
            ⌘K
          </kbd>
        </button>

        {/* Dashboard Date Selector Pill */}
        {isDashboard && selectedDate && onDateChange && (
          <AdminDateSelector
            variant="pill"
            selectedDate={selectedDate}
            todayDate={todayDate}
            onDateChange={onDateChange}
          />
        )}

        {/* Notifications / Attention Bell */}
        <Popover>
          <PopoverTrigger asChild>
            <button
              type="button"
              aria-label={`Notifications (${totalAlerts} items)`}
              className="relative h-10 w-10 rounded-full bg-white border border-slate-200/80 hover:border-indigo-300 flex items-center justify-center text-slate-700 transition-colors shadow-[0_1px_2px_rgba(15,23,42,0.03)] focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500/40"
            >
              <Bell className="w-[17px] h-[17px]" />
              {totalAlerts > 0 && (
                <span className="absolute top-2 right-2.5 w-2 h-2 rounded-full bg-indigo-600 ring-2 ring-white" />
              )}
            </button>
          </PopoverTrigger>
          <PopoverContent
            align="end"
            sideOffset={8}
            className="w-80 p-3 rounded-[20px] bg-white border border-slate-200/80 shadow-lg"
          >
            <div className="flex items-center justify-between px-1.5 pb-2.5 border-b border-slate-100">
              <span className="text-sm font-semibold text-slate-900">Attention Queue</span>
              <span className="admin-tabular text-xs font-medium px-2 py-0.5 rounded-full bg-[#EEF2FF] text-indigo-700">
                {totalAlerts} open
              </span>
            </div>

            <div className="pt-2 space-y-1.5">
              {pendingDeposits > 0 && (
                <button
                  type="button"
                  onClick={() => onSectionChange('deposits')}
                  className="w-full flex items-center gap-3 p-2.5 rounded-2xl hover:bg-[#F4F6FB] transition-colors text-left"
                >
                  <div className="w-8 h-8 rounded-full bg-amber-50 text-amber-600 flex items-center justify-center shrink-0">
                    <DollarSign className="w-4 h-4" />
                  </div>
                  <div className="flex-1 min-w-0">
                    <p className="text-xs font-semibold text-slate-900 admin-tabular">
                      {pendingDeposits} pending deposit{pendingDeposits === 1 ? '' : 's'}
                    </p>
                    <p className="text-[11px] text-slate-500">Review & verify payment proofs</p>
                  </div>
                  <ChevronRight className="w-4 h-4 text-slate-400" />
                </button>
              )}

              {openTickets > 0 && (
                <button
                  type="button"
                  onClick={() => onSectionChange('support')}
                  className="w-full flex items-center gap-3 p-2.5 rounded-2xl hover:bg-[#F4F6FB] transition-colors text-left"
                >
                  <div className="w-8 h-8 rounded-full bg-indigo-50 text-indigo-600 flex items-center justify-center shrink-0">
                    <MessageSquare className="w-4 h-4" />
                  </div>
                  <div className="flex-1 min-w-0">
                    <p className="text-xs font-semibold text-slate-900 admin-tabular">
                      {openTickets} open support ticket{openTickets === 1 ? '' : 's'}
                    </p>
                    <p className="text-[11px] text-slate-500">Awaiting agent reply</p>
                  </div>
                  <ChevronRight className="w-4 h-4 text-slate-400" />
                </button>
              )}

              {profitRisks > 0 && (
                <button
                  type="button"
                  onClick={() => onSectionChange('rate-catcher')}
                  className="w-full flex items-center gap-3 p-2.5 rounded-2xl hover:bg-[#F4F6FB] transition-colors text-left"
                >
                  <div className="w-8 h-8 rounded-full bg-rose-50 text-rose-600 flex items-center justify-center shrink-0">
                    <AlertTriangle className="w-4 h-4" />
                  </div>
                  <div className="flex-1 min-w-0">
                    <p className="text-xs font-semibold text-slate-900 admin-tabular">
                      {profitRisks} pricing profit risk{profitRisks === 1 ? '' : 's'}
                    </p>
                    <p className="text-[11px] text-slate-500">Provider rate exceeded local rate</p>
                  </div>
                  <ChevronRight className="w-4 h-4 text-slate-400" />
                </button>
              )}

              {lowBalanceProviders > 0 && (
                <button
                  type="button"
                  onClick={() => onSectionChange('providers')}
                  className="w-full flex items-center gap-3 p-2.5 rounded-2xl hover:bg-[#F4F6FB] transition-colors text-left"
                >
                  <div className="w-8 h-8 rounded-full bg-amber-50 text-amber-600 flex items-center justify-center shrink-0">
                    <Wallet className="w-4 h-4" />
                  </div>
                  <div className="flex-1 min-w-0">
                    <p className="text-xs font-semibold text-slate-900 admin-tabular">
                      {lowBalanceProviders} low-balance provider{lowBalanceProviders === 1 ? '' : 's'}
                    </p>
                    <p className="text-[11px] text-slate-500">Top up external SMM balance</p>
                  </div>
                  <ChevronRight className="w-4 h-4 text-slate-400" />
                </button>
              )}

              {totalAlerts === 0 && (
                <div className="flex items-center gap-3 p-3 rounded-2xl bg-emerald-50/70">
                  <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0" />
                  <div>
                    <p className="text-xs font-semibold text-emerald-950">All systems clear</p>
                    <p className="text-[11px] text-emerald-700">No pending deposits, tickets, or rate alerts.</p>
                  </div>
                </div>
              )}
            </div>
          </PopoverContent>
        </Popover>

        {/* Manual Order Sync Pill */}
        {onSyncOrders && (
          <button
            type="button"
            onClick={onSyncOrders}
            disabled={syncingOrders}
            title="Sync unfinalized order statuses from providers"
            aria-label="Sync orders from providers"
            className="h-10 px-3.5 rounded-full bg-white border border-slate-200/80 hover:border-indigo-300 text-slate-700 hover:text-indigo-700 text-[13px] font-medium inline-flex items-center gap-1.5 transition-colors shadow-[0_1px_2px_rgba(15,23,42,0.03)] disabled:opacity-60 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500/40"
          >
            <RefreshCcw className={cn('w-3.5 h-3.5', syncingOrders && 'animate-spin text-indigo-600')} />
            <span>{syncingOrders ? 'Syncing...' : 'Sync Orders'}</span>
          </button>
        )}

        {/* Circular Refresh Action */}
        <button
          type="button"
          onClick={onRefresh}
          disabled={refreshing}
          title="Refresh admin data"
          aria-label="Refresh admin data"
          className="h-10 w-10 rounded-full bg-white border border-slate-200/80 hover:border-indigo-300 flex items-center justify-center text-slate-700 transition-colors shadow-[0_1px_2px_rgba(15,23,42,0.03)] disabled:opacity-60 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500/40"
        >
          <RefreshCw className={cn('w-4 h-4', refreshing && 'animate-spin text-indigo-600')} />
        </button>

        {/* Solid Dark Primary Pill CTA */}
        <button
          type="button"
          onClick={() => onSectionChange(primaryCta.section)}
          className="h-10 px-4 rounded-full bg-slate-900 hover:bg-slate-800 text-white text-[13px] font-medium inline-flex items-center gap-1.5 transition-colors shadow-sm focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500/50"
        >
          <ChevronRight className="w-3.5 h-3.5 text-indigo-300" />
          <span>{primaryCta.label}</span>
        </button>
      </div>
    </header>
  );
});

AdminTopBar.displayName = 'AdminTopBar';

export default AdminTopBar;
