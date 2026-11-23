import test from 'node:test';
import assert from 'node:assert/strict';
import {
  resolveAutoCompleteAt,
  resolvePackageQuantityMax,
  completeDueOrders,
  updateOrderWithAutoCompleteFallback,
} from '../utils/autoCompleteOrder.js';

test('resolveAutoCompleteAt returns null when disabled or invalid delay', () => {
  assert.equal(resolveAutoCompleteAt(null, 1_000_000), null);
  assert.equal(
    resolveAutoCompleteAt({ auto_complete_enabled: false, auto_complete_minutes: 1 }, 1_000_000),
    null
  );
  assert.equal(
    resolveAutoCompleteAt({ auto_complete_enabled: true, auto_complete_minutes: 0 }, 1_000_000),
    null
  );
  assert.equal(
    resolveAutoCompleteAt({ auto_complete_enabled: true, auto_complete_minutes: -2 }, 1_000_000),
    null
  );
});

test('resolveAutoCompleteAt computes exact ISO deadline including fractional minutes', () => {
  const baseMs = Date.parse('2026-11-15T12:00:00.000Z');
  assert.equal(
    resolveAutoCompleteAt({ auto_complete_enabled: true, auto_complete_minutes: 1 }, baseMs),
    '2026-11-15T12:01:00.000Z'
  );
  assert.equal(
    resolveAutoCompleteAt({ auto_complete_enabled: true, auto_complete_minutes: 0.5 }, baseMs),
    '2026-11-15T12:00:30.000Z'
  );
  assert.equal(
    resolveAutoCompleteAt({ auto_complete_enabled: true }, baseMs),
    '2026-11-15T12:01:00.000Z'
  );
});

test('completeDueOrders scopes update filters cleanly and returns updated rows', async () => {
  const calls = [];
  const createChain = (response) => {
    const chain = {
      update(payload) {
        calls.push({ op: 'update', payload });
        return chain;
      },
      not(col, op, val) {
        calls.push({ op: 'not', col, filterOp: op, val });
        return chain;
      },
      lte(col, val) {
        calls.push({ op: 'lte', col, val });
        return chain;
      },
      in(col, val) {
        calls.push({ op: 'in', col, val });
        return chain;
      },
      eq(col, val) {
        calls.push({ op: 'eq', col, val });
        return chain;
      },
      select(cols) {
        calls.push({ op: 'select', cols });
        return Promise.resolve(response);
      },
    };
    return chain;
  };

  const mockSupabase = {
    from(table) {
      assert.equal(table, 'orders');
      return createChain({
        data: [{ id: 'ord-1', status: 'completed', completed_at: '2026-11-15T12:01:00.000Z' }],
        error: null,
      });
    },
  };

  const updated = await completeDueOrders(mockSupabase, {
    orderIds: ['ord-1', 'ord-2'],
    userId: 'user-1',
    nowIso: '2026-11-15T12:01:00.000Z',
  });

  assert.equal(updated.length, 1);
  assert.equal(updated[0].id, 'ord-1');
  assert.deepEqual(calls.find((c) => c.op === 'update')?.payload, {
    status: 'completed',
    completed_at: '2026-11-15T12:01:00.000Z',
    last_status_check: '2026-11-15T12:01:00.000Z',
    updated_at: '2026-11-15T12:01:00.000Z',
  });
  assert.deepEqual(
    calls.find((c) => c.op === 'in' && c.col === 'status')?.val,
    ['pending', 'processing', 'in progress']
  );
});

test('completeDueOrders fails open when auto_complete_at column is not migrated yet', async () => {
  const mockSupabase = {
    from() {
      const chain = {
        update: () => chain,
        not: () => chain,
        lte: () => chain,
        in: () => chain,
        eq: () => chain,
        select: () =>
          Promise.resolve({
            data: null,
            error: {
              code: '42703',
              message: 'column orders.auto_complete_at does not exist',
            },
          }),
      };
      return chain;
    },
  };

  const updated = await completeDueOrders(mockSupabase, { orderIds: ['ord-1'] });
  assert.deepEqual(updated, []);
});

test('updateOrderWithAutoCompleteFallback strips auto_complete_at on pre-migration schema error', async () => {
  const payloads = [];
  const res = await updateOrderWithAutoCompleteFallback(
    async (payload) => {
      payloads.push(payload);
      if ('auto_complete_at' in payload) {
        return {
          data: null,
          error: {
            code: 'PGRST204',
            message: "Could not find the 'auto_complete_at' column of 'orders' in the schema cache",
          },
        };
      }
      return { data: { id: 'ord-1' }, error: null };
    },
    {
      status: 'processing',
      auto_complete_at: '2026-11-15T12:01:00.000Z',
    }
  );

  assert.equal(res.error, null);
  assert.equal(payloads.length, 2);
  assert.deepEqual(payloads[1], { status: 'processing' });
});

test('resolvePackageQuantityMax returns max only when strictly greater than base quantity', () => {
  assert.equal(resolvePackageQuantityMax(null), null);
  assert.equal(resolvePackageQuantityMax({ quantity: 1000, quantity_max: null }), null);
  assert.equal(resolvePackageQuantityMax({ quantity: 1000, quantity_max: 1000 }), null);
  assert.equal(resolvePackageQuantityMax({ quantity: 1000, quantity_max: 500 }), null);
  assert.equal(resolvePackageQuantityMax({ quantity: 1000, quantity_max: 4000 }), 4000);
  assert.equal(resolvePackageQuantityMax({ quantity: 1000, quantity_max: '4000' }, 1000), 4000);
});

test('updateOrderWithAutoCompleteFallback strips quantity_max while keeping auto_complete_at when only quantity_max is missing', async () => {
  const payloads = [];
  const res = await updateOrderWithAutoCompleteFallback(
    async (payload) => {
      payloads.push(payload);
      if ('quantity_max' in payload) {
        return {
          data: null,
          error: {
            code: 'PGRST204',
            message: "Could not find the 'quantity_max' column of 'orders' in the schema cache",
          },
        };
      }
      return { data: { id: 'ord-1' }, error: null };
    },
    {
      status: 'processing',
      auto_complete_at: '2026-11-15T12:01:00.000Z',
      quantity_max: 4000,
    }
  );

  assert.equal(res.error, null);
  assert.equal(payloads.length, 2);
  assert.deepEqual(payloads[1], {
    status: 'processing',
    auto_complete_at: '2026-11-15T12:01:00.000Z',
  });
});
