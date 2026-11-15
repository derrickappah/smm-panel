import test from 'node:test';
import assert from 'node:assert/strict';

import { queryMandatoryVideoOrders } from '../utils/mandatoryVideoOrders.js';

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
    update() {
      state.isUpdate = true;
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
