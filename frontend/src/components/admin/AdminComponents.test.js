import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import fs from 'fs';
import path from 'path';

jest.mock('@/hooks/useAdminStats', () => ({
  useAdminStats: () => ({
    data: {
      active_users_today: 184,
      users_today: 42,
      all_time_users: 36420,
      orders_today: 128,
      all_time_orders: 134900,
      completed_orders: 94,
      processing_orders: 21,
      cancelled_orders: 8,
      refunded_orders: 5,
      failed_refunds: 1,
      pending_deposits: 4,
      confirmed_deposits: 63,
      rejected_deposits: 2,
      deposits_amount_today: 12480,
      all_time_deposits_amount: 1482900,
      open_tickets: 3,
      total_services: 146,
      total_transactions: 201840,
      average_order_value: 48,
      total_user_balances: 94320,
      likes_today: 48200,
      total_likes_sent: 18420000,
      followers_today: 19400,
      total_followers_sent: 7210000,
      views_today: 142500,
      total_views_sent: 84500000,
      comments_today: 1640,
      total_comments_sent: 412000,
      shares_today: 3120,
      total_shares_sent: 980000,
      subscribers_today: 890,
      total_subscribers_sent: 315000,
    },
    isLoading: false,
    recentOrders: [
      {
        id: 'ord-1',
        status: 'completed',
        total_cost: 65.0,
        quantity: 1000,
        created_at: new Date().toISOString(),
        services: { name: 'TikTok Real Followers · Fast' },
        profiles: { name: 'Ama Mensah', email: 'ama@example.com' },
      },
      {
        id: 'ord-2',
        status: 'processing',
        total_cost: 32.5,
        quantity: 5000,
        created_at: new Date(Date.now() - 18 * 60000).toISOString(),
        services: { name: 'Instagram Reels Views HQ' },
        profiles: { name: 'Kwame Boateng', email: 'kwame@example.com' },
      },
      {
        id: 'ord-3',
        status: 'completed',
        total_cost: 120.0,
        quantity: 2500,
        created_at: new Date(Date.now() - 45 * 60000).toISOString(),
        promotion_package_id: 'pkg-1',
        promotion_packages: { name: 'Creator Growth Bundle' },
        profiles: { name: 'Efua Osei', email: 'efua@example.com' },
      },
      {
        id: 'ord-4',
        status: 'pending',
        total_cost: 18.0,
        quantity: 200,
        created_at: new Date(Date.now() - 75 * 60000).toISOString(),
        services: { name: 'YouTube Custom Comments' },
        profiles: { name: 'Kojo Appiah', email: 'kojo@example.com' },
      },
    ],
    recentDeposits: [
      {
        id: 'dep-1',
        amount: 450.0,
        status: 'pending',
        deposit_method: 'manual',
        created_at: new Date(Date.now() - 4 * 60000).toISOString(),
        profiles: { name: 'Daniel Okafor', email: 'daniel@example.com' },
      },
      {
        id: 'dep-2',
        amount: 220.0,
        status: 'approved',
        deposit_method: 'moolre_web',
        created_at: new Date(Date.now() - 14 * 60000).toISOString(),
        profiles: { name: 'Aisha Rahman', email: 'aisha@example.com' },
      },
      {
        id: 'dep-3',
        amount: 150.0,
        status: 'approved',
        deposit_method: 'paystack',
        created_at: new Date(Date.now() - 28 * 60000).toISOString(),
        profiles: { name: 'Yaw Asante', email: 'yaw@example.com' },
      },
    ],
    topCustomers: [
      { user_id: 'u1', rank: 1, name: 'Nana Akua', email: 'nana@example.com', depositCount: 4, totalDeposits: 1840.0 },
      { user_id: 'u2', rank: 2, name: 'Kofi Owusu', email: 'kofi@example.com', depositCount: 3, totalDeposits: 1290.5 },
      { user_id: 'u3', rank: 3, name: 'Abena Darko', email: 'abena@example.com', depositCount: 2, totalDeposits: 940.0 },
    ],
  }),
}));

jest.mock('@/lib/supabase', () => ({
  supabase: {
    auth: {
      getSession: jest.fn().mockResolvedValue({ data: { session: null } }),
    },
    from: jest.fn(() => ({
      select: jest.fn().mockReturnThis(),
      in: jest.fn().mockResolvedValue({ data: [] }),
    })),
  },
}));

import AdminSidebar from './AdminSidebar';
import AdminTopBar from './AdminTopBar';
import AdminDateSelector from './AdminDateSelector';
import {
  AdminSurfaceCard,
  AdminPageHeader,
  AdminFilterBar,
  AdminPagination,
  AdminStatusPill,
} from './AdminPageShell';
import ResponsiveTable from './ResponsiveTable';
import AdminStats from '@/pages/admin/AdminStats';

function createSeededQueryClient() {
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  qc.setQueryData(['admin', 'profit-risks'], 2);
  qc.setQueryData(['admin', 'provider-balances'], {
    exchangeRate: 15.4,
    totals: { totalUSD: 428.65, totalGHS: 6601.21, lowBalanceCount: 1 },
    providers: [
      { id: 'smmgen', name: 'SMMGen', tab: 'smmgen', balance: 142.5, balanceGHS: 2194.5, status: 'ok', isLow: false },
      { id: 'smmcost', name: 'SMMCost', tab: 'smmcost', balance: 88.2, balanceGHS: 1358.28, status: 'ok', isLow: false },
      { id: 'jbsmm', name: 'JB SMM', tab: 'jbsmmpanel', balance: 64.1, balanceGHS: 987.14, status: 'ok', isLow: false },
      { id: 'world', name: 'WorldSMM', tab: 'worldofsmm', balance: 3.4, balanceGHS: 52.36, status: 'ok', isLow: true },
      { id: 'g1618', name: 'G1618', tab: 'g1618', balance: 41.0, balanceGHS: 631.4, status: 'ok', isLow: false },
      { id: 'oldsmm', name: 'OldSMM', tab: 'oldsmm', balance: 29.8, balanceGHS: 458.92, status: 'ok', isLow: false },
      { id: 'apiowner', name: 'ApiOwner', tab: 'apiowner', balance: 22.15, balanceGHS: 341.11, status: 'ok', isLow: false },
      { id: 'tiksta', name: 'Tiksta', tab: 'tiksta', balance: 19.5, balanceGHS: 300.3, status: 'ok', isLow: false },
      { id: 'quickmedia', name: 'QuickMedia', tab: 'quickmedia', balance: 18.0, balanceGHS: 277.2, status: 'ok', isLow: false },
    ],
  });
  return qc;
}

describe('Admin UI Redesign Components', () => {
  const sampleUser = {
    name: 'Ephraim Mensah',
    email: 'admin@boostupgh.com',
    balance: 2450.75,
    role: 'admin',
  };

  test('renders floating AdminSidebar with BoostUpGH branding, groups, and Operations Pulse card', () => {
    const html = renderToStaticMarkup(
      <AdminSidebar
        activeSection="dashboard"
        onSectionChange={jest.fn()}
        onNavigateUserDashboard={jest.fn()}
        user={sampleUser}
        onLogout={jest.fn()}
        counts={{ pending_deposits: 4, open_tickets: 3, profit_risks: 2 }}
        activePaymentMethodsCount={5}
      />
    );

    expect(html).toContain('BoostUpGH');
    expect(html).toContain('Admin Console');
    expect(html).toContain('Operations Pulse');
    expect(html).toContain('5 gateways active');
    expect(html).toContain('9 items need review');
    expect(html).toContain('SMM Providers');
    expect(html).toContain('System &amp; Settings');
    expect(html).toContain('₵2450.75');
  });

  test('auto-expands collapsible SMM Providers group when smmgen is active', () => {
    const html = renderToStaticMarkup(
      <AdminSidebar
        activeSection="smmgen"
        onSectionChange={jest.fn()}
        onNavigateUserDashboard={jest.fn()}
        user={sampleUser}
        onLogout={jest.fn()}
        counts={{}}
        activePaymentMethodsCount={4}
      />
    );

    expect(html).toContain('SMMGen');
    expect(html).toContain('World of SMM');
    expect(html).toContain('QuickMedia');
  });

  test('renders AdminTopBar greeting, search pill, date selector, and alerts count', () => {
    const html = renderToStaticMarkup(
      <AdminTopBar
        user={sampleUser}
        activeSection="dashboard"
        onSectionChange={jest.fn()}
        onOpenCommandPalette={jest.fn()}
        onRefresh={jest.fn()}
        selectedDate="2026-12-24"
        todayDate="2026-12-24"
        onDateChange={jest.fn()}
        alerts={{ pending_deposits: 4, open_tickets: 3, profit_risks: 2, low_balance_providers: 1 }}
      />
    );

    expect(html).toContain('Ephraim');
    expect(html).toContain('Deposits (4)');
    expect(html).toContain('Today');
    expect(html).toContain('Yesterday');
  });

  test('renders AdminPageShell primitives and AdminDateSelector variants cleanly', () => {
    const html = renderToStaticMarkup(
      <AdminSurfaceCard>
        <AdminPageHeader title="Orders" count={128} subtitle="Monitor order fulfillment" />
        <AdminFilterBar>
          <span>Filter controls</span>
        </AdminFilterBar>
        <AdminStatusPill status="completed" />
        <AdminStatusPill status="processing" />
        <AdminStatusPill status="pending" />
        <AdminDateSelector
          variant="pill"
          selectedDate="2026-12-24"
          todayDate="2026-12-24"
          onDateChange={jest.fn()}
        />
        <AdminPagination
          page={1}
          totalPages={4}
          totalItems={128}
          itemsPerPage={50}
          itemLabel="orders"
          onPageChange={jest.fn()}
        />
      </AdminSurfaceCard>
    );

    expect(html).toContain('Orders');
    expect(html).toContain('128');
    expect(html).toContain('completed');
    expect(html).toContain('processing');
    expect(html).toContain('Showing');
  });

  test('renders complete 4-tier AdminStats bento dashboard with zero missing metrics', () => {
    const queryClient = createSeededQueryClient();
    const overviewHtml = renderToStaticMarkup(
      <QueryClientProvider client={queryClient}>
        <div className="admin-shell min-h-screen overflow-x-clip">
          <div className="max-w-[1680px] mx-auto p-3 sm:p-4 lg:p-5">
            <div className="flex flex-col lg:flex-row items-start gap-5 w-full">
              <aside className="hidden lg:block shrink-0 sticky top-5 h-[calc(100vh-2.5rem)] w-[260px]">
                <AdminSidebar
                  activeSection="dashboard"
                  onSectionChange={jest.fn()}
                  onNavigateUserDashboard={jest.fn()}
                  user={sampleUser}
                  onLogout={jest.fn()}
                  counts={{ pending_deposits: 4, open_tickets: 3, profit_risks: 2 }}
                  activePaymentMethodsCount={5}
                />
              </aside>
              <div className="flex-1 min-w-0 w-full flex flex-col gap-4">
                <AdminTopBar
                  user={sampleUser}
                  activeSection="dashboard"
                  onSectionChange={jest.fn()}
                  onOpenCommandPalette={jest.fn()}
                  onRefresh={jest.fn()}
                  selectedDate="2026-12-24"
                  todayDate="2026-12-24"
                  onDateChange={jest.fn()}
                  alerts={{ pending_deposits: 4, open_tickets: 3, profit_risks: 2, low_balance_providers: 1 }}
                />
                <AdminStats
                  selectedDate="2026-12-24"
                  todayDate="2026-12-24"
                  onDateChange={jest.fn()}
                  onRefresh={jest.fn()}
                  isRefreshing={false}
                  referralStats={{ total_referrals: 84, pending_bonuses: 6 }}
                  onSectionChange={jest.fn()}
                  paymentMethodSettings={{
                    paystack_enabled: true,
                    hubtel_enabled: true,
                    moolre_enabled: true,
                    moolre_web_enabled: true,
                    manual_enabled: true,
                  }}
                  hideDesktopDateSelector
                />
              </div>
            </div>
          </div>
        </div>
      </QueryClientProvider>
    );

    expect(overviewHtml).toContain('Order pipeline');
    expect(overviewHtml).toContain('Service volume');
    expect(overviewHtml).toContain('SMM provider balances');
    expect(overviewHtml).toContain('Recent orders');
    expect(overviewHtml).toContain('Recent deposits');
    expect(overviewHtml).toContain('Attention needed');
    expect(overviewHtml).toContain('Top customers');
    expect(overviewHtml).toContain('Platform totals');
    expect(overviewHtml).toContain('Total user balances');
    expect(overviewHtml).toContain('Quick actions');

    // Optional visual inspection fixture output when explicitly requested via env var
    const previewDir = process.env.WRITE_VISUAL_PREVIEW_DIR;
    if (previewDir) {
      fs.mkdirSync(previewDir, { recursive: true });
      const cssDir = path.resolve(__dirname, '../../../build/static/css');
      let cssContent = '';
      if (fs.existsSync(cssDir)) {
        const cssFiles = fs.readdirSync(cssDir).filter((f) => f.endsWith('.css'));
        cssContent = cssFiles.map((f) => fs.readFileSync(path.join(cssDir, f), 'utf8')).join('\n');
      }
      const faviconSvgPath = path.resolve(__dirname, '../../../public/favicon.svg');
      const faviconDataUri = fs.existsSync(faviconSvgPath)
        ? `data:image/svg+xml;base64,${fs.readFileSync(faviconSvgPath).toString('base64')}`
        : '';

      const htmlWithInlineIcon = overviewHtml.replace(/src="\/favicon\.svg"/g, `src="${faviconDataUri}"`);

      const fullHtml = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>BoostUpGH Admin Preview — Overview</title>
  <style>${cssContent}</style>
</head>
<body class="m-0 bg-[#edf1f8]">${htmlWithInlineIcon}</body>
</html>`;

      fs.writeFileSync(path.join(previewDir, 'admin-overview-preview.html'), fullHtml, 'utf8');

      // Also render a representative Orders Subpage view with ResponsiveTable
      const ordersSample = [
        { id: '10482', status: 'completed', service: 'TikTok Real Followers · Fast', user: 'Ama Mensah', qty: '1,000', cost: '₵65.00', provider: 'SMMGen #88412' },
        { id: '10481', status: 'processing', service: 'Instagram Reels Views HQ', user: 'Kwame Boateng', qty: '5,000', cost: '₵32.50', provider: 'SMMCost #51290' },
        { id: '10480', status: 'pending', service: 'YouTube Custom Comments', user: 'Kojo Appiah', qty: '200', cost: '₵18.00', provider: 'Manual fulfillment' },
        { id: '10479', status: 'canceled', service: 'Instagram Likes Instant', user: 'Yaw Asante', qty: '500', cost: '₵9.50', provider: 'JB SMM #31094' },
      ];

      const ordersMarkup = renderToStaticMarkup(
        <div className="admin-shell min-h-screen overflow-x-clip">
          <div className="max-w-[1680px] mx-auto p-3 sm:p-4 lg:p-5">
            <div className="flex flex-col lg:flex-row items-start gap-5 w-full">
              <aside className="hidden lg:block shrink-0 sticky top-5 h-[calc(100vh-2.5rem)] w-[260px]">
                <AdminSidebar
                  activeSection="orders"
                  onSectionChange={jest.fn()}
                  onNavigateUserDashboard={jest.fn()}
                  user={sampleUser}
                  onLogout={jest.fn()}
                  counts={{ pending_deposits: 4, open_tickets: 3, profit_risks: 2 }}
                  activePaymentMethodsCount={5}
                />
              </aside>
              <div className="flex-1 min-w-0 w-full flex flex-col gap-4">
                <AdminTopBar
                  user={sampleUser}
                  activeSection="orders"
                  onSectionChange={jest.fn()}
                  onOpenCommandPalette={jest.fn()}
                  onRefresh={jest.fn()}
                  alerts={{ pending_deposits: 4, open_tickets: 3, profit_risks: 2, low_balance_providers: 1 }}
                />
                <AdminSurfaceCard className="space-y-5">
                  <div className="flex items-center justify-between pb-4 border-b border-slate-100">
                    <div className="inline-flex items-center bg-[#F3F5FA] p-1 rounded-full border border-slate-200/60">
                      <span className="px-4 py-1.5 text-sm font-medium rounded-full bg-slate-900 text-white shadow-sm">Standard Orders</span>
                      <span className="px-4 py-1.5 text-sm font-medium rounded-full text-slate-600">Combo Orders Builder</span>
                    </div>
                  </div>
                  <AdminPageHeader
                    title="Orders"
                    count={134900}
                    subtitle="Monitor fulfillment status, provider routing, retries, and refunds"
                    actions={
                      <>
                        <span className="inline-flex items-center h-10 px-4 rounded-full border border-slate-200 text-sm text-slate-700 bg-white">Refresh</span>
                        <span className="inline-flex items-center h-10 px-4 rounded-full bg-slate-900 text-sm text-white">Check Pending Orders</span>
                      </>
                    }
                  />
                  <AdminFilterBar>
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                      <div className="h-11 rounded-xl bg-white border border-slate-200/80 px-3.5 flex items-center text-sm text-slate-400 sm:col-span-2">Search by order ID, username, email, phone, service...</div>
                      <div className="h-11 rounded-xl bg-white border border-slate-200/80 px-3.5 flex items-center text-sm text-slate-600">All Status</div>
                    </div>
                  </AdminFilterBar>
                  <ResponsiveTable
                    items={ordersSample}
                    minTableWidth="760px"
                    renderTableHeader={() => (
                      <div className="grid grid-cols-12 gap-4 px-4 py-3 text-xs font-semibold uppercase tracking-wider">
                        <div className="col-span-2">Status</div>
                        <div className="col-span-3">Service</div>
                        <div className="col-span-2">Customer</div>
                        <div className="col-span-2">Provider</div>
                        <div className="col-span-1 text-right">Qty</div>
                        <div className="col-span-2 text-right">Total</div>
                      </div>
                    )}
                    renderTableRow={(item) => (
                      <div className="grid grid-cols-12 gap-4 px-4 py-3.5 items-center bg-white hover:bg-[#F8FAFD] transition-colors">
                        <div className="col-span-2"><AdminStatusPill status={item.status} /></div>
                        <div className="col-span-3 text-sm font-medium text-slate-900 truncate">{item.service}</div>
                        <div className="col-span-2 text-sm text-slate-600 truncate">{item.user}</div>
                        <div className="col-span-2 text-xs font-medium text-indigo-700">{item.provider}</div>
                        <div className="col-span-1 text-sm text-slate-600 text-right admin-tabular">{item.qty}</div>
                        <div className="col-span-2 text-sm font-semibold text-slate-900 text-right admin-tabular">{item.cost}</div>
                      </div>
                    )}
                    renderCard={(item) => (
                      <div className="p-4 bg-white space-y-2">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-sm font-semibold text-slate-900">{item.service}</span>
                          <AdminStatusPill status={item.status} />
                        </div>
                        <div className="flex items-center justify-between text-xs text-slate-500">
                          <span>{item.user} · {item.provider}</span>
                          <span className="font-semibold text-slate-900">{item.cost}</span>
                        </div>
                      </div>
                    )}
                  />
                  <AdminPagination
                    page={1}
                    totalPages={5}
                    totalItems={134900}
                    itemsPerPage={50}
                    itemLabel="orders"
                    onPageChange={jest.fn()}
                  />
                </AdminSurfaceCard>
              </div>
            </div>
          </div>
        </div>
      ).replace(/src="\/favicon\.svg"/g, `src="${faviconDataUri}"`);

      const fullOrdersHtml = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>BoostUpGH Admin Preview — Orders</title>
  <style>${cssContent}</style>
</head>
<body class="m-0 bg-[#edf1f8]">${ordersMarkup}</body>
</html>`;

      fs.writeFileSync(path.join(previewDir, 'admin-orders-preview.html'), fullOrdersHtml, 'utf8');
    }
  });
});
