import test from 'node:test';
import assert from 'node:assert/strict';

import {
  queryMandatoryVideoOrders,
  setOrdersAdminProcessed,
} from '../utils/mandatoryVideoOrders.js';

function createQueryChain(resolver) {
  const state = {
    table: null,
    select: null,
    countOpt: null,
    headOpt: false,
    filters: [],
    range: null,
    limit: null,
  };

  const chain = {
    select(columns, options = {}) {
      state.select = columns;
      state.countOpt = options.count || null;
      state.headOpt = Boolean(options.head);
      return chain;
    },
    eq(col, val) {
      state.filters.push({ op: 'eq', col, val });
      return chain;
    },
    neq(col, val) {
      state.filters.push({ op: 'neq', col, val });
      return chain;
    },
    in(col, vals) {
      state.filters.push({ op: 'in', col, vals });
      return chain;
    },
    lte(col, val) {
      state.filters.push({ op: 'lte', col, val });
      return chain;
    },
    gte(col, val) {
      state.filters.push({ op: 'gte', col, val });
      return chain;
    },
    not(col, op, val) {
      state.filters.push({ op: 'not', col, val });
      return chain;
    },
    or(expr) {
      state.filters.push({ op: 'or', expr });
      return chain;
    },
    order() {
      return chain;
    },
    limit(n) {
      state.limit = n;
      return chain;
    },
    range(from, to) {
      state.range = [from, to];
      return chain;
    },
    single() {
      state.isSingle = true;
      return chain;
    },
    update(payload) {
      state.isUpdate = true;
      state.updatePayload = payload;
      return chain;
    },
    then(onFulfilled, onRejected) {
      return Promise.resolve(resolver(state)).then(onFulfilled, onRejected);
    },
  };

  return chain;
}

test('queryMandatoryVideoOrders returns video service orders enriched with watch progress', async () => {
  const watches = [
    {
      id: 'watch-1',
      order_id: 'ord-1',
      service_id: 'svc-1',
      promotion_package_id: null,
      source_type: 'service',
      video_title: 'Tutorial Video',
      video_url: 'https://cdn.example.com/v1.mp4',
      max_progress: 0.94,
      watched_seconds: 56.4,
      duration_seconds: 60,
      completed: true,
      dismissed_on_error: false,
      created_at: '2026-11-15T13:00:00Z',
    },
  ];

  const orders = [
    {
      id: 'ord-1',
      user_id: 'user-1',
      service_id: 'svc-1',
      status: 'completed',
      total_cost: 12.5,
      auto_complete_at: '2026-11-15T13:01:00Z',
      created_at: '2026-11-15T13:00:00Z',
    },
  ];

  const supabase = {
    from(table) {
      return createQueryChain((state) => {
        if (state.isUpdate) {
          return { data: [], error: null };
        }
        if (table === 'services') {
          return {
            data: [
              {
                id: 'svc-1',
                name: 'Mandatory Video Likes',
                platform: 'tiktok',
                post_order_video_enabled: true,
                post_order_video_title: 'Tutorial Video',
                post_order_video_url: 'https://cdn.example.com/v1.mp4',
                auto_complete_enabled: true,
                auto_complete_minutes: 1,
              },
            ],
            error: null,
          };
        }
        if (table === 'promotion_packages') {
          return { data: [], error: null };
        }
        if (table === 'post_order_video_watches') {
          if (state.headOpt) {
            const isCompleted = state.filters.find((f) => f.col === 'completed')?.val;
            const isDismissed = state.filters.find((f) => f.col === 'dismissed_on_error')?.val;
            if (isCompleted === true) return { count: 1, error: null };
            if (isDismissed === true) return { count: 0, error: null };
            if (isCompleted === false) return { count: 0, error: null };
            return { count: 1, error: null };
          }
          return { data: watches, count: watches.length, error: null };
        }
        if (table === 'orders') {
          return { data: orders, count: orders.length, error: null };
        }
        return { data: [], error: null };
      });
    },
  };

  const result = await queryMandatoryVideoOrders({ supabase, pageNum: 0, limitNum: 50 });

  assert.equal(result.total, 1);
  assert.equal(result.catalog.services.length, 1);
  assert.equal(result.summary.watchedCount, 1);
  assert.equal(result.summary.schemaReady, true);
  assert.equal(result.orders[0].id, 'ord-1');
  assert.equal(result.orders[0].video_watch.id, 'watch-1');
  assert.equal(result.orders[0].video_watch.max_progress, 0.94);
});

test('queryMandatoryVideoOrders filters by watched state via post_order_video_watches', async () => {
  const watches = [
    {
      id: 'watch-2',
      order_id: 'ord-2',
      source_type: 'global',
      completed: false,
      dismissed_on_error: false,
      max_progress: 0.45,
      created_at: '2026-11-15T13:10:00Z',
    },
  ];
  const orders = [
    {
      id: 'ord-2',
      user_id: 'user-2',
      status: 'processing',
      total_cost: 8,
      created_at: '2026-11-15T13:10:00Z',
    },
  ];

  let requestedWatchOrderIds = null;

  const supabase = {
    from(table) {
      return createQueryChain((state) => {
        if (state.isUpdate) return { data: [], error: null };
        if (table === 'services' || table === 'promotion_packages') return { data: [], error: null };
        if (table === 'post_order_video_watches') {
          if (state.headOpt) return { count: 1, error: null };
          return { data: watches, count: 1, error: null };
        }
        if (table === 'orders') {
          requestedWatchOrderIds = state.filters.find((f) => f.op === 'in' && f.col === 'id')?.vals;
          return { data: orders, count: 1, error: null };
        }
        return { data: [], error: null };
      });
    },
  };

  const result = await queryMandatoryVideoOrders({
    supabase,
    videoWatchFilter: 'pending',
    videoTargetFilter: 'global',
  });

  assert.deepEqual(requestedWatchOrderIds, ['ord-2']);
  assert.equal(result.orders.length, 1);
  assert.equal(result.orders[0].video_watch.source_type, 'global');
});

test('queryMandatoryVideoOrders degrades gracefully before SQL migrations are applied', async () => {
  const missingColumnError = { code: '42703', message: 'column "post_order_video_enabled" does not exist' };
  const missingTableError = { code: '42P01', message: 'relation "public.post_order_video_watches" does not exist' };

  const supabase = {
    from(table) {
      return createQueryChain((state) => {
        if (state.isUpdate) return { data: [], error: { code: '42703', message: 'column "auto_complete_at" does not exist' } };
        if (table === 'services' || table === 'promotion_packages') return { data: null, error: missingColumnError };
        if (table === 'post_order_video_watches') return { data: null, error: missingTableError };
        return { data: [], error: null };
      });
    },
  };

  const result = await queryMandatoryVideoOrders({ supabase });
  assert.equal(result.orders.length, 0);
  assert.equal(result.total, 0);
  assert.equal(result.summary.schemaReady, false);
});

test('setOrdersAdminProcessed marks orders processed with admin identity and clears on toggle-off', async () => {
  const capturedUpdates = [];
  const supabase = {
    from(table) {
      return createQueryChain((state) => {
        if (table === 'profiles') {
          return { data: { name: 'Derrick Admin', email: 'admin@example.com' }, error: null };
        }
        if (table === 'orders' && state.isUpdate) {
          capturedUpdates.push({
            payload: state.updatePayload,
            ids: state.filters.find((f) => f.op === 'in' && f.col === 'id')?.vals,
          });
          return {
            data: [
              {
                id: 'ord-1',
                admin_processed: state.updatePayload.admin_processed,
                admin_processed_at: state.updatePayload.admin_processed_at,
                admin_processed_by: state.updatePayload.admin_processed_by,
                admin_processed_by_name: state.updatePayload.admin_processed_by_name,
              },
            ],
            error: null,
          };
        }
        return { data: [], error: null };
      });
    },
  };

  const markRes = await setOrdersAdminProcessed({
    supabase,
    orderIds: ['ord-1', 'ord-1'],
    processed: true,
    adminUser: { id: 'admin-1', email: 'admin@example.com' },
  });

  assert.equal(markRes.migrationRequired, false);
  assert.equal(markRes.updatedCount, 1);
  assert.deepEqual(capturedUpdates[0].ids, ['ord-1']);
  assert.equal(capturedUpdates[0].payload.admin_processed, true);
  assert.equal(capturedUpdates[0].payload.admin_processed_by, 'admin-1');
  assert.equal(capturedUpdates[0].payload.admin_processed_by_name, 'Derrick Admin');
  assert.ok(capturedUpdates[0].payload.admin_processed_at);

  const unmarkRes = await setOrdersAdminProcessed({
    supabase,
    orderIds: ['ord-1'],
    processed: false,
    adminUser: { id: 'admin-1', email: 'admin@example.com' },
  });

  assert.equal(unmarkRes.updatedOrders[0].admin_processed, false);
  assert.equal(capturedUpdates[1].payload.admin_processed_at, null);
  assert.equal(capturedUpdates[1].payload.admin_processed_by, null);
  assert.equal(capturedUpdates[1].payload.admin_processed_by_name, null);
});

test('setOrdersAdminProcessed returns migrationRequired when admin_processed column does not exist yet', async () => {
  const supabase = {
    from(table) {
      return createQueryChain((state) => {
        if (table === 'profiles') return { data: null, error: null };
        if (table === 'orders' && state.isUpdate) {
          return {
            data: null,
            error: { code: 'PGRST204', message: "Could not find the 'admin_processed' column of 'orders' in the schema cache" },
          };
        }
        return { data: [], error: null };
      });
    },
  };

  const res = await setOrdersAdminProcessed({
    supabase,
    orderIds: ['ord-99'],
    processed: true,
    adminUser: { id: 'admin-1', email: 'admin@example.com' },
  });

  assert.equal(res.migrationRequired, true);
  assert.equal(res.updatedCount, 0);
});

test('queryMandatoryVideoOrders applies adminProcessedFilter and returns needsProcessing summary', async () => {
  let seenProcessedFilter = null;
  const supabase = {
    from(table) {
      return createQueryChain((state) => {
        if (state.isUpdate) return { data: [], error: null };
        if (table === 'services') {
          return {
            data: [{ id: 'svc-1', name: 'Video Likes', post_order_video_enabled: true }],
            error: null,
          };
        }
        if (table === 'promotion_packages') return { data: [], error: null };
        if (table === 'post_order_video_watches') {
          return state.headOpt ? { count: 2, error: null } : { data: [], count: 0, error: null };
        }
        if (table === 'orders') {
          if (state.headOpt) {
            const isProc = state.filters.find((f) => f.col === 'admin_processed')?.val;
            return { count: isProc ? 3 : 5, error: null };
          }
          seenProcessedFilter = state.filters.find((f) => f.col === 'admin_processed')?.val;
          return {
            data: [
              { id: 'ord-5', status: 'completed', admin_processed: false, created_at: '2026-11-16T10:00:00Z' },
            ],
            count: 1,
            error: null,
          };
        }
        return { data: [], error: null };
      });
    },
  };

  const result = await queryMandatoryVideoOrders({
    supabase,
    adminProcessedFilter: 'unprocessed',
  });

  assert.equal(seenProcessedFilter, false);
  assert.equal(result.summary.adminProcessedSchemaReady, true);
  assert.equal(result.summary.adminProcessedCount, 3);
  assert.equal(result.summary.needsProcessingCount, 5);
  assert.equal(result.orders[0].admin_processed, false);
});
