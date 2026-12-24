import React, { memo, useState, useEffect, useMemo } from 'react';
import { cn } from '@/lib/utils';
import {
  HOME_NAV_ITEM,
  CORE_OPERATIONS_GROUP,
  COLLAPSIBLE_NAV_GROUPS,
  getGroupForSection,
} from './adminNavConfig';
import {
  ChevronDown,
  ChevronRight,
  PanelLeftClose,
  PanelLeftOpen,
  ArrowUpRight,
  LogOut,
  Sparkles,
  Search,
  Shield,
  X,
} from 'lucide-react';

function getInitials(name, email) {
  const source = (name || email || 'AD').trim();
  const parts = source.split(/\s+/).filter(Boolean);
  if (parts.length >= 2) {
    return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
  }
  return source.slice(0, 2).toUpperCase();
}

const AdminSidebar = memo(({
  activeSection,
  onSectionChange,
  onNavigateUserDashboard,
  user,
  onLogout,
  collapsed = false,
  onToggleCollapse,
  counts = {},
  activePaymentMethodsCount = 0,
  isMobile = false,
}) => {
  const [sidebarFilter, setSidebarFilter] = useState('');
  const [expandedGroups, setExpandedGroups] = useState(() => {
    const activeGroup = getGroupForSection(activeSection);
    return activeGroup && activeGroup.collapsible ? { [activeGroup.id]: true } : {};
  });

  // Auto-expand collapsible group whenever the active URL lands inside it
  useEffect(() => {
    const activeGroup = getGroupForSection(activeSection);
    if (activeGroup && activeGroup.collapsible) {
      setExpandedGroups((prev) => (prev[activeGroup.id] ? prev : { ...prev, [activeGroup.id]: true }));
    }
  }, [activeSection]);

  const toggleGroup = (groupId) => {
    setExpandedGroups((prev) => ({ ...prev, [groupId]: !prev[groupId] }));
  };

  const pendingDeposits = counts.pending_deposits || 0;
  const openTickets = counts.open_tickets || 0;
  const profitRisks = counts.profit_risks || 0;
  const totalReviewItems = pendingDeposits + openTickets + profitRisks;

  const reviewTargetSection = useMemo(() => {
    if (pendingDeposits > 0) return 'deposits';
    if (openTickets > 0) return 'support';
    if (profitRisks > 0) return 'rate-catcher';
    return 'monitoring';
  }, [pendingDeposits, openTickets, profitRisks]);

  const query = sidebarFilter.trim().toLowerCase();

  const matchesItem = (item) => {
    if (!query) return true;
    return (
      item.label.toLowerCase().includes(query) ||
      item.id.toLowerCase().includes(query) ||
      (item.keywords && item.keywords.toLowerCase().includes(query))
    );
  };

  const getItemCount = (item) => {
    if (!item.countKey) return 0;
    return counts[item.countKey] || 0;
  };

  const HomeIcon = HOME_NAV_ITEM.icon;
  const isHomeActive = activeSection === HOME_NAV_ITEM.id;
  const isCompact = collapsed && !isMobile;

  const renderNavButton = (item) => {
    const Icon = item.icon;
    const isActive = activeSection === item.id;
    const count = getItemCount(item);

    return (
      <button
        key={item.id}
        type="button"
        onClick={() => onSectionChange(item.id)}
        title={isCompact ? item.label : undefined}
        className={cn(
          'w-full flex items-center gap-2.5 rounded-full text-left transition-colors duration-150 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500/40 relative',
          isCompact ? 'justify-center h-9 w-9 mx-auto px-0' : 'px-3 py-1.5',
          isActive
            ? 'bg-slate-900 text-white font-medium shadow-sm'
            : 'text-slate-600 hover:bg-[#F3F6FC] hover:text-slate-900 font-normal'
        )}
      >
        <Icon className={cn('w-[17px] h-[17px] shrink-0', isActive ? 'text-white' : 'text-slate-400')} />
        {!isCompact && (
          <>
            <span className="text-[13px] truncate flex-1">{item.label}</span>
            {count > 0 && (
              <span
                className={cn(
                  'admin-tabular text-xs font-medium px-1.5 py-0.5 rounded-full min-w-[20px] text-center',
                  isActive
                    ? 'bg-white/15 text-white'
                    : item.countKey === 'profit_risks'
                      ? 'bg-rose-50 text-rose-700'
                      : 'text-slate-500'
                )}
              >
                {count}
              </span>
            )}
            {item.pillTag && !count && (
              <span
                className={cn(
                  'text-[10px] font-medium px-1.5 py-0.5 rounded-full',
                  isActive ? 'bg-indigo-500/30 text-indigo-100' : 'bg-indigo-50 text-indigo-600'
                )}
              >
                {item.pillTag}
              </span>
            )}
            {item.liveDot && (
              <span className="w-2 h-2 rounded-full bg-emerald-500 shrink-0" title="Live" />
            )}
          </>
        )}
        {isCompact && count > 0 && (
          <span className="admin-tabular absolute -top-0.5 -right-0.5 bg-indigo-600 text-white text-[9px] font-semibold min-w-[16px] h-[16px] rounded-full flex items-center justify-center px-1">
            {count > 9 ? '9+' : count}
          </span>
        )}
      </button>
    );
  };

  return (
    <div
      className={cn(
        'flex flex-col h-full bg-white',
        !isMobile && 'rounded-[24px] border border-slate-200/70 shadow-[0_1px_2px_rgba(15,23,42,0.03),0_8px_24px_-16px_rgba(15,23,42,0.08)]'
      )}
    >
      {/* Top Brand Header */}
      <div
        className={cn(
          'flex items-center px-4 pt-3.5 pb-2.5 shrink-0',
          isCompact ? 'justify-center px-2' : 'justify-between gap-2'
        )}
      >
        {!isCompact ? (
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-full bg-slate-900 flex items-center justify-center shrink-0 shadow-sm overflow-hidden">
              <img src="/favicon.svg" alt="" className="w-8 h-8 object-cover" />
            </div>
            <span className="font-semibold text-[15px] tracking-tight text-slate-900 truncate">
              BoostUpGH
            </span>
          </div>
        ) : (
          <button
            type="button"
            onClick={onToggleCollapse}
            className="w-9 h-9 rounded-full bg-slate-900 flex items-center justify-center shrink-0 shadow-sm overflow-hidden hover:opacity-90 transition-opacity"
            title="Expand sidebar"
            aria-label="Expand sidebar"
          >
            <img src="/favicon.svg" alt="BoostUpGH" className="w-9 h-9 object-cover" />
          </button>
        )}

        {!isMobile && !isCompact && onToggleCollapse && (
          <button
            type="button"
            onClick={onToggleCollapse}
            className="w-8 h-8 rounded-full flex items-center justify-center text-slate-400 hover:text-slate-700 hover:bg-[#F3F6FC] transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500/40"
            aria-label="Collapse sidebar"
            title="Collapse sidebar"
          >
            <PanelLeftClose className="w-4 h-4" />
          </button>
        )}
      </div>

      {/* Workspace Context Pill */}
      {!isCompact ? (
        <div className="px-3.5 pb-2.5 shrink-0 space-y-2">
          <button
            type="button"
            onClick={onNavigateUserDashboard}
            className="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-2xl bg-[#F4F6FB] hover:bg-[#EAEFF9] transition-colors text-left group"
          >
            <div className="w-8 h-8 rounded-xl bg-white border border-slate-200/80 flex items-center justify-center text-indigo-600 shrink-0 shadow-[0_1px_1px_rgba(15,23,42,0.03)]">
              <Shield className="w-4 h-4" />
            </div>
            <div className="min-w-0 flex-1">
              <p className="text-xs font-semibold text-slate-900 truncate leading-tight">Admin Console</p>
              <p className="text-[11px] text-slate-500 truncate leading-tight mt-0.5">Switch to User App</p>
            </div>
            <ArrowUpRight className="w-3.5 h-3.5 text-slate-400 group-hover:text-indigo-600 transition-colors shrink-0" />
          </button>

          {/* Compact inline filter */}
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={sidebarFilter}
              onChange={(e) => setSidebarFilter(e.target.value)}
              placeholder="Filter 50 tools..."
              aria-label="Filter navigation tools"
              className="w-full h-8 pl-8 pr-7 rounded-full bg-[#F4F6FB] border border-transparent focus:border-indigo-300 focus:bg-white text-xs text-slate-800 placeholder:text-slate-400 focus:outline-none transition-colors"
            />
            {sidebarFilter && (
              <button
                type="button"
                onClick={() => setSidebarFilter('')}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
                aria-label="Clear filter"
              >
                <X className="w-3 h-3" />
              </button>
            )}
          </div>
        </div>
      ) : (
        <div className="px-2 pb-2 shrink-0 flex flex-col items-center gap-1.5">
          {onToggleCollapse && (
            <button
              type="button"
              onClick={onToggleCollapse}
              className="w-10 h-9 rounded-full flex items-center justify-center text-slate-400 hover:text-slate-700 hover:bg-[#F3F6FC] transition-colors"
              aria-label="Expand sidebar"
              title="Expand sidebar"
            >
              <PanelLeftOpen className="w-4 h-4" />
            </button>
          )}
          <button
            type="button"
            onClick={onNavigateUserDashboard}
            className="w-10 h-10 rounded-full bg-[#F4F6FB] hover:bg-[#EAEFF9] flex items-center justify-center text-indigo-600 transition-colors"
            title="Switch to User Dashboard"
            aria-label="Switch to User Dashboard"
          >
            <ArrowUpRight className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Scrollable Navigation Body */}
      <nav className={cn('flex-1 overflow-y-auto pb-2.5 space-y-2.5', isCompact ? 'px-2' : 'px-3.5')}>
        {/* Pinned Dashboard Button */}
        {matchesItem(HOME_NAV_ITEM) && (
          <div>
            <button
              type="button"
              onClick={() => onSectionChange(HOME_NAV_ITEM.id)}
              title={isCompact ? HOME_NAV_ITEM.label : undefined}
              className={cn(
                'w-full flex items-center gap-2.5 rounded-full text-left transition-colors duration-150 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500/40',
                isCompact ? 'justify-center h-9 w-9 mx-auto px-0' : 'px-3.5 py-2',
                isHomeActive
                  ? 'bg-slate-900 text-white font-medium shadow-sm'
                  : 'text-slate-700 hover:bg-[#F3F6FC] hover:text-slate-900 font-medium'
              )}
            >
              <HomeIcon className={cn('w-[17px] h-[17px] shrink-0', isHomeActive ? 'text-white' : 'text-slate-400')} />
              {!isCompact && <span className="text-[13px] flex-1">{HOME_NAV_ITEM.label}</span>}
            </button>
          </div>
        )}

        {/* Core Operations (Always visible) */}
        {(() => {
          const visibleCore = CORE_OPERATIONS_GROUP.items.filter(matchesItem);
          if (visibleCore.length === 0) return null;
          return (
            <div className="space-y-0.5">
              {!isCompact && (
                <p className="px-3.5 pb-1 text-[11px] font-medium text-slate-400">
                  {CORE_OPERATIONS_GROUP.label}
                </p>
              )}
              {visibleCore.map(renderNavButton)}
            </div>
          );
        })()}

        {/* Collapsible Workspace Groups */}
        <div className="space-y-0.5">
          {!isCompact && (
            <p className="px-3 pb-0.5 text-[11px] font-medium text-slate-400">
              Workspace
            </p>
          )}
          {COLLAPSIBLE_NAV_GROUPS.map((group) => {
            const visibleItems = group.items.filter(matchesItem);
            if (visibleItems.length === 0) return null;

            const hasActiveChild = visibleItems.some((item) => item.id === activeSection);
            const isOpen = Boolean(query) || Boolean(expandedGroups[group.id]);
            const groupAlertCount = visibleItems.reduce((sum, item) => sum + getItemCount(item), 0);

            if (isCompact) {
              return (
                <div key={group.id} className="space-y-1 pt-2 border-t border-slate-100">
                  {visibleItems.map(renderNavButton)}
                </div>
              );
            }

            return (
              <div key={group.id} className="space-y-0.5">
                <button
                  type="button"
                  onClick={() => toggleGroup(group.id)}
                  className={cn(
                    'w-full flex items-center justify-between gap-2 px-3 py-1.5 rounded-full text-left transition-colors',
                    hasActiveChild && !isOpen
                      ? 'bg-indigo-50/80 text-indigo-700 font-medium'
                      : 'text-slate-600 hover:bg-[#F4F6FB] hover:text-slate-900'
                  )}
                  aria-expanded={isOpen}
                >
                  <span className="flex items-center gap-2 min-w-0">
                    {isOpen ? (
                      <ChevronDown className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                    ) : (
                      <ChevronRight className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                    )}
                    <span className="text-[13px] font-medium truncate">{group.label}</span>
                  </span>
                  <span className="flex items-center gap-1.5 shrink-0">
                    {groupAlertCount > 0 && (
                      <span className="admin-tabular text-[11px] font-semibold px-1.5 py-0.2 rounded-full bg-indigo-100 text-indigo-700">
                        {groupAlertCount}
                      </span>
                    )}
                    <span className="admin-tabular text-[11px] text-slate-400">
                      {visibleItems.length}
                    </span>
                  </span>
                </button>

                {isOpen && (
                  <div className="pl-2 space-y-0.5 pt-0.5">
                    {visibleItems.map(renderNavButton)}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </nav>

      {/* Bottom Operations Pulse Spotlight + Admin Profile Footer */}
      <div className={cn('shrink-0 pt-2 pb-3.5 space-y-2.5 border-t border-slate-100', isCompact ? 'px-2' : 'px-3.5')}>
        {/* BoostUpGH Indigo Operations Pulse Card (mirrors reference bottom widget) */}
        {!isCompact && (
          <div className="rounded-[18px] bg-[#E3E8FF] p-3 border border-indigo-200/70">
            <div className="flex items-center justify-between gap-2 mb-2.5">
              <div className="flex items-center gap-2 min-w-0">
                <div className="w-7 h-7 rounded-full bg-slate-900 text-indigo-200 flex items-center justify-center shrink-0">
                  <Sparkles className="w-3.5 h-3.5" />
                </div>
                <div className="min-w-0">
                  <p className="text-xs font-semibold text-indigo-950 truncate leading-tight">
                    Operations Pulse
                  </p>
                  <p className="text-[11px] text-indigo-800/90 truncate leading-tight mt-0.5 admin-tabular">
                    Live · {activePaymentMethodsCount} gateway{activePaymentMethodsCount === 1 ? '' : 's'} active
                  </p>
                </div>
              </div>
              <span className="w-2.5 h-2.5 rounded-full bg-indigo-600 shrink-0 ring-4 ring-indigo-500/20" />
            </div>

            <button
              type="button"
              onClick={() => onSectionChange(reviewTargetSection)}
              className="w-full flex items-center justify-between px-3 py-1.5 rounded-full bg-white hover:bg-indigo-50/60 text-indigo-950 text-xs font-medium transition-colors shadow-[0_1px_2px_rgba(15,23,42,0.05)]"
            >
              <span className="admin-tabular truncate">
                {totalReviewItems > 0
                  ? `${totalReviewItems} item${totalReviewItems === 1 ? '' : 's'} need review`
                  : 'All queues clear'}
              </span>
              <ChevronRight className="w-3.5 h-3.5 text-indigo-600 shrink-0" />
            </button>
          </div>
        )}

        {/* Admin Profile Row */}
        {!isCompact ? (
          <div className="flex items-center gap-2.5 px-1.5 pt-0.5">
            <div className="w-9 h-9 rounded-full bg-[#EEF2FA] border border-slate-200/80 flex items-center justify-center text-xs font-semibold text-slate-700 shrink-0">
              {getInitials(user?.name, user?.email)}
            </div>
            <div className="min-w-0 flex-1">
              <p className="text-xs font-semibold text-slate-900 truncate leading-tight">
                {user?.name || 'Admin'}
              </p>
              <p className="text-[11px] text-slate-500 truncate leading-tight mt-0.5 admin-tabular">
                ₵{Number(user?.balance || 0).toFixed(2)} · Admin
              </p>
            </div>
            <button
              type="button"
              onClick={onLogout}
              title="Sign out"
              aria-label="Sign out"
              className="w-8 h-8 rounded-full flex items-center justify-center text-slate-400 hover:text-rose-600 hover:bg-rose-50 transition-colors shrink-0 focus:outline-none focus-visible:ring-2 focus-visible:ring-rose-500/40"
            >
              <LogOut className="w-4 h-4" />
            </button>
          </div>
        ) : (
          <button
            type="button"
            onClick={onLogout}
            title={`Sign out (${user?.name || 'Admin'})`}
            aria-label="Sign out"
            className="w-10 h-10 mx-auto rounded-full flex items-center justify-center text-slate-500 hover:text-rose-600 hover:bg-rose-50 transition-colors"
          >
            <LogOut className="w-4 h-4" />
          </button>
        )}
      </div>
    </div>
  );
});

AdminSidebar.displayName = 'AdminSidebar';

export default AdminSidebar;
