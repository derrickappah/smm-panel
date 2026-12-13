import React, { useState, useMemo, useCallback, useEffect, lazy, Suspense, memo } from 'react';
import { useNavigate, useLocation, useSearchParams } from 'react-router-dom';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Sheet, SheetContent, SheetTrigger, SheetClose } from '@/components/ui/sheet';
import SEO from '@/components/SEO';
import {
  Users, ShoppingCart, DollarSign, Package, Wallet, Receipt,
  MessageSquare, UserPlus, RefreshCw, BarChart3, Menu, X, LayoutDashboard, Tag,
  ChevronLeft, ChevronRight, FileText, Server, HelpCircle, CreditCard, Scale, Bell, Video, PlayCircle,
  Gift, Settings, Layers, Search, Download, ShieldAlert, ShieldCheck, Sliders, Clock,
  TrendingUp, Activity, Target, PackageSearch, Send, Code
} from 'lucide-react';
import { useReferralStats } from '@/hooks/useAdminReferrals';
import { usePaymentMethods } from '@/hooks/usePaymentMethods';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase } from '@/lib/supabase';

// Lazy load all admin components
const AdminMarketing = lazy(() => import('@/pages/admin/AdminMarketing'));
const AdminStats = lazy(() => import('@/pages/admin/AdminStats'));
const AdminAnalytics = lazy(() => import('@/pages/admin/AdminAnalytics'));
const AdminUsers = lazy(() => import('@/pages/admin/AdminUsers'));
const AdminUserSearch = lazy(() => import('@/pages/admin/AdminUserSearch'));
const AdminBannedUsers = lazy(() => import('@/pages/admin/AdminBannedUsers'));
const AdminUserExport = lazy(() => import('@/pages/admin/AdminUserExport'));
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

// Loading fallback component
const ComponentLoader = () => (
  <div className="bg-white border border-gray-200 rounded-lg p-4 sm:p-6 shadow-sm">
    <div className="space-y-4">
      <div className="h-8 bg-gray-200 rounded animate-pulse w-1/3"></div>
      <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-4">
        {[1, 2, 3, 4, 5, 6].map((i) => (
          <div key={i} className="h-24 bg-gray-200 rounded animate-pulse"></div>
        ))}
      </div>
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
      const section = path.replace('/admin/', '');
      // Map URL paths to section IDs
      const sectionMap = {
        'dashboard': 'dashboard',
        'analytics': 'analytics',
        'marketing': 'marketing',
        'deposits': 'deposits',
        'high-deposits': 'high-deposits',
        'deposits/high': 'high-deposits',
        'orders': 'orders',
        'mandatory-video-orders': 'mandatory-video-orders',
        'video-orders': 'mandatory-video-orders',
        'orders/video': 'mandatory-video-orders',
        'api-orders': 'api-orders',
        'orders/api': 'api-orders',
        'order-search': 'order-search',
        'orders/search': 'order-search',
        'services': 'services',
        'service-orders': 'service-orders',
        'services/orders': 'service-orders',
        'combo-builder': 'combo-builder',
        'promotion-packages': 'promotion-packages',
        'payment-methods': 'payment-methods',
        'site-settings': 'site-settings',
        'users': 'users',
        'user-search': 'user-search',
        'users/search': 'user-search',
        'banned-users': 'banned-users',
        'users/banned': 'banned-users',
        'export-users': 'export-users',
        'users/export': 'export-users',
        'user-transactions-search': 'user-transactions-search',
        'transactions/search': 'user-transactions-search',
        'user-transactions': 'user-transactions-search',
        'transactions': 'transactions',
        'support': 'support',
        'balance': 'balance',
        'referrals': 'referrals',
        'activity-logs': 'activity-logs',
        'smmcost': 'smmcost',
        'smmgen': 'smmgen',
        'jbsmmpanel': 'jbsmmpanel',
        'jbsmmpanel': 'jbsmmpanel',
        'worldofsmm': 'worldofsmm',
        'g1618': 'g1618',
        'oldsmm': 'oldsmm',
        'apiowner': 'apiowner',
        'tiksta': 'tiksta',
        'smmraja': 'smmraja',
        'smmtake': 'smmtake',
        'quickmedia': 'quickmedia',
        'providers': 'providers',
        'smm-providers': 'providers',
        'moolre': 'moolre',
        'faq': 'faq',
        'terms': 'terms',
        'updates': 'updates',
        'video-tutorials': 'video-tutorials',
        'notifications': 'notifications',
        'rewards': 'rewards',
        'rewards-settings': 'rewards-settings',
        'rate-catcher': 'rate-catcher',
        'audit': 'audit',
        'env-settings': 'env-settings',
        'system-config': 'env-settings',
        'environment': 'env-settings',
        'monitoring': 'monitoring',
        'system-monitor': 'monitoring',
        'telegram-tasks': 'telegram-tasks'
      };
      return sectionMap[section] || 'dashboard';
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
        dateRangeEnd: endOfDay.toISOString()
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

  // Reuse shared payment method settings cache (singleton Realtime channel)
  const { data: sharedPaymentMethods, isLoading: isLoadingSettings } = usePaymentMethods();
  const paymentMethodSettings = useMemo(() => ({
    paystack_enabled: sharedPaymentMethods?.paystack_enabled ?? false,
    manual_enabled: sharedPaymentMethods?.manual_enabled ?? false,
    hubtel_enabled: sharedPaymentMethods?.hubtel_enabled ?? false,
    korapay_enabled: sharedPaymentMethods?.korapay_enabled ?? false,
    moolre_enabled: sharedPaymentMethods?.moolre_enabled ?? false,
    moolre_web_enabled: sharedPaymentMethods?.moolre_web_enabled ?? false
  }), [sharedPaymentMethods]);

  const { data: referralStats = { total_referrals: 0, pending_bonuses: 0 } } = useReferralStats({
    enabled: activeSection === 'dashboard'
  });

  // Note: The heavy fetchAll hooks for orders/deposits/transactions have been removed.
  // AdminStats now gets its data directly from the get_admin_dashboard_stats() RPC.

  // Memoized section change handler - now uses URL navigation
  const handleSectionChange = useCallback((section) => {
    navigate(`/admin/${section}`);
    setMobileNavOpen(false); // Close mobile nav when section changes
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
      // Get user's current balance
      const { data: profile, error: profileError } = await supabase
        .from('profiles')
        .select('balance')
        .eq('id', transaction.user_id)
        .single();

      if (profileError) throw profileError;

      const currentBalance = parseFloat(profile.balance) || 0;
      const creditAmount = parseFloat(transaction.amount) || 0;
      const newBalance = currentBalance + creditAmount;

      // Update user balance
      const { error: updateError } = await supabase
        .from('profiles')
        .update({ balance: newBalance })
        .eq('id', transaction.user_id);

      if (updateError) throw updateError;

      // Create transaction record for manual adjustment
      const { createManualAdjustmentTransaction } = await import('@/lib/transactionHelpers');
      await createManualAdjustmentTransaction(
        transaction.user_id,
        creditAmount,
        user?.id || null,
        `Manual balance credit for deposit transaction ${transaction.id}`
      );

      // Mark transaction as balance updated
      setBalanceCheckResults(prev => ({
        ...prev,
        [transaction.id]: 'updated'
      }));

      // Invalidate queries to refresh data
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
        queryClient.refetchQueries({ queryKey: ['admin'] })
      ]);
    } catch (error) {
      console.error('Error refreshing:', error);
    } finally {
      setRefreshing(false);
    }
  }, [queryClient]);

  // Get stats for pending tickets badge and pending deposits (using lightweight HEAD count queries)
  const { data: stats = {}, isLoading: isLoadingStats } = useQuery({
    queryKey: ['admin', 'stats', 'conversations'],
    queryFn: async () => {
      const [pendingTicketsResult, depositsResult] = await Promise.all([
        supabase
          .from('tickets')
          .select('id', { count: 'exact', head: true })
          .eq('status', 'Pending'),
        supabase
          .from('transactions')
          .select('id', { count: 'exact', head: true })
          .eq('type', 'deposit')
          .eq('status', 'pending')
      ]);

      return {
        open_tickets: pendingTicketsResult.count || 0,
        pending_deposits: depositsResult.count || 0
      };
    },
    staleTime: 5 * 60 * 1000,
    gcTime: 10 * 60 * 1000,
  });

  // Section titles mapping
  const sectionTitles = {
    dashboard: 'Dashboard',
    analytics: 'Analytics & Segmentation',
    marketing: 'Customer Targeting & SMS Campaigns',
    deposits: 'Deposits',
    'high-deposits': 'High Deposits (>200 GHS)',
    orders: 'Orders',
    'mandatory-video-orders': 'Mandatory Video Service Orders',
    'api-orders': 'API v2 Orders',
    'order-search': 'Search',
    services: 'Services',
    'service-orders': 'Service Orders',
    'combo-builder': 'Combo Service Builder',
    'promotion-packages': 'Promotion Packages',
    'payment-methods': 'Payment Methods',
    'site-settings': 'Site Settings',
    users: 'Users',
    'user-search': 'User Search',
    'banned-users': 'Banned Users',
    'export-users': 'Export Users',
    'user-transactions-search': 'Timeline',
    transactions: 'Transactions',
    support: 'Support',
    balance: 'Balance Check',
    faq: 'FAQ Management',
    notifications: 'Service Notifications',
    referrals: 'Referrals',
    'activity-logs': 'Activity Logs',
    smmcost: 'SMMCost Integration',
    smmgen: 'SMMGen Integration',
    jbsmmpanel: 'JB SMM Panel Integration',
    jbsmmpanel: 'JB SMM Panel Integration',
    worldofsmm: 'World of SMM Integration',
    g1618: 'G1618 Integration',
    oldsmm: 'OldSMM Integration',
    apiowner: 'ApiOwner Integration',
    tiksta: 'Tiksta Integration',
    smmraja: 'SMM Raja Integration',
    smmtake: 'SMM Take Integration',
    quickmedia: 'The Quick Media Soft Integration',
    providers: 'Custom SMM Providers',
    moolre: 'Moolre Transactions',
    rewards: 'Reward Claims',
    'rewards-settings': 'Reward Settings',
    'rate-catcher': 'Rate Catcher',
    'audit': 'Security & Balance Audit',
    'env-settings': 'System Config (Env)',
    monitoring: 'Production Health & System Monitor'
  };

  // Navigation items configuration
  const navItems = [
    { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
    { id: 'analytics', label: 'Analytics', icon: BarChart3 },
    { id: 'marketing', label: 'SMS Marketing', icon: Target },
    { id: 'deposits', label: 'Deposits', icon: DollarSign, badge: stats.pending_deposits },
    { id: 'high-deposits', label: 'High Deposits (>200)', icon: TrendingUp },
    { id: 'orders', label: 'Orders', icon: ShoppingCart },
    { id: 'mandatory-video-orders', label: 'Video Service Orders', icon: PlayCircle },
    { id: 'api-orders', label: 'API Orders', icon: Code },
    { id: 'order-search', label: 'Search', icon: Search },
    { id: 'services', label: 'Services', icon: Package },
    { id: 'telegram-tasks', label: 'Telegram Tasks', icon: Send },
    { id: 'service-orders', label: 'Service Orders', icon: PackageSearch },
    { id: 'combo-builder', label: 'Combo Builder', icon: Layers },
    { id: 'promotion-packages', label: 'Promotion Packages', icon: Tag },
    { id: 'payment-methods', label: 'Payment Methods', icon: Wallet },
    { id: 'site-settings', label: 'Site Settings', icon: Settings },
    { id: 'users', label: 'Users', icon: Users },
    { id: 'user-search', label: 'User Search', icon: Search },
    { id: 'banned-users', label: 'Banned Users', icon: ShieldAlert },
    { id: 'export-users', label: 'Export Users', icon: Download },
    { id: 'user-transactions-search', label: 'Timeline', icon: Clock },
    { id: 'transactions', label: 'Transactions', icon: Receipt },
    { id: 'support', label: 'Support', icon: MessageSquare, badge: stats.open_tickets },
    { id: 'balance', label: 'Balance', icon: Wallet },
    { id: 'referrals', label: 'Referrals', icon: UserPlus },
    { id: 'activity-logs', label: 'Activity Logs', icon: FileText },
    { id: 'faq', label: 'FAQ', icon: HelpCircle },
    { id: 'terms', label: 'Terms & Conditions', icon: Scale },
    { id: 'updates', label: 'Updates', icon: Bell },
    { id: 'video-tutorials', label: 'Video Tutorials', icon: Video },
    { id: 'notifications', label: 'Service Notifications', icon: Bell },
    { id: 'providers', label: 'Custom Providers', icon: Server, badge: 'New' },
    { id: 'smmcost', label: 'SMMCost', icon: Server },
    { id: 'smmgen', label: 'SMMGen', icon: Server },
    { id: 'jbsmmpanel', label: 'JB SMM Panel', icon: Server },
    { id: 'worldofsmm', label: 'World of SMM', icon: Server },
    { id: 'g1618', label: 'G1618', icon: Server },
    { id: 'oldsmm', label: 'OldSMM', icon: Server },
    { id: 'apiowner', label: 'ApiOwner', icon: Server },
    { id: 'tiksta', label: 'Tiksta', icon: Server },
    { id: 'smmraja', label: 'SMM Raja', icon: Server },
    { id: 'smmtake', label: 'SMM Take', icon: Server },
    { id: 'quickmedia', label: 'QuickMedia', icon: Server },
    { id: 'moolre', label: 'Moolre', icon: CreditCard },
    { id: 'rewards', label: 'Rewards', icon: Gift },
    { id: 'rewards-settings', label: 'Reward Settings', icon: Settings },
    { id: 'rate-catcher', label: 'Rate Catcher', icon: Scale },
    { id: 'audit', label: 'Security & Audit', icon: ShieldCheck },
    { id: 'env-settings', label: 'System Config (Env)', icon: Sliders },
    { id: 'monitoring', label: 'System Monitor', icon: Activity, badge: 'Live' },
  ];

  // Show skeleton loader while initial data is loading
  if (isLoadingSettings || isLoadingStats) {
    return (
      <>
        <SEO
          title="Admin Dashboard"
          description="Manage users, orders, services, and platform settings"
        />
        <div className="min-h-screen bg-gradient-to-br from-blue-50 to-indigo-50">
          {/* Mobile Header Skeleton */}
          <div className="fixed top-0 left-0 right-0 z-40 lg:hidden bg-white border-b border-gray-200 shadow-sm">
            <div className="flex items-center justify-between px-4 py-3">
              <div className="flex items-center gap-3">
                <div className="h-11 w-11 bg-gray-200 rounded animate-pulse"></div>
                <div className="h-6 w-32 bg-gray-200 rounded animate-pulse"></div>
              </div>
              <div className="flex items-center gap-2">
                <div className="h-6 w-16 bg-gray-200 rounded-full animate-pulse"></div>
                <div className="h-11 w-11 bg-gray-200 rounded animate-pulse"></div>
              </div>
            </div>
          </div>

          <div className="max-w-[1920px] mx-auto px-4 sm:px-6 lg:px-8 pt-20 md:pt-6 sm:py-8">
            <div className="flex flex-col lg:flex-row gap-6">
              {/* Desktop Sidebar Skeleton */}
              <div className="hidden lg:flex lg:flex-col lg:w-64 lg:flex-shrink-0">
                <div className="bg-white border-r border-gray-200 h-screen fixed left-0 top-0 p-4">
                  <div className="h-6 w-32 bg-gray-200 rounded animate-pulse mb-4"></div>
                  <div className="space-y-2">
                    {[1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((i) => (
                      <div key={i} className="h-10 bg-gray-200 rounded animate-pulse"></div>
                    ))}
                  </div>
                  <div className="mt-auto pt-4 border-t border-gray-200 space-y-2">
                    <div className="h-4 w-24 bg-gray-200 rounded animate-pulse"></div>
                    <div className="h-4 w-32 bg-gray-200 rounded animate-pulse"></div>
                    <div className="h-9 w-full bg-gray-200 rounded animate-pulse"></div>
                  </div>
                </div>
              </div>

              {/* Content Area Skeleton */}
              <div className="flex-1 min-w-0">
                <div className="bg-white border border-gray-200 rounded-lg p-4 sm:p-6 shadow-sm">
                  <div className="space-y-4">
                    <div className="h-8 bg-gray-200 rounded animate-pulse w-1/3"></div>
                    <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-4">
                      {[1, 2, 3, 4, 5, 6].map((i) => (
                        <div key={i} className="h-24 bg-gray-200 rounded animate-pulse"></div>
                      ))}
                    </div>
                    <div className="h-12 bg-gray-200 rounded animate-pulse"></div>
                    <div className="space-y-2">
                      {[1, 2, 3, 4, 5].map((i) => (
                        <div key={i} className="h-20 bg-gray-200 rounded animate-pulse"></div>
                      ))}
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </>
    );
  }

  return (
    <>
      <SEO
        title="Admin Dashboard"
        description="Manage users, orders, services, and platform settings"
      />
      <div className="min-h-screen bg-gradient-to-br from-blue-50 to-indigo-50 overflow-x-hidden">
        {/* Sticky Header - Mobile */}
        <div className="fixed top-0 left-0 right-0 z-40 lg:hidden bg-white border-b border-gray-200 shadow-sm">
          <div className="flex items-center justify-between px-4 py-3">
            <div className="flex items-center gap-3">
              <Sheet open={mobileNavOpen} onOpenChange={setMobileNavOpen}>
                <SheetTrigger asChild>
                  <Button variant="ghost" size="icon" className="h-11 w-11">
                    <Menu className="h-6 w-6" />
                  </Button>
                </SheetTrigger>
                <SheetContent side="left" className="w-80 p-0">
                  <div className="flex flex-col h-full">
                    <div className="p-4 border-b border-gray-200">
                      <h2 className="text-xl font-bold text-gray-900">Admin Panel</h2>
                    </div>
                    <nav className="flex-1 overflow-y-auto p-4 space-y-1">
                      <SheetClose asChild>
                        <button
                          onClick={() => navigate('/dashboard')}
                          className="w-full flex items-center gap-3 px-3 py-3 rounded-lg text-left transition-colors duration-200 text-gray-700 hover:bg-gray-100 mb-2"
                        >
                          <LayoutDashboard className="w-5 h-5" />
                          <span className="font-medium text-sm flex-1">User Dashboard</span>
                        </button>
                      </SheetClose>
                      {navItems.map((item) => {
                        const Icon = item.icon;
                        return (
                          <SheetClose key={item.id} asChild>
                            <button
                              onClick={() => handleSectionChange(item.id)}
                              className={`w-full flex items-center gap-3 px-3 py-3 rounded-lg text-left transition-colors duration-200 ${activeSection === item.id
                                ? 'bg-indigo-600 text-white'
                                : 'text-gray-700 hover:bg-gray-100'
                                }`}
                            >
                              <Icon className="w-5 h-5" />
                              <span className="font-medium text-sm flex-1">{item.label}</span>
                              {item.badge > 0 && (
                                <span className="bg-red-500 text-white text-xs px-2 py-0.5 rounded-full">
                                  {item.badge}
                                </span>
                              )}
                            </button>
                          </SheetClose>
                        );
                      })}
                    </nav>
                    <div className="p-4 border-t border-gray-200 space-y-2">
                      <div>
                        <p className="text-sm font-semibold text-gray-900 truncate">{user?.name || 'Admin'}</p>
                        <p className="text-xs text-gray-600 truncate">{user?.email || ''}</p>
                      </div>
                      <div className="flex items-center justify-between">
                        <span className="text-xs text-gray-500">Balance:</span>
                        <span className="text-sm font-semibold text-indigo-600">₵{user?.balance?.toFixed(2) || '0.00'}</span>
                      </div>
                      <SheetClose asChild>
                        <Button
                          onClick={onLogout}
                          variant="outline"
                          size="sm"
                          className="w-full h-11 text-red-600 hover:text-red-700 hover:bg-red-50 border-red-200"
                        >
                          Logout
                        </Button>
                      </SheetClose>
                    </div>
                  </div>
                </SheetContent>
              </Sheet>
              <h1 className="text-lg font-bold text-gray-900">{sectionTitles[activeSection] || 'Admin'}</h1>
            </div>
            <div className="flex items-center gap-2">
              {stats.pending_deposits > 0 && (
                <span className="bg-yellow-500 text-white text-xs px-2 py-1 rounded-full">
                  {stats.pending_deposits} Pending
                </span>
              )}
              {stats.open_tickets > 0 && (
                <span className="bg-red-500 text-white text-xs px-2 py-1 rounded-full">
                  {stats.open_tickets} Tickets
                </span>
              )}
              <Button
                onClick={handleRefresh}
                disabled={refreshing}
                variant="outline"
                size="icon"
                className="h-11 w-11"
              >
                <RefreshCw className={`h-5 w-5 ${refreshing ? 'animate-spin' : ''}`} />
              </Button>
            </div>
          </div>
        </div>

        <div className="max-w-[1920px] mx-auto px-4 sm:px-6 lg:px-8 pt-20 md:pt-6 sm:py-8 overflow-x-hidden">
          <div className="flex flex-col lg:flex-row gap-6 w-full">
            {/* Sidebar Navigation - Desktop */}
            <aside
              className={`hidden lg:flex lg:flex-col lg:flex-shrink-0 bg-white border-r border-gray-200 fixed left-0 top-0 h-screen transition-all duration-300 ease-in-out z-30 ${sidebarCollapsed ? 'w-16' : 'w-64'
                }`}
            >
              <div className="flex flex-col h-full overflow-y-auto">
                {/* Header with Toggle */}
                <div className={`flex items-center p-4 border-b border-gray-200 ${sidebarCollapsed ? 'justify-center' : 'justify-between'
                  }`}>
                  {!sidebarCollapsed && (
                    <h2 className="text-xl font-bold text-gray-900">Admin Panel</h2>
                  )}
                  <button
                    onClick={() => setSidebarCollapsed(!sidebarCollapsed)}
                    className={`p-1.5 rounded-md hover:bg-gray-100 transition-colors focus:outline-none focus:ring-2 focus:ring-indigo-500 ${sidebarCollapsed ? '' : 'ml-auto'
                      }`}
                    aria-label={sidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
                  >
                    {sidebarCollapsed ? (
                      <ChevronRight className="w-5 h-5 text-gray-600" />
                    ) : (
                      <ChevronLeft className="w-5 h-5 text-gray-600" />
                    )}
                  </button>
                </div>

                {/* Navigation Content */}
                <div className="flex-1 flex flex-col p-4">
                  <div className="mb-6">
                    <button
                      onClick={() => navigate('/dashboard')}
                      className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-lg text-left transition-colors duration-200 focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:ring-offset-2 text-gray-700 hover:bg-gray-100 mb-2 ${sidebarCollapsed ? 'justify-center' : ''
                        }`}
                      title={sidebarCollapsed ? 'User Dashboard' : ''}
                    >
                      <LayoutDashboard className="w-5 h-5 flex-shrink-0" />
                      {!sidebarCollapsed && (
                        <span className="font-medium text-sm flex-1">User Dashboard</span>
                      )}
                    </button>
                    <nav className="space-y-1">
                      {navItems.map((item) => {
                        const Icon = item.icon;
                        return (
                          <button
                            key={item.id}
                            onClick={() => handleSectionChange(item.id)}
                            className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-lg text-left transition-colors duration-200 focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:ring-offset-2 relative ${activeSection === item.id
                              ? 'bg-indigo-600 text-white hover:bg-indigo-700'
                              : 'text-gray-700 hover:bg-gray-100'
                              } ${sidebarCollapsed ? 'justify-center' : ''}`}
                            title={sidebarCollapsed ? item.label : ''}
                          >
                            <Icon className="w-5 h-5 flex-shrink-0" />
                            {!sidebarCollapsed && (
                              <>
                                <span className="font-medium text-sm flex-1">{item.label}</span>
                                {item.badge > 0 && (
                                  <span className="bg-red-500 text-white text-xs px-2 py-0.5 rounded-full">
                                    {item.badge}
                                  </span>
                                )}
                              </>
                            )}
                            {sidebarCollapsed && item.badge > 0 && (
                              <span className="absolute right-1 top-1 bg-red-500 text-white text-[10px] min-w-[18px] h-[18px] rounded-full flex items-center justify-center px-1">
                                {item.badge > 9 ? '9+' : item.badge}
                              </span>
                            )}
                          </button>
                        );
                      })}
                    </nav>
                  </div>

                  {/* User Info at Bottom */}
                  <div className="mt-auto pt-4 border-t border-gray-200">
                    <div className={`px-3 py-3 space-y-2 ${sidebarCollapsed ? 'flex flex-col items-center' : ''}`}>
                      {!sidebarCollapsed ? (
                        <>
                          <div>
                            <p className="text-sm font-semibold text-gray-900 truncate">{user?.name || 'Admin'}</p>
                            <p className="text-xs text-gray-600 truncate">{user?.email || ''}</p>
                          </div>
                          <div className="flex items-center justify-between">
                            <span className="text-xs text-gray-500">Balance:</span>
                            <span className="text-sm font-semibold text-indigo-600">₵{user?.balance?.toFixed(2) || '0.00'}</span>
                          </div>
                          <Button
                            onClick={onLogout}
                            variant="outline"
                            size="sm"
                            className="w-full mt-2 h-9 text-red-600 hover:text-red-700 hover:bg-red-50 border-red-200 focus:outline-none focus:ring-2 focus:ring-red-500 focus:ring-offset-2"
                          >
                            <span className="text-xs">Logout</span>
                          </Button>
                        </>
                      ) : (
                        <Button
                          onClick={onLogout}
                          variant="outline"
                          size="sm"
                          className="w-full h-9 text-red-600 hover:text-red-700 hover:bg-red-50 border-red-200 focus:outline-none focus:ring-2 focus:ring-red-500 focus:ring-offset-2"
                          title="Logout"
                        >
                          <X className="w-4 h-4" />
                        </Button>
                      )}
                    </div>
                  </div>
                </div>
              </div>
            </aside>

            {/* Spacer for fixed sidebar */}
            <div className={`hidden lg:block flex-shrink-0 transition-all duration-300 ease-in-out ${sidebarCollapsed ? 'w-16' : 'w-64'
              }`}></div>

            {/* Content Area */}
            <Tabs
              value={activeSection}
              onValueChange={(value) => {
                navigate(`/admin/${value}`);
              }}
              className="flex-1 min-w-0"
            >
              <div className="w-full">
                {/* Dashboard Section */}
                <TabsContent value="dashboard" className="lg:mt-0">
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
                    />
                  </Suspense>
                </TabsContent>

                {/* Analytics Section */}
                <TabsContent value="analytics" className="lg:mt-0 w-full max-w-full">
                  <Suspense fallback={<ComponentLoader />}>
                    <AdminAnalytics />
                  </Suspense>
                </TabsContent>

                {/* Marketing & SMS Targeting Section */}
                <TabsContent value="marketing" className="lg:mt-0 w-full max-w-full">
                  <Suspense fallback={<ComponentLoader />}>
                    <AdminMarketing />
                  </Suspense>
                </TabsContent>

                {/* Deposits Section */}
                <TabsContent value="deposits" className="lg:mt-0 w-full max-w-full">
                  <Suspense fallback={<ComponentLoader />}>
                    <AdminDeposits onRefresh={handleRefresh} refreshing={refreshing} />
                  </Suspense>
                </TabsContent>

                {/* High Deposits (>200 GHS) Section */}
                <TabsContent value="high-deposits" className="lg:mt-0 w-full max-w-full">
                  <Suspense fallback={<ComponentLoader />}>
                    <AdminHighDeposits onRefresh={handleRefresh} refreshing={refreshing} />
                  </Suspense>
                </TabsContent>

                {/* Orders Section */}
                <TabsContent value="orders" className="lg:mt-0 w-full max-w-full">
                  <Suspense fallback={<ComponentLoader />}>
                    <AdminOrders onRefresh={handleRefresh} refreshing={refreshing} />
                  </Suspense>
                </TabsContent>

                {/* Mandatory Video Service Orders Section */}
                <TabsContent value="mandatory-video-orders" className="lg:mt-0 w-full max-w-full">
                  <Suspense fallback={<ComponentLoader />}>
                    <AdminMandatoryVideoOrders onRefresh={handleRefresh} refreshing={refreshing} />
                  </Suspense>
                </TabsContent>

                {/* API Orders Section */}
                <TabsContent value="api-orders" className="lg:mt-0 w-full max-w-full">
                  <Suspense fallback={<ComponentLoader />}>
                    <AdminApiOrders onRefresh={handleRefresh} />
                  </Suspense>
                </TabsContent>

                {/* Order Search Section */}
                <TabsContent value="order-search" className="lg:mt-0 w-full max-w-full">
                  <Suspense fallback={<ComponentLoader />}>
                    <AdminOrderSearch refreshing={refreshing} />
                  </Suspense>
                </TabsContent>

                {/* Payment Methods Section */}
                <TabsContent value="payment-methods" className="lg:mt-0">
                  <Suspense fallback={<ComponentLoader />}>
                    <AdminSettings section="payment-methods" />
                  </Suspense>
                </TabsContent>

                {/* Site Settings Section */}
                <TabsContent value="site-settings" className="lg:mt-0">
                  <Suspense fallback={<ComponentLoader />}>
                    <AdminSettings section="site-settings" />
                  </Suspense>
                </TabsContent>

                {/* Services Section */}
                <TabsContent value="services" className="lg:mt-0 w-full max-w-full">
                  <Suspense fallback={<ComponentLoader />}>
                    <AdminServices />
                  </Suspense>
                </TabsContent>

                {/* Telegram Tasks Section */}
                <TabsContent value="telegram-tasks" className="lg:mt-0 w-full max-w-full">
                  <Suspense fallback={<ComponentLoader />}>
                    <AdminTelegramCommentTasks />
                  </Suspense>
                </TabsContent>

                {/* Service Orders Section */}
                <TabsContent value="service-orders" className="lg:mt-0 w-full max-w-full">
                  <Suspense fallback={<ComponentLoader />}>
                    <AdminServiceOrders />
                  </Suspense>
                </TabsContent>

                {/* Combo Service Builder Section */}
                <TabsContent value="combo-builder" className="lg:mt-0 w-full max-w-full">
                  <Suspense fallback={<ComponentLoader />}>
                    <AdminComboBuilder />
                  </Suspense>
                </TabsContent>

                {/* Promotion Packages Section */}
                <TabsContent value="promotion-packages" className="lg:mt-0">
                  <Suspense fallback={<ComponentLoader />}>
                    <AdminPromotionPackages />
                  </Suspense>
                </TabsContent>

                {/* Users Section */}
                <TabsContent value="users" className="lg:mt-0 w-full max-w-full">
                  <Suspense fallback={<ComponentLoader />}>
                    <AdminUsers onRefresh={handleRefresh} refreshing={refreshing} />
                  </Suspense>
                </TabsContent>

                {/* User Search Section */}
                <TabsContent value="user-search" className="lg:mt-0 w-full max-w-full">
                  <Suspense fallback={<ComponentLoader />}>
                    <AdminUserSearch />
                  </Suspense>
                </TabsContent>

                {/* Banned Users Section */}
                <TabsContent value="banned-users" className="lg:mt-0 w-full max-w-full">
                  <Suspense fallback={<ComponentLoader />}>
                    <AdminBannedUsers />
                  </Suspense>
                </TabsContent>

                {/* Export Users Section */}
                <TabsContent value="export-users" className="lg:mt-0 w-full max-w-full">
                  <Suspense fallback={<ComponentLoader />}>
                    <AdminUserExport />
                  </Suspense>
                </TabsContent>

                {/* User Transactions & Timeline Search Section */}
                <TabsContent value="user-transactions-search" className="lg:mt-0 w-full max-w-full">
                  <Suspense fallback={<ComponentLoader />}>
                    <AdminUserTransactionsSearch />
                  </Suspense>
                </TabsContent>

                {/* Transactions Section */}
                <TabsContent value="transactions" className="lg:mt-0 w-full max-w-full">
                  <Suspense fallback={<ComponentLoader />}>
                    <AdminTransactions
                      onRefresh={handleRefresh}
                      refreshing={refreshing}
                      getBalanceCheckResult={getBalanceCheckResult}
                      onManualCredit={handleManualCredit}
                    />
                  </Suspense>
                </TabsContent>

                {/* Support Section */}
                <TabsContent value="support" className="lg:mt-0 w-full max-w-full">
                  <Suspense fallback={<ComponentLoader />}>
                    <AdminSupport />
                  </Suspense>
                </TabsContent>

                {/* Balance Section */}
                <TabsContent value="balance" className="lg:mt-0 w-full max-w-full">
                  <Suspense fallback={<ComponentLoader />}>
                    <AdminBalanceCheck />
                  </Suspense>
                </TabsContent>

                {/* Referrals Section */}
                <TabsContent value="referrals" className="lg:mt-0">
                  <Suspense fallback={<ComponentLoader />}>
                    <AdminReferrals />
                  </Suspense>
                </TabsContent>

                {/* SMMCost Section */}
                <TabsContent value="smmcost" className="lg:mt-0">
                  <Suspense fallback={<ComponentLoader />}>
                    <AdminSMMCost />
                  </Suspense>
                </TabsContent>

                {/* SMMGen Section */}
                <TabsContent value="smmgen" className="lg:mt-0">
                  <Suspense fallback={<ComponentLoader />}>
                    <AdminSMMGen />
                  </Suspense>
                </TabsContent>

                {/* JB SMM Panel Section */}
                <TabsContent value="jbsmmpanel" className="lg:mt-0">
                  <Suspense fallback={<ComponentLoader />}>
                    <AdminJBSMMPanel />
                  </Suspense>
                </TabsContent>

                {/* World of SMM Section */}
                <TabsContent value="worldofsmm" className="lg:mt-0">
                  <Suspense fallback={<ComponentLoader />}>
                    <AdminWorldOfSMM />
                  </Suspense>
                </TabsContent>

                {/* G1618 Section */}
                <TabsContent value="g1618" className="lg:mt-0">
                  <Suspense fallback={<ComponentLoader />}>
                    <AdminG1618 />
                  </Suspense>
                </TabsContent>

                {/* OldSMM Section */}
                <TabsContent value="oldsmm" className="lg:mt-0">
                  <Suspense fallback={<ComponentLoader />}>
                    <AdminOldSMM />
                  </Suspense>
                </TabsContent>

                {/* ApiOwner Section */}
                <TabsContent value="apiowner" className="lg:mt-0">
                  <Suspense fallback={<ComponentLoader />}>
                    <AdminApiOwner />
                  </Suspense>
                </TabsContent>

                {/* Tiksta Section */}
                <TabsContent value="tiksta" className="lg:mt-0">
                  <Suspense fallback={<ComponentLoader />}>
                    <AdminTiksta />
                  </Suspense>
                </TabsContent>

                {/* SMM Raja Section */}
                <TabsContent value="smmraja" className="lg:mt-0">
                  <Suspense fallback={<ComponentLoader />}>
                    <AdminSmmRaja />
                  </Suspense>
                </TabsContent>

                {/* SMM Take Section */}
                <TabsContent value="smmtake" className="lg:mt-0">
                  <Suspense fallback={<ComponentLoader />}>
                    <AdminSmmTake />
                  </Suspense>
                </TabsContent>

                {/* QuickMedia Section */}
                <TabsContent value="quickmedia" className="lg:mt-0">
                  <Suspense fallback={<ComponentLoader />}>
                    <AdminQuickMedia />
                  </Suspense>
                </TabsContent>

                {/* Custom SMM Providers Section */}
                <TabsContent value="providers" className="lg:mt-0 w-full max-w-full">
                  <Suspense fallback={<ComponentLoader />}>
                    <AdminProviders />
                  </Suspense>
                </TabsContent>

                {/* Moolre Section */}
                <TabsContent value="moolre" className="lg:mt-0 w-full max-w-full">
                  <Suspense fallback={<ComponentLoader />}>
                    <AdminMoolre />
                  </Suspense>
                </TabsContent>

                {/* Activity Logs Section */}
                <TabsContent value="activity-logs" className="lg:mt-0 w-full max-w-full">
                  <Suspense fallback={<ComponentLoader />}>
                    <AdminActivityLogs onRefresh={handleRefresh} refreshing={refreshing} />
                  </Suspense>
                </TabsContent>

                {/* FAQ Section */}
                <TabsContent value="faq" className="lg:mt-0 w-full max-w-full">
                  <Suspense fallback={<ComponentLoader />}>
                    <AdminFAQ />
                  </Suspense>
                </TabsContent>

                {/* Notifications Section */}
                <TabsContent value="notifications" className="lg:mt-0 w-full max-w-full">
                  <Suspense fallback={<ComponentLoader />}>
                    <AdminServiceNotifications />
                  </Suspense>
                </TabsContent>

                {/* Terms & Conditions Section */}
                <TabsContent value="terms" className="lg:mt-0 w-full max-w-full">
                  <Suspense fallback={<ComponentLoader />}>
                    <AdminTerms />
                  </Suspense>
                </TabsContent>

                {/* Updates Section */}
                <TabsContent value="updates" className="lg:mt-0 w-full max-w-full">
                  <Suspense fallback={<ComponentLoader />}>
                    <AdminUpdates />
                  </Suspense>
                </TabsContent>

                {/* Rate Catcher Section */}
                <TabsContent value="rate-catcher" className="lg:mt-0 w-full max-w-full">
                  <Suspense fallback={<ComponentLoader />}>
                    <AdminRateCatcher />
                  </Suspense>
                </TabsContent>

                {/* Video Tutorials Section */}
                <TabsContent value="video-tutorials" className="lg:mt-0 w-full max-w-full">
                  <Suspense fallback={<ComponentLoader />}>
                    <AdminVideoTutorials />
                  </Suspense>
                </TabsContent>

                {/* Rewards Section */}
                <TabsContent value="rewards" className="lg:mt-0 w-full max-w-full">
                  <Suspense fallback={<ComponentLoader />}>
                    <AdminRewards />
                  </Suspense>
                </TabsContent>

                {/* Reward Settings Section */}
                <TabsContent value="rewards-settings" className="lg:mt-0 w-full max-w-full">
                  <Suspense fallback={<ComponentLoader />}>
                    <AdminRewardSettings />
                  </Suspense>
                </TabsContent>

                {/* Security & Balance Audit Section */}
                <TabsContent value="audit" className="lg:mt-0 w-full max-w-full">
                  <Suspense fallback={<ComponentLoader />}>
                    <AdminAudit onRefresh={handleRefresh} refreshing={refreshing} />
                  </Suspense>
                </TabsContent>

                {/* System Configuration & Environment Variables Section */}
                <TabsContent value="env-settings" className="lg:mt-0 w-full max-w-full">
                  <Suspense fallback={<ComponentLoader />}>
                    <AdminEnvSettings />
                  </Suspense>
                </TabsContent>

                {/* Production Health & System Monitor Section */}
                <TabsContent value="monitoring" className="lg:mt-0 w-full max-w-full">
                  <Suspense fallback={<ComponentLoader />}>
                    <AdminMonitoringDashboard user={user} onLogout={onLogout} />
                  </Suspense>
                </TabsContent>
              </div>
            </Tabs>
          </div>
        </div>
      </div>
    </>
  );
});

AdminDashboard.displayName = 'AdminDashboard';

export default AdminDashboard;
