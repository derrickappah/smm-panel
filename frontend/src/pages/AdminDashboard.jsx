import React, { useState, useEffect, useMemo, useCallback, lazy, Suspense, memo } from 'react';
import { useNavigate, useLocation, useSearchParams } from 'react-router-dom';
import { Button } from '@/components/ui/button';
import { Tabs, TabsContent } from '@/components/ui/tabs';
import { Sheet, SheetContent, SheetTrigger } from '@/components/ui/sheet';
import SEO from '@/components/SEO';
import { Menu, RefreshCw, RefreshCcw, Search } from 'lucide-react';
import { toast } from 'sonner';
import { useReferralStats } from '@/hooks/useAdminReferrals';
import {
  usePaymentMethods,
  DEFAULT_PAYMENT_ORDER,
  isPaymentMethodEnabled,
} from '@/hooks/usePaymentMethods';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase } from '@/lib/supabase';
import { ADMIN_SECTION_MAP, ADMIN_SECTION_TITLES } from '@/components/admin/adminNavConfig';
import AdminSidebar from '@/components/admin/AdminSidebar';
import AdminTopBar from '@/components/admin/AdminTopBar';
import AdminCommandPalette from '@/components/admin/AdminCommandPalette';
import AdminSkeleton from '@/components/admin/AdminSkeleton';

// Lazy load all admin components
const AdminMarketing = lazy(() => import('@/pages/admin/AdminMarketing'));
const AdminStats = lazy(() => import('@/pages/admin/AdminStats'));
const AdminAnalytics = lazy(() => import('@/pages/admin/AdminAnalytics'));
const AdminUsers = lazy(() => import('@/pages/admin/AdminUsers'));
const AdminUserSearch = lazy(() => import('@/pages/admin/AdminUserSearch'));
const AdminBannedUsers = lazy(() => import('@/pages/admin/AdminBannedUsers'));
const AdminUserExport = lazy(() => import('@/pages/admin/AdminUserExport'));
const AdminActiveUsersExport = lazy(() => import('@/pages/admin/AdminActiveUsersExport'));
const AdminUserTransactionsSearch = lazy(() => import('@/pages/admin/AdminUserTransactionsSearch'));
const AdminOrders = lazy(() => import('@/pages/admin/AdminOrders'));
const AdminMandatoryVideoOrders = lazy(() => import('@/pages/admin/AdminMandatoryVideoOrders'));
const AdminApiOrders = lazy(() => import('@/pages/admin/AdminApiOrders'));
const AdminOrderSearch = lazy(() => import('@/pages/admin/AdminOrderSearch'));
const AdminServiceOrders = lazy(() => import('@/pages/admin/AdminServiceOrders'));
const AdminDeposits = lazy(() => import('@/pages/admin/AdminDeposits'));
const AdminHighDeposits = lazy(() => import('@/pages/admin/AdminHighDeposits'));
const AdminTransactions = lazy(() => import('@/pages/admin/AdminTransactions'));
const AdminServices = lazy(() => import('@/pages/admin/AdminServices'));
const AdminComboBuilder = lazy(() => import('@/pages/admin/AdminComboBuilder'));
const AdminPromotionPackages = lazy(() => import('@/pages/admin/AdminPromotionPackages'));
const AdminSupport = lazy(() => import('@/pages/admin/AdminSupport'));
const AdminSupportFollowUp = lazy(() => import('@/pages/admin/AdminSupportFollowUp'));
const AiSupportSettings = lazy(() => import('@/components/support/admin/AiSupportSettings'));
const AdminReferrals = lazy(() => import('@/pages/admin/AdminReferrals'));
const AdminSettings = lazy(() => import('@/pages/admin/AdminSettings'));
const AdminBalanceCheck = lazy(() => import('@/pages/admin/AdminBalanceCheck'));
const AdminActivityLogs = lazy(() => import('@/pages/admin/AdminActivityLogs'));
const AdminSMMCost = lazy(() => import('@/pages/admin/AdminSMMCost'));
const AdminSMMGen = lazy(() => import('@/pages/admin/AdminSMMGen'));
const AdminJBSMMPanel = lazy(() => import('@/pages/admin/AdminJBSMMPanel'));
const AdminWorldOfSMM = lazy(() => import('@/pages/admin/AdminWorldOfSMM'));
const AdminG1618 = lazy(() => import('@/pages/admin/AdminG1618'));
const AdminOldSMM = lazy(() => import('@/pages/admin/AdminOldSMM'));
const AdminApiOwner = lazy(() => import('@/pages/admin/AdminApiOwner'));
const AdminTiksta = lazy(() => import('@/pages/admin/AdminTiksta'));
const AdminSmmRaja = lazy(() => import('@/pages/admin/AdminSmmRaja'));
const AdminSmmTake = lazy(() => import('@/pages/admin/AdminSmmTake'));
const AdminQuickMedia = lazy(() => import('@/pages/admin/AdminQuickMedia'));
const AdminProviders = lazy(() => import('@/pages/admin/AdminProviders'));
const AdminMoolre = lazy(() => import('@/pages/admin/AdminMoolre'));
const AdminFAQ = lazy(() => import('@/pages/admin/AdminFAQ'));
const AdminTerms = lazy(() => import('@/pages/admin/AdminTerms'));
const AdminUpdates = lazy(() => import('@/pages/admin/AdminUpdates'));
const AdminVideoTutorials = lazy(() => import('@/pages/admin/AdminVideoTutorials'));
const AdminServiceNotifications = lazy(() => import('@/pages/admin/AdminServiceNotifications'));
const AdminRateCatcher = lazy(() => import('@/pages/admin/AdminRateCatcher'));
const AdminAudit = lazy(() => import('@/pages/admin/AdminAudit'));
const AdminEnvSettings = lazy(() => import('@/pages/admin/AdminEnvSettings'));
const AdminMonitoringDashboard = lazy(() => import('@/pages/admin/AdminMonitoringDashboard'));
const AdminTelegramCommentTasks = lazy(() => import('@/pages/admin/AdminTelegramCommentTasks'));
import AdminRewards from '@/pages/admin/AdminRewards';
import AdminRewardSettings from '@/pages/admin/AdminRewardSettings';
const AdminLifetimeRewards = lazy(() => import('@/pages/admin/AdminLifetimeRewards'));

// Loading fallback component styled in the bento system
const ComponentLoader = () => (
  <div className="admin-bento-card p-5 sm:p-6">
    <div className="space-y-4">
      <div className="h-7 bg-slate-200/70 rounded-full animate-pulse w-48" />
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        {[1, 2, 3, 4].map((i) => (
          <div key={i} className="h-24 bg-[#F4F6FB] rounded-[20px] animate-pulse" />
        ))}
      </div>
      <div className="h-56 bg-[#F4F6FB] rounded-[20px] animate-pulse" />
    </div>
  </div>
);

const AdminDashboard = memo(({ user, onLogout }) => {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const location = useLocation();

  // Get active section from URL pathname
  const activeSection = useMemo(() => {
    const path = location.pathname;
    if (path.startsWith('/admin/')) {
      const section = path.replace('/admin/', '').replace(/\/+$/, '');
      return ADMIN_SECTION_MAP[section] || 'dashboard';
    }
    return 'dashboard';
  }, [location.pathname]);

  const [searchParams, setSearchParams] = useSearchParams();

  // Compute local today string (YYYY-MM-DD)
  const todayStr = useMemo(() => {
    const now = new Date();
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  }, []);

  // Selected date from URL (?date=YYYY-MM-DD) or default to today
  const selectedDate = searchParams.get('date') || todayStr;

  // Convert selected date into local start-of-day and end-of-day ISO strings
  const { dateRangeStart, dateRangeEnd } = useMemo(() => {
    const parts = selectedDate.split('-');
    if (parts.length === 3) {
      const year = parseInt(parts[0], 10);
      const month = parseInt(parts[1], 10) - 1;
      const day = parseInt(parts[2], 10);
      const startOfDay = new Date(year, month, day, 0, 0, 0, 0);
      const endOfDay = new Date(year, month, day, 23, 59, 59, 999);
      return {
        dateRangeStart: startOfDay.toISOString(),
        dateRangeEnd: endOfDay.toISOString(),
      };
    }
    return { dateRangeStart: '', dateRangeEnd: '' };
  }, [selectedDate]);

  // Update URL search parameters when date changes
  const handleDateChange = useCallback((newDate) => {
    setSearchParams((prev) => {
      const nextParams = new URLSearchParams(prev);
      if (newDate === todayStr) {
        nextParams.delete('date');
      } else {
        nextParams.set('date', newDate);
      }
      return nextParams;
    }, { replace: true });
  }, [setSearchParams, todayStr]);

  const [refreshing, setRefreshing] = useState(false);
  const [balanceCheckResults, setBalanceCheckResults] = useState({});
  const [manuallyCrediting, setManuallyCrediting] = useState(null);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [commandPaletteOpen, setCommandPaletteOpen] = useState(false);

  // Reuse shared payment method settings cache (singleton Realtime channel)
  const { paymentMethodSettings: sharedPaymentMethods, isLoading: isLoadingSettings } = usePaymentMethods();
  const paymentMethodSettings = useMemo(() => ({
    paystack_enabled: sharedPaymentMethods?.paystack_enabled ?? false,
    manual_enabled: sharedPaymentMethods?.manual_enabled ?? false,
    hubtel_enabled: sharedPaymentMethods?.hubtel_enabled ?? false,
    korapay_ghs_enabled: sharedPaymentMethods?.korapay_ghs_enabled ?? false,
    korapay_ngn_enabled: sharedPaymentMethods?.korapay_ngn_enabled ?? false,
    moolre_enabled: sharedPaymentMethods?.moolre_enabled ?? false,
    moolre_web_enabled: sharedPaymentMethods?.moolre_web_enabled ?? false,
    expresspay_enabled: sharedPaymentMethods?.expresspay_enabled ?? false,
    bachs_enabled: sharedPaymentMethods?.bachs_enabled ?? false,
  }), [sharedPaymentMethods]);

  const activePaymentMethodsCount = useMemo(() => (
    DEFAULT_PAYMENT_ORDER.filter((method) => isPaymentMethodEnabled(method, paymentMethodSettings)).length
  ), [paymentMethodSettings]);

  const { data: referralStats = { total_referrals: 0, pending_bonuses: 0 } } = useReferralStats({
    enabled: activeSection === 'dashboard',
  });

  // Passively subscribe to cached profit risks & provider balances (zero extra network requests)
  const { data: cachedProfitRisks } = useQuery({
    queryKey: ['admin', 'profit-risks'],
    queryFn: () => null,
    enabled: false,
  });

  const { data: cachedProviderBalances } = useQuery({
    queryKey: ['admin', 'provider-balances'],
    queryFn: () => null,
    enabled: false,
  });

  // Memoized section change handler - uses URL navigation
  const handleSectionChange = useCallback((section) => {
    navigate(`/admin/${section}`);
    setMobileNavOpen(false);
  }, [navigate]);

  const handleNavigateUserDashboard = useCallback(() => {
    setMobileNavOpen(false);
    navigate('/dashboard');
  }, [navigate]);

  // Balance check result function
  const getBalanceCheckResult = useCallback((transaction) => {
    if (!transaction || !transaction.id) return null;
    return balanceCheckResults[transaction.id] || null;
  }, [balanceCheckResults]);

  // Manual credit handler
  const handleManualCredit = useCallback(async (transaction) => {
    if (!transaction || !transaction.user_id) return;

    setManuallyCrediting(transaction.id);
    try {
      const { data: profile, error: profileError } = await supabase
        .from('profiles')
        .select('balance')
        .eq('id', transaction.user_id)
        .single();

      if (profileError) throw profileError;

      const currentBalance = parseFloat(profile.balance) || 0;
      const creditAmount = parseFloat(transaction.amount) || 0;
      const newBalance = currentBalance + creditAmount;

      const { error: updateError } = await supabase
        .from('profiles')
        .update({ balance: newBalance })
        .eq('id', transaction.user_id);

      if (updateError) throw updateError;

      const { createManualAdjustmentTransaction } = await import('@/lib/transactionHelpers');
      await createManualAdjustmentTransaction(
        transaction.user_id,
        creditAmount,
        user?.id || null,
        `Manual balance credit for deposit transaction ${transaction.id}`
      );

      setBalanceCheckResults((prev) => ({
        ...prev,
        [transaction.id]: 'updated',
      }));

      queryClient.invalidateQueries({ queryKey: ['admin', 'transactions'] });
      queryClient.invalidateQueries({ queryKey: ['admin', 'users'] });
      queryClient.invalidateQueries({ queryKey: ['admin', 'stats'] });
    } catch (error) {
      console.error('Error crediting balance:', error);
    } finally {
      setManuallyCrediting(null);
    }
  }, [queryClient, user]);

  // Refresh handler
  const handleRefresh = useCallback(async () => {
    setRefreshing(true);
    try {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['admin'] }),
        queryClient.refetchQueries({ queryKey: ['admin'] }),
      ]);
    } catch (error) {
      console.error('Error refreshing:', error);
    } finally {
      setRefreshing(false);
    }
  }, [queryClient]);

  // Manual order status sync handler
  const [syncingOrders, setSyncingOrders] = useState(false);
  const handleManualSyncOrders = useCallback(async () => {
    if (syncingOrders) return;
    setSyncingOrders(true);
    const toastId = toast.loading('Syncing order statuses with providers...');
    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session?.access_token) {
        toast.error('Session expired. Please log in again.', { id: toastId });
        return;
      }

      const response = await fetch('/api/cron/sync-orders', {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${session.access_token}`,
          'Content-Type': 'application/json',
        },
      });

      const data = await response.json().catch(() => ({}));
      if (!response.ok || !data.success) {
        throw new Error(data.error || data.message || `Sync failed (${response.status})`);
      }

      const s = data.summary || data;
      const checked = s.checked || 0;
      const completed = s.completed || 0;
      const refunded = s.refunded || 0;
      const partial = s.partial || 0;

      toast.success(
        `Synced ${checked.toLocaleString()} orders: ${completed.toLocaleString()} completed, ${refunded.toLocaleString()} refunded, ${partial.toLocaleString()} partial`,
        { id: toastId, duration: 6000 }
      );

      await handleRefresh();
    } catch (error) {
      console.error('Manual order sync error:', error);
      toast.error(error.message || 'Failed to sync orders', { id: toastId });
    } finally {
      setSyncingOrders(false);
    }
  }, [syncingOrders, handleRefresh]);

  // Lightweight HEAD count queries for unread user support messages & pending deposits
  const { data: stats = {}, isLoading: isLoadingStats } = useQuery({
    queryKey: ['admin', 'stats', 'conversations'],
    queryFn: async () => {
      const [unreadMessagesResult, depositsResult] = await Promise.all([
        supabase
          .from('messages')
          .select('id', { count: 'exact', head: true })
          .is('read_at', null)
          .eq('sender_role', 'user'),
        supabase
          .from('transactions')
          .select('id', { count: 'exact', head: true })
          .eq('type', 'deposit')
          .eq('status', 'pending'),
      ]);

      return {
        open_tickets: unreadMessagesResult.count || 0,
        pending_deposits: depositsResult.count || 0,
      };
    },
    staleTime: 15 * 1000,
    refetchInterval: 30 * 1000,
    gcTime: 5 * 60 * 1000,
  });

  // Sync unread support message count in real time across all admins
  useEffect(() => {
    let debounceTimer = null;
    const scheduleRefresh = () => {
      if (debounceTimer) clearTimeout(debounceTimer);
      debounceTimer = setTimeout(() => {
        queryClient.invalidateQueries({ queryKey: ['admin', 'stats', 'conversations'] });
      }, 300);
    };

    const channel = supabase
      .channel('admin-unread-messages-sync')
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'messages',
        },
        (payload) => {
          const msg = payload.new || payload.old;
          if (!msg || msg.sender_role === 'user') {
            scheduleRefresh();
          }
        }
      )
      .subscribe();

    return () => {
      if (debounceTimer) clearTimeout(debounceTimer);
      supabase.removeChannel(channel);
    };
  }, [queryClient]);

  const liveCounts = useMemo(() => ({
    open_tickets: stats.open_tickets || 0,
    pending_deposits: stats.pending_deposits || 0,
    profit_risks: typeof cachedProfitRisks === 'number' ? cachedProfitRisks : 0,
    low_balance_providers: cachedProviderBalances?.totals?.lowBalanceCount || 0,
  }), [stats.open_tickets, stats.pending_deposits, cachedProfitRisks, cachedProviderBalances]);

  // Show skeleton loader while initial data is loading
  if (isLoadingSettings || isLoadingStats) {
    return (
      <>
        <SEO
          title="Admin Dashboard"
          description="Manage users, orders, services, and platform settings"
        />
        <AdminSkeleton />
      </>
    );
  }

  return (
    <>
      <SEO
        title="Admin Dashboard"
        description="Manage users, orders, services, and platform settings"
      />
      <div className="admin-shell min-h-screen overflow-x-clip">
        {/* Sticky Mobile Header */}
        <div className="sticky top-0 z-40 lg:hidden bg-[#EDF1F8]/95 backdrop-blur-md border-b border-slate-200/70">
          <div className="flex items-center justify-between gap-2 px-3 py-2.5">
            <div className="flex items-center gap-2 min-w-0">
              <Sheet open={mobileNavOpen} onOpenChange={setMobileNavOpen}>
                <SheetTrigger asChild>
                  <Button
                    variant="ghost"
                    size="icon"
                    className="h-11 w-11 rounded-full bg-white border border-slate-200/80 text-slate-800 shrink-0 shadow-[0_1px_2px_rgba(15,23,42,0.04)]"
                    aria-label="Open admin navigation"
                  >
                    <Menu className="h-5 w-5" />
                  </Button>
                </SheetTrigger>
                <SheetContent side="left" className="w-[300px] p-0 border-r border-slate-200/80">
                  <AdminSidebar
                    activeSection={activeSection}
                    onSectionChange={handleSectionChange}
                    onNavigateUserDashboard={handleNavigateUserDashboard}
                    user={user}
                    onLogout={onLogout}
                    counts={liveCounts}
                    activePaymentMethodsCount={activePaymentMethodsCount}
                    isMobile
                  />
                </SheetContent>
              </Sheet>
              <h1 className="text-base font-semibold tracking-tight text-slate-900 truncate">
                {ADMIN_SECTION_TITLES[activeSection] || 'Admin'}
              </h1>
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              {liveCounts.pending_deposits > 0 && (
                <button
                  type="button"
                  onClick={() => handleSectionChange('deposits')}
                  className="admin-tabular bg-amber-100 text-amber-900 border border-amber-200/80 text-xs font-medium px-2.5 py-1 rounded-full"
                >
                  {liveCounts.pending_deposits} Pending
                </button>
              )}
              {liveCounts.open_tickets > 0 && (
                <button
                  type="button"
                  onClick={() => handleSectionChange('support')}
                  className="admin-tabular bg-indigo-100 text-indigo-800 border border-indigo-200/80 text-xs font-medium px-2.5 py-1 rounded-full"
                >
                  {liveCounts.open_tickets} Tickets
                </button>
              )}
              <Button
                type="button"
                onClick={() => setCommandPaletteOpen(true)}
                variant="outline"
                size="icon"
                className="h-11 w-11 rounded-full bg-white border-slate-200/80 text-slate-700"
                aria-label="Quick search"
              >
                <Search className="h-4 w-4" />
              </Button>
              <Button
                type="button"
                onClick={handleManualSyncOrders}
                disabled={syncingOrders}
                variant="outline"
                size="icon"
                className="h-11 w-11 rounded-full bg-white border-slate-200/80 text-slate-700"
                title="Sync orders from providers"
                aria-label="Sync orders from providers"
              >
                <RefreshCcw className={`h-4 w-4 ${syncingOrders ? 'animate-spin text-indigo-600' : ''}`} />
              </Button>
              <Button
                type="button"
                onClick={handleRefresh}
                disabled={refreshing}
                variant="outline"
                size="icon"
                className="h-11 w-11 rounded-full bg-white border-slate-200/80 text-slate-700"
                aria-label="Refresh admin data"
              >
                <RefreshCw className={`h-4 w-4 ${refreshing ? 'animate-spin text-indigo-600' : ''}`} />
              </Button>
            </div>
          </div>
        </div>

        {/* Detached Floating Desktop Sidebar — Fixed Top to Bottom */}
        <aside
          className={`hidden lg:block fixed top-5 bottom-5 left-5 transition-[width] duration-200 ease-out z-30 ${
            sidebarCollapsed ? 'w-[72px]' : 'w-[260px]'
          }`}
        >
          <AdminSidebar
            activeSection={activeSection}
            onSectionChange={handleSectionChange}
            onNavigateUserDashboard={handleNavigateUserDashboard}
            user={user}
            onLogout={onLogout}
            collapsed={sidebarCollapsed}
            onToggleCollapse={() => setSidebarCollapsed((prev) => !prev)}
            counts={liveCounts}
            activePaymentMethodsCount={activePaymentMethodsCount}
          />
        </aside>

        {/* Main Floating Bento Workspace Frame */}
        <div
          className={`p-3 sm:p-4 lg:p-5 transition-[padding-left] duration-200 ease-out ${
            sidebarCollapsed ? 'lg:pl-[112px]' : 'lg:pl-[300px]'
          }`}
        >
          <div className="max-w-[1440px] mx-auto w-full flex flex-col gap-4">
              <AdminTopBar
                user={user}
                activeSection={activeSection}
                onSectionChange={handleSectionChange}
                onOpenCommandPalette={() => setCommandPaletteOpen(true)}
                onRefresh={handleRefresh}
                refreshing={refreshing}
                onSyncOrders={handleManualSyncOrders}
                syncingOrders={syncingOrders}
                selectedDate={selectedDate}
                todayDate={todayStr}
                onDateChange={handleDateChange}
                alerts={liveCounts}
              />

              {/* Section Content Area */}
              <Tabs
                value={activeSection}
                onValueChange={(value) => {
                  navigate(`/admin/${value}`);
                }}
                className="flex-1 min-w-0 w-full"
              >
                <div className="w-full admin-subpage-scope">
                  {/* Dashboard Section */}
                  <TabsContent value="dashboard" className="mt-0">
                    <Suspense fallback={<ComponentLoader />}>
                      <AdminStats
                        selectedDate={selectedDate}
                        todayDate={todayStr}
                        onDateChange={handleDateChange}
                        onRefresh={handleRefresh}
                        isRefreshing={refreshing}
                        dateRangeStart={dateRangeStart}
                        dateRangeEnd={dateRangeEnd}
                        referralStats={referralStats}
                        getBalanceCheckResult={getBalanceCheckResult}
                        onSectionChange={handleSectionChange}
                        paymentMethodSettings={paymentMethodSettings}
                        unreadTicketsCount={liveCounts.open_tickets}
                        hideDesktopDateSelector
                      />
                    </Suspense>
                  </TabsContent>

                  {/* Analytics Section */}
                  <TabsContent value="analytics" className="mt-0 w-full max-w-full">
                    <Suspense fallback={<ComponentLoader />}>
                      <AdminAnalytics />
                    </Suspense>
                  </TabsContent>

                  {/* Marketing & SMS Targeting Section */}
                  <TabsContent value="marketing" className="mt-0 w-full max-w-full">
                    <Suspense fallback={<ComponentLoader />}>
                      <AdminMarketing />
                    </Suspense>
                  </TabsContent>

                  {/* Deposits Section */}
                  <TabsContent value="deposits" className="mt-0 w-full max-w-full">
                    <Suspense fallback={<ComponentLoader />}>
                      <AdminDeposits onRefresh={handleRefresh} refreshing={refreshing} />
                    </Suspense>
                  </TabsContent>

                  {/* High Deposits (>200 GHS) Section */}
                  <TabsContent value="high-deposits" className="mt-0 w-full max-w-full">
                    <Suspense fallback={<ComponentLoader />}>
                      <AdminHighDeposits onRefresh={handleRefresh} refreshing={refreshing} />
                    </Suspense>
                  </TabsContent>

                  {/* Orders Section */}
                  <TabsContent value="orders" className="mt-0 w-full max-w-full">
                    <Suspense fallback={<ComponentLoader />}>
                      <AdminOrders onRefresh={handleRefresh} refreshing={refreshing} />
                    </Suspense>
                  </TabsContent>

                  {/* Mandatory Video Service Orders Section */}
                  <TabsContent value="mandatory-video-orders" className="mt-0 w-full max-w-full">
                    <Suspense fallback={<ComponentLoader />}>
                      <AdminMandatoryVideoOrders onRefresh={handleRefresh} refreshing={refreshing} />
                    </Suspense>
                  </TabsContent>

                  {/* API Orders Section */}
                  <TabsContent value="api-orders" className="mt-0 w-full max-w-full">
                    <Suspense fallback={<ComponentLoader />}>
                      <AdminApiOrders onRefresh={handleRefresh} />
                    </Suspense>
                  </TabsContent>

                  {/* Order Search Section */}
                  <TabsContent value="order-search" className="mt-0 w-full max-w-full">
                    <Suspense fallback={<ComponentLoader />}>
                      <AdminOrderSearch refreshing={refreshing} />
                    </Suspense>
                  </TabsContent>

                  {/* Payment Methods Section */}
                  <TabsContent value="payment-methods" className="mt-0">
                    <Suspense fallback={<ComponentLoader />}>
                      <AdminSettings section="payment-methods" />
                    </Suspense>
                  </TabsContent>

                  {/* Site Settings Section */}
                  <TabsContent value="site-settings" className="mt-0">
                    <Suspense fallback={<ComponentLoader />}>
                      <AdminSettings section="site-settings" />
                    </Suspense>
                  </TabsContent>

                  {/* Services Section */}
                  <TabsContent value="services" className="mt-0 w-full max-w-full">
                    <Suspense fallback={<ComponentLoader />}>
                      <AdminServices />
                    </Suspense>
                  </TabsContent>

                  {/* Telegram Tasks Section */}
                  <TabsContent value="telegram-tasks" className="mt-0 w-full max-w-full">
                    <Suspense fallback={<ComponentLoader />}>
                      <AdminTelegramCommentTasks />
                    </Suspense>
                  </TabsContent>

                  {/* Service Orders Section */}
                  <TabsContent value="service-orders" className="mt-0 w-full max-w-full">
                    <Suspense fallback={<ComponentLoader />}>
                      <AdminServiceOrders />
                    </Suspense>
                  </TabsContent>

                  {/* Combo Service Builder Section */}
                  <TabsContent value="combo-builder" className="mt-0 w-full max-w-full">
                    <Suspense fallback={<ComponentLoader />}>
                      <AdminComboBuilder />
                    </Suspense>
                  </TabsContent>

                  {/* Promotion Packages Section */}
                  <TabsContent value="promotion-packages" className="mt-0">
                    <Suspense fallback={<ComponentLoader />}>
                      <AdminPromotionPackages />
                    </Suspense>
                  </TabsContent>

                  {/* Users Section */}
                  <TabsContent value="users" className="mt-0 w-full max-w-full">
                    <Suspense fallback={<ComponentLoader />}>
                      <AdminUsers onRefresh={handleRefresh} refreshing={refreshing} />
                    </Suspense>
                  </TabsContent>

                  {/* User Search Section */}
                  <TabsContent value="user-search" className="mt-0 w-full max-w-full">
                    <Suspense fallback={<ComponentLoader />}>
                      <AdminUserSearch />
                    </Suspense>
                  </TabsContent>

                  {/* Banned Users Section */}
                  <TabsContent value="banned-users" className="mt-0 w-full max-w-full">
                    <Suspense fallback={<ComponentLoader />}>
                      <AdminBannedUsers />
                    </Suspense>
                  </TabsContent>

                  {/* Export Users Section */}
                  <TabsContent value="export-users" className="mt-0 w-full max-w-full">
                    <Suspense fallback={<ComponentLoader />}>
                      <AdminUserExport />
                    </Suspense>
                  </TabsContent>

                  {/* Export Active Users Section */}
                  <TabsContent value="active-users-export" className="mt-0 w-full max-w-full">
                    <Suspense fallback={<ComponentLoader />}>
                      <AdminActiveUsersExport />
                    </Suspense>
                  </TabsContent>

                  {/* User Transactions & Timeline Search Section */}
                  <TabsContent value="user-transactions-search" className="mt-0 w-full max-w-full">
                    <Suspense fallback={<ComponentLoader />}>
                      <AdminUserTransactionsSearch />
                    </Suspense>
                  </TabsContent>

                  {/* Transactions Section */}
                  <TabsContent value="transactions" className="mt-0 w-full max-w-full">
                    <Suspense fallback={<ComponentLoader />}>
                      <AdminTransactions
                        onRefresh={handleRefresh}
                        refreshing={refreshing}
                        getBalanceCheckResult={getBalanceCheckResult}
                        onManualCredit={handleManualCredit}
                        manuallyCrediting={manuallyCrediting}
                      />
                    </Suspense>
                  </TabsContent>

                  {/* Support Section */}
                  <TabsContent value="support" className="mt-0 w-full max-w-full">
                    <Suspense fallback={<ComponentLoader />}>
                      <AdminSupport />
                    </Suspense>
                  </TabsContent>

                  {/* Escalated Chats Section */}
                  <TabsContent value="escalated-chats" className="mt-0 w-full max-w-full">
                    <Suspense fallback={<ComponentLoader />}>
                      <AdminSupport defaultStatusFilter="escalated" />
                    </Suspense>
                  </TabsContent>

                  {/* Support Follow-Up Queue Section */}
                  <TabsContent value="support-followup" className="mt-0 w-full max-w-full">
                    <Suspense fallback={<ComponentLoader />}>
                      <AdminSupportFollowUp />
                    </Suspense>
                  </TabsContent>

                  {/* AI Support Settings Section */}
                  <TabsContent value="ai-support-settings" className="mt-0 w-full max-w-full">
                    <Suspense fallback={<ComponentLoader />}>
                      <AiSupportSettings />
                    </Suspense>
                  </TabsContent>

                  {/* Balance Section */}
                  <TabsContent value="balance" className="mt-0 w-full max-w-full">
                    <Suspense fallback={<ComponentLoader />}>
                      <AdminBalanceCheck />
                    </Suspense>
                  </TabsContent>

                  {/* Referrals Section */}
                  <TabsContent value="referrals" className="mt-0">
                    <Suspense fallback={<ComponentLoader />}>
                      <AdminReferrals />
                    </Suspense>
                  </TabsContent>

                  {/* SMMCost Section */}
                  <TabsContent value="smmcost" className="mt-0">
                    <Suspense fallback={<ComponentLoader />}>
                      <AdminSMMCost />
                    </Suspense>
                  </TabsContent>

                  {/* SMMGen Section */}
                  <TabsContent value="smmgen" className="mt-0">
                    <Suspense fallback={<ComponentLoader />}>
                      <AdminSMMGen />
                    </Suspense>
                  </TabsContent>

                  {/* JB SMM Panel Section */}
                  <TabsContent value="jbsmmpanel" className="mt-0">
                    <Suspense fallback={<ComponentLoader />}>
                      <AdminJBSMMPanel />
                    </Suspense>
                  </TabsContent>

                  {/* World of SMM Section */}
                  <TabsContent value="worldofsmm" className="mt-0">
                    <Suspense fallback={<ComponentLoader />}>
                      <AdminWorldOfSMM />
                    </Suspense>
                  </TabsContent>

                  {/* G1618 Section */}
                  <TabsContent value="g1618" className="mt-0">
                    <Suspense fallback={<ComponentLoader />}>
                      <AdminG1618 />
                    </Suspense>
                  </TabsContent>

                  {/* OldSMM Section */}
                  <TabsContent value="oldsmm" className="mt-0">
                    <Suspense fallback={<ComponentLoader />}>
                      <AdminOldSMM />
                    </Suspense>
                  </TabsContent>

                  {/* ApiOwner Section */}
                  <TabsContent value="apiowner" className="mt-0">
                    <Suspense fallback={<ComponentLoader />}>
                      <AdminApiOwner />
                    </Suspense>
                  </TabsContent>

                  {/* Tiksta Section */}
                  <TabsContent value="tiksta" className="mt-0">
                    <Suspense fallback={<ComponentLoader />}>
                      <AdminTiksta />
                    </Suspense>
                  </TabsContent>

                  {/* SMM Raja Section */}
                  <TabsContent value="smmraja" className="mt-0">
                    <Suspense fallback={<ComponentLoader />}>
                      <AdminSmmRaja />
                    </Suspense>
                  </TabsContent>

                  {/* SMM Take Section */}
                  <TabsContent value="smmtake" className="mt-0">
                    <Suspense fallback={<ComponentLoader />}>
                      <AdminSmmTake />
                    </Suspense>
                  </TabsContent>

                  {/* QuickMedia Section */}
                  <TabsContent value="quickmedia" className="mt-0">
                    <Suspense fallback={<ComponentLoader />}>
                      <AdminQuickMedia />
                    </Suspense>
                  </TabsContent>

                  {/* Custom SMM Providers Section */}
                  <TabsContent value="providers" className="mt-0 w-full max-w-full">
                    <Suspense fallback={<ComponentLoader />}>
                      <AdminProviders />
                    </Suspense>
                  </TabsContent>

                  {/* Moolre Section */}
                  <TabsContent value="moolre" className="mt-0 w-full max-w-full">
                    <Suspense fallback={<ComponentLoader />}>
                      <AdminMoolre />
                    </Suspense>
                  </TabsContent>

                  {/* Activity Logs Section */}
                  <TabsContent value="activity-logs" className="mt-0 w-full max-w-full">
                    <Suspense fallback={<ComponentLoader />}>
                      <AdminActivityLogs onRefresh={handleRefresh} refreshing={refreshing} />
                    </Suspense>
                  </TabsContent>

                  {/* FAQ Section */}
                  <TabsContent value="faq" className="mt-0 w-full max-w-full">
                    <Suspense fallback={<ComponentLoader />}>
                      <AdminFAQ />
                    </Suspense>
                  </TabsContent>

                  {/* Notifications Section */}
                  <TabsContent value="notifications" className="mt-0 w-full max-w-full">
                    <Suspense fallback={<ComponentLoader />}>
                      <AdminServiceNotifications />
                    </Suspense>
                  </TabsContent>

                  {/* Terms & Conditions Section */}
                  <TabsContent value="terms" className="mt-0 w-full max-w-full">
                    <Suspense fallback={<ComponentLoader />}>
                      <AdminTerms />
                    </Suspense>
                  </TabsContent>

                  {/* Updates Section */}
                  <TabsContent value="updates" className="mt-0 w-full max-w-full">
                    <Suspense fallback={<ComponentLoader />}>
                      <AdminUpdates />
                    </Suspense>
                  </TabsContent>

                  {/* Rate Catcher Section */}
                  <TabsContent value="rate-catcher" className="mt-0 w-full max-w-full">
                    <Suspense fallback={<ComponentLoader />}>
                      <AdminRateCatcher />
                    </Suspense>
                  </TabsContent>

                  {/* Video Tutorials Section */}
                  <TabsContent value="video-tutorials" className="mt-0 w-full max-w-full">
                    <Suspense fallback={<ComponentLoader />}>
                      <AdminVideoTutorials />
                    </Suspense>
                  </TabsContent>

                  {/* Rewards Section */}
                  <TabsContent value="rewards" className="mt-0 w-full max-w-full">
                    <Suspense fallback={<ComponentLoader />}>
                      <AdminRewards />
                    </Suspense>
                  </TabsContent>

                  {/* Reward Settings Section */}
                  <TabsContent value="rewards-settings" className="mt-0 w-full max-w-full">
                    <Suspense fallback={<ComponentLoader />}>
                      <AdminRewardSettings />
                    </Suspense>
                  </TabsContent>

                  {/* Lifetime Deposit Rewards Section */}
                  <TabsContent value="lifetime-rewards" className="mt-0 w-full max-w-full">
                    <Suspense fallback={<ComponentLoader />}>
                      <AdminLifetimeRewards />
                    </Suspense>
                  </TabsContent>

                  {/* Security & Balance Audit Section */}
                  <TabsContent value="audit" className="mt-0 w-full max-w-full">
                    <Suspense fallback={<ComponentLoader />}>
                      <AdminAudit onRefresh={handleRefresh} refreshing={refreshing} />
                    </Suspense>
                  </TabsContent>

                  {/* System Configuration & Environment Variables Section */}
                  <TabsContent value="env-settings" className="mt-0 w-full max-w-full">
                    <Suspense fallback={<ComponentLoader />}>
                      <AdminEnvSettings />
                    </Suspense>
                  </TabsContent>

                  {/* Production Health & System Monitor Section */}
                  <TabsContent value="monitoring" className="mt-0 w-full max-w-full">
                    <Suspense fallback={<ComponentLoader />}>
                      <AdminMonitoringDashboard user={user} onLogout={onLogout} />
                    </Suspense>
                  </TabsContent>
                </div>
              </Tabs>
            </div>
        </div>

        {/* Global ⌘K Command Palette */}
        <AdminCommandPalette
          open={commandPaletteOpen}
          onOpenChange={setCommandPaletteOpen}
          onSectionChange={handleSectionChange}
          onRefresh={handleRefresh}
          onNavigateUserDashboard={handleNavigateUserDashboard}
        />
      </div>
    </>
  );
});

AdminDashboard.displayName = 'AdminDashboard';

export default AdminDashboard;
