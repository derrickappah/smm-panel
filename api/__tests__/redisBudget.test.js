import test from 'node:test';
import assert from 'node:assert/strict';
import jwt from 'jsonwebtoken';

// Configure deterministic test env before importing modules
const JWT_SECRET = 'test-jwt-secret-for-redis-budget-tests-123456';
process.env.SUPABASE_URL = 'https://example.supabase.co';
process.env.SUPABASE_ANON_KEY = 'anon-key';
process.env.SUPABASE_SERVICE_ROLE_KEY = 'service-role-key';
process.env.SUPABASE_JWT_SECRET = JWT_SECRET;
process.env.NODE_ENV = 'test';

import {
  __resetCacheForTests,
  getCached,
  setCached,
  evalRateLimit
} from '../utils/redisClient.js';
import {
  __resetSecurityCacheForTests,
  DENYLIST_KEY,
  checkUserSecurity,
  isDeviceBannedInDenylist,
  isApiKeyRevokedInDenylist,
  markUserBanned,
  markSessionRevoked,
  markDevicesBanned,
  markApiKeyRevoked
} from '../utils/securityCache.js';
import { verifyAuth } from '../utils/auth.js';
import { resolveDevice, enforceDeviceNotBanned } from '../utils/deviceAuth.js';
import { getConfig, invalidateConfigCache } from '../utils/config.js';
import { rateLimit } from '../middleware/rateLimit.js';
import checkTxHandler from '../check-transaction-status.js';
import checkOrdersHandler from '../check-orders-status.js';
import v2Handler from '../v2.js';
import logEventHandler from '../auth/log-event.js';
import clientErrorsHandler from '../monitoring/client-errors.js';

function createSpyRedis(initialStore = {}) {
  const kv = new Map(Object.entries(initialStore.kv || {}));
  const hashes = new Map();
  for (const [hk, hv] of Object.entries(initialStore.hashes || {})) {
    hashes.set(hk, new Map(Object.entries(hv)));
  }

  const calls = [];
  const record = (cmd, args) => calls.push({ cmd, args });

  const client = {
    calls,
    count() {
      return calls.length;
    },
    resetCalls() {
      calls.length = 0;
    },
    async get(key) {
      record('get', [key]);
      return kv.has(key) ? kv.get(key) : null;
    },
    async set(key, value, opts = {}) {
      record('set', [key, value, opts]);
      if (opts?.nx && kv.has(key)) {
        return null;
      }
      kv.set(key, value);
      return 'OK';
    },
    async del(key) {
      record('del', [key]);
      return kv.delete(key) ? 1 : 0;
    },
    async incr(key) {
      record('incr', [key]);
      const next = (Number(kv.get(key)) || 0) + 1;
      kv.set(key, next);
      return next;
    },
    async expire(key, seconds) {
      record('expire', [key, seconds]);
      return 1;
    },
    async eval(script, keys, args) {
      record('eval', [keys, args]);
      const key = keys[0];
      const next = (Number(kv.get(key)) || 0) + 1;
      kv.set(key, next);
      return next;
    },
    async hgetall(key) {
      record('hgetall', [key]);
      const h = hashes.get(key);
      if (!h || h.size === 0) return null;
      return Object.fromEntries(h.entries());
    },
    async hset(key, obj) {
      record('hset', [key, obj]);
      let h = hashes.get(key);
      if (!h) {
        h = new Map();
        hashes.set(key, h);
      }
      let added = 0;
      for (const [f, v] of Object.entries(obj)) {
        if (!h.has(f)) added += 1;
        h.set(f, String(v));
      }
      return added;
    },
    async hdel(key, ...fields) {
      record('hdel', [key, ...fields]);
      const h = hashes.get(key);
      if (!h) return 0;
      let removed = 0;
      for (const f of fields) {
        if (h.delete(f)) removed += 1;
      }
      return removed;
    }
  };

  return client;
}

function createMockSupabase(tableData = {}) {
  const makeQuery = (table) => {
    const state = { filters: [], limitVal: null, singleMode: null };
    const builder = {
      select() { return builder; },
      eq(col, val) { state.filters.push({ op: 'eq', col, val }); return builder; },
      in(col, vals) { state.filters.push({ op: 'in', col, vals }); return builder; },
      gte(col, val) { state.filters.push({ op: 'gte', col, val }); return builder; },
      order() { return builder; },
      limit(n) { state.limitVal = n; return builder; },
      insert() { return Promise.resolve({ data: null, error: null }); },
      update() { return builder; },
      upsert(payload) {
        state.upsertPayload = payload;
        return {
          select() {
            return {
              maybeSingle: async () => ({ data: { id: 'dev-1', ...payload }, error: null })
            };
          }
        };
      },
      maybeSingle() {
        state.singleMode = 'maybeSingle';
        return builder.then((res) => ({ data: Array.isArray(res.data) ? (res.data[0] || null) : res.data, error: null }));
      },
      single() {
        state.singleMode = 'single';
        return builder.then((res) => ({ data: Array.isArray(res.data) ? (res.data[0] || null) : res.data, error: null }));
      },
      then(resolve, reject) {
        try {
          let rows = Array.isArray(tableData[table]) ? [...tableData[table]] : [];
          for (const f of state.filters) {
            if (f.op === 'eq') rows = rows.filter(r => r[f.col] === f.val);
            if (f.op === 'in') rows = rows.filter(r => f.vals.includes(r[f.col]));
          }
          if (state.limitVal != null) rows = rows.slice(0, state.limitVal);
          resolve({ data: rows, error: null });
        } catch (err) {
          if (reject) reject(err);
        }
      }
    };
    return builder;
  };

  return {
    from(table) {
      return makeQuery(table);
    },
    async rpc() {
      return { data: { order_id: 'ord-new-1' }, error: null };
    }
  };
}

function makeRes() {
  const headers = {};
  const res = {
    statusCode: 200,
    body: null,
    headers,
    setHeader(k, v) { headers[k] = v; },
    getHeader(k) { return headers[k]; },
    status(code) { res.statusCode = code; return res; },
    json(payload) { res.body = payload; return res; },
    send(payload) { res.body = payload; return res; },
    end() { return res; }
  };
  return res;
}

function makeReq({ method = 'GET', headers = {}, query = {}, body = {} } = {}) {
  return {
    method,
    headers: {
      origin: 'https://boostupgh.com',
      'x-forwarded-for': '203.0.113.10',
      ...headers
    },
    query,
    body,
    socket: { remoteAddress: '203.0.113.10' }
  };
}

function signToken(userId, iatOffsetSec = 0) {
  const nowSec = Math.floor(Date.now() / 1000) + iatOffsetSec;
  return jwt.sign({
    sub: userId,
    email: `${userId}@example.com`,
    role: 'authenticated',
    iat: nowSec,
    exp: nowSec + 3600
  }, JWT_SECRET, { algorithm: 'HS256' });
}

test('redisClient caches negative null misses in L1 RAM and evalRateLimit uses 1 atomic Lua command', async () => {
  const spy = createSpyRedis({ kv: { 'warm:key': JSON.stringify({ ok: true }) } });
  __resetCacheForTests(spy);

  for (let i = 0; i < 10; i++) {
    const val = await getCached('missing:key');
    assert.equal(val, null);
  }
  assert.equal(spy.count(), 1, 'Expected 10 repeated null lookups to hit Redis only once');

  spy.resetCalls();
  for (let i = 0; i < 10; i++) {
    const val = await getCached('warm:key');
    assert.deepEqual(val, { ok: true });
  }
  assert.equal(spy.count(), 1, 'Expected 10 repeated value lookups to hit Redis only once');

  spy.resetCalls();
  const c1 = await evalRateLimit('rl:test:user1', 60);
  const c2 = await evalRateLimit('rl:test:user1', 60);
  assert.equal(c1, 1);
  assert.equal(c2, 2);
  assert.equal(spy.count(), 2);
  assert.ok(spy.calls.every(c => c.cmd === 'eval'));
});

test('config.js coalesces 22 parallel getConfig calls into <= 1 Redis GET', async () => {
  // Invalidate before swapping Redis spy so async deleteCached doesn't erase seeded mock key
  __resetCacheForTests(null);
  invalidateConfigCache();

  const spy = createSpyRedis({
    kv: {
      'smm:system:full_config': JSON.stringify({
        SMMGEN_API_KEY: { value: 'k1', description: '' },
        SMMCOST_API_KEY: { value: 'k2', description: '' }
      })
    }
  });
  __resetCacheForTests(spy);

  const keys = [
    'SMMGEN_API_URL', 'SMMGEN_API_KEY',
    'SMMCOST_API_URL', 'SMMCOST_API_KEY',
    'JBSMMPANEL_API_URL', 'JBSMMPANEL_API_KEY',
    'WORLDOFSMM_API_URL', 'WORLDOFSMM_API_KEY',
    'G1618_API_URL', 'G1618_API_KEY',
    'OLDSMM_API_URL', 'OLDSMM_API_KEY',
    'APIOWNER_API_URL', 'APIOWNER_API_KEY',
    'TIKSTA_API_URL', 'TIKSTA_API_KEY',
    'SMMRAJA_API_URL', 'SMMRAJA_API_KEY',
    'SMMTAKE_API_URL', 'SMMTAKE_API_KEY',
    'QUICKMEDIA_API_URL', 'QUICKMEDIA_API_KEY'
  ];

  const results = await Promise.all(keys.map(k => getConfig(k, 'default')));
  assert.equal(results[1], 'k1');
  assert.equal(results[3], 'k2');
  assert.equal(spy.count(), 1, `Expected 1 Redis command across 22 concurrent getConfig calls, got ${spy.count()}`);

  spy.resetCalls();
  await Promise.all(keys.map(k => getConfig(k, 'default')));
  assert.equal(spy.count(), 0, 'Warm config cache should emit 0 Redis commands');
});

test('verifyAuth + enforceDeviceNotBanned + resolveDevice emit <= 1 shared HGETALL and 0 per-user Redis writes', async () => {
  const spy = createSpyRedis({
    hashes: {
      [DENYLIST_KEY]: { _init: '1' }
    }
  });
  __resetCacheForTests(spy);
  __resetSecurityCacheForTests(createMockSupabase());

  const token1 = signToken('user-1');
  const token2 = signToken('user-2');
  const req1 = makeReq({ headers: { authorization: `Bearer ${token1}`, cookie: '__Host-device_id=abc123def456abc123def456abc123def456' } });
  const req2 = makeReq({ headers: { authorization: `Bearer ${token2}`, cookie: '__Host-device_id=xyz123def456abc123def456abc123def456' } });

  await verifyAuth(req1);
  await enforceDeviceNotBanned(req1, null, 'user-1');
  assert.equal(spy.count(), 1, 'First cold auth check should emit exactly 1 shared hgetall');
  assert.equal(spy.calls[0].cmd, 'hgetall');

  spy.resetCalls();
  await verifyAuth(req2);
  await enforceDeviceNotBanned(req2, null, 'user-2');
  assert.equal(spy.count(), 0, 'Different user on warm container should emit 0 Redis commands');

  // Security mutations immediately block on local container and update shared hash
  await markUserBanned('user-1', true);
  await assert.rejects(() => verifyAuth(req1), /Account suspended/);

  await markUserBanned('user-1', false);
  await markSessionRevoked('user-1', Math.floor(Date.now() / 1000) + 60);
  await assert.rejects(() => verifyAuth(req1), /Session has been revoked/);

  await markDevicesBanned(['devhash-999'], true);
  assert.equal(await isDeviceBannedInDenylist('devhash-999'), true);
});

test('Deposit polling (30 polls of /api/check-transaction-status) uses <= 1 Redis command total', async () => {
  const spy = createSpyRedis({
    hashes: { [DENYLIST_KEY]: { _init: '1' } }
  });
  __resetCacheForTests(spy);
  __resetSecurityCacheForTests(createMockSupabase());

  const origFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response(JSON.stringify({
    id: '11111111-1111-4111-8111-111111111111',
    status: 'pending',
    amount: 50,
    user_id: 'user-poll-1',
    profiles: { balance: 10 }
  }), { status: 200, headers: { 'content-type': 'application/json' } });

  try {
    const token = signToken('user-poll-1');
    for (let i = 0; i < 30; i++) {
      const req = makeReq({
        method: 'GET',
        headers: {
          authorization: `Bearer ${token}`,
          cookie: '__Host-device_id=devcookie0123456789abcdef0123456789'
        },
        query: { transactionId: '11111111-1111-4111-8111-111111111111' }
      });
      const res = makeRes();
      await checkTxHandler(req, res);
      assert.equal(res.statusCode, 200);
      assert.equal(res.body.status, 'pending');
    }

    assert.ok(spy.count() <= 1, `Expected 30 deposit status polls to use <= 1 Redis command, got ${spy.count()}`);
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('Order History /api/check-orders-status stays <= 3 commands cold and 0 warm', async () => {
  __resetCacheForTests(null);
  invalidateConfigCache();

  const spy = createSpyRedis({
    kv: {
      'smm:system:full_config': JSON.stringify({
        SMMGEN_API_KEY: { value: 'PLACEHOLDER', description: '' }
      }),
      'smm:user:user-ord-1:role': 'user'
    },
    hashes: { [DENYLIST_KEY]: { _init: '1' } }
  });
  __resetCacheForTests(spy);
  __resetSecurityCacheForTests(createMockSupabase());

  const origFetch = globalThis.fetch;
  globalThis.fetch = async (url) => {
    const u = String(url);
    if (u.includes('/rest/v1/orders')) {
      return new Response(JSON.stringify([
        { id: 'ord-1', user_id: 'user-ord-1', status: 'pending', smmgen_order_id: '12345', total_cost: 5, quantity: 100 }
      ]), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    return new Response(JSON.stringify([]), { status: 200, headers: { 'content-type': 'application/json' } });
  };

  try {
    const token = signToken('user-ord-1');
    const req = makeReq({
      method: 'POST',
      headers: {
        authorization: `Bearer ${token}`,
        cookie: '__Host-device_id=devcookie0123456789abcdef0123456789'
      },
      body: { orderIds: ['ord-1'] }
    });

    const res1 = makeRes();
    await checkOrdersHandler(req, res1);
    assert.equal(res1.statusCode, 200);
    assert.ok(spy.count() <= 3, `Expected cold check-orders-status to use <= 3 Redis commands, got ${spy.count()} (${JSON.stringify(spy.calls)})`);

    spy.resetCalls();
    const res2 = makeRes();
    await checkOrdersHandler(req, res2);
    assert.equal(res2.statusCode, 200);
    assert.equal(spy.count(), 0, 'Warm check-orders-status should use 0 Redis commands');
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('/api/v2 reseller session (balance + services + 25-order bulk status + key rotation) uses <= 3 Redis commands', async () => {
  const apiKey = 'a'.repeat(48);
  const spy = createSpyRedis({
    kv: {
      [`smm:apikey:${apiKey}`]: JSON.stringify({
        id: 'reseller-1',
        email: 'r@example.com',
        name: 'Reseller',
        role: 'user',
        api_key: apiKey
      })
    },
    hashes: { [DENYLIST_KEY]: { _init: '1' } }
  });
  __resetCacheForTests(spy);
  __resetSecurityCacheForTests(createMockSupabase());

  const orders25 = Array.from({ length: 25 }, (_, i) => ({
    id: `ord-${i}`,
    api_order_id: 1000 + i,
    user_id: 'reseller-1',
    status: 'pending',
    total_cost: 2.5,
    quantity: 100,
    last_status_check: new Date().toISOString(),
    smmgen_order_id: String(5000 + i)
  }));

  const origFetch = globalThis.fetch;
  globalThis.fetch = async (url) => {
    const u = String(url);
    if (u.includes('/rest/v1/profiles')) {
      return new Response(JSON.stringify({ id: 'reseller-1', balance: 120.5 }), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    if (u.includes('/rest/v1/services')) {
      return new Response(JSON.stringify([{ id: 'svc-1', name: 'Followers', category: 'IG', rate: 10, min_quantity: 10, max_quantity: 1000, status: 'active' }]), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    if (u.includes('/rest/v1/orders')) {
      return new Response(JSON.stringify(orders25), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    return new Response(JSON.stringify([]), { status: 200, headers: { 'content-type': 'application/json' } });
  };

  try {
    // 1. Balance
    const resBal = makeRes();
    await v2Handler(makeReq({ method: 'POST', body: { key: apiKey, action: 'balance' } }), resBal);
    assert.equal(resBal.statusCode, 200);
    assert.equal(Number(resBal.body.balance), 120.5);

    // 2. Services
    const resSvc = makeRes();
    await v2Handler(makeReq({ method: 'POST', body: { key: apiKey, action: 'services' } }), resSvc);
    assert.equal(resSvc.statusCode, 200);

    // 3. Bulk status across 25 orders
    const resBulk = makeRes();
    await v2Handler(makeReq({
      method: 'POST',
      body: { key: apiKey, action: 'status', orders: orders25.map(o => o.api_order_id).join(',') }
    }), resBulk);
    assert.equal(resBulk.statusCode, 200);

    assert.ok(spy.count() <= 2, `Expected /api/v2 session (balance + services + 25-order status) to use <= 2 Redis commands, got ${spy.count()} (${JSON.stringify(spy.calls)})`);

    // 4. Key revocation immediately invalidates rotated key
    await markApiKeyRevoked(apiKey, 900);
    assert.equal(await isApiKeyRevokedInDenylist(apiKey), true);
    const resRevoked = makeRes();
    await v2Handler(makeReq({ method: 'POST', body: { key: apiKey, action: 'balance' } }), resRevoked);
    assert.equal(resRevoked.body.error, 'Invalid API key');
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('rateLimit() uses <= 1 Redis command with userId and 0 in memoryOnly mode; telemetry endpoints use <= 1', async () => {
  const spy = createSpyRedis({ hashes: { [DENYLIST_KEY]: { _init: '1' } } });
  __resetCacheForTests(spy);

  const req = makeReq({ method: 'POST', body: { action_type: 'login_attempt', description: 'test' } });
  const r1 = await rateLimit(req, makeRes(), 'user-rl-1');
  assert.equal(r1.blocked, false);
  assert.equal(spy.count(), 1, 'rateLimit with userId should execute 1 atomic Lua eval');

  spy.resetCalls();
  const reqMem = makeReq({
    method: 'POST',
    headers: { 'x-forwarded-for': '203.0.113.77' },
    body: { action_type: 'login_attempt', description: 'test' }
  });
  const rMem = await rateLimit(reqMem, makeRes(), null, { memoryOnly: true });
  assert.equal(rMem.blocked, false);
  assert.equal(spy.count(), 0, 'memoryOnly rateLimit should execute 0 Redis commands');

  spy.resetCalls();
  await logEventHandler(makeReq({
    method: 'POST',
    body: { action_type: 'login_attempt', description: 'attempt' }
  }), makeRes());
  assert.equal(spy.count(), 0, 'Non-failure log-event should execute 0 Redis commands');

  spy.resetCalls();
  await clientErrorsHandler(makeReq({
    method: 'POST',
    body: { message: 'sample error' }
  }), makeRes());
  assert.equal(spy.count(), 0, 'client-errors endpoint should execute 0 Redis commands');
});

test('Full end-to-end user session (auth + device + 10 deposit polls + 2 order rate-limits + order status check) stays <= 10 Redis commands', async () => {
  __resetCacheForTests(null);
  invalidateConfigCache();

  const spy = createSpyRedis({
    kv: {
      'smm:system:full_config': JSON.stringify({
        SMMGEN_API_KEY: { value: 'PLACEHOLDER', description: '' }
      }),
      'smm:user:session-user-1:role': 'user'
    },
    hashes: { [DENYLIST_KEY]: { _init: '1' } }
  });
  __resetCacheForTests(spy);
  __resetSecurityCacheForTests(createMockSupabase({
    user_devices: [{ id: 'd1', device_id_hash: 'h1', user_id: 'session-user-1', is_banned: false, last_seen_at: new Date().toISOString() }]
  }));

  const origFetch = globalThis.fetch;
  globalThis.fetch = async (url) => {
    const u = String(url);
    if (u.includes('/rest/v1/transactions')) {
      return new Response(JSON.stringify({
        id: '22222222-2222-4222-8222-222222222222',
        status: 'pending',
        amount: 25,
        user_id: 'session-user-1',
        profiles: { balance: 100 }
      }), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    if (u.includes('/rest/v1/orders')) {
      return new Response(JSON.stringify([
        { id: 'ord-s1', user_id: 'session-user-1', status: 'pending', smmgen_order_id: '9876', total_cost: 5, quantity: 100 }
      ]), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    return new Response(JSON.stringify([]), { status: 200, headers: { 'content-type': 'application/json' } });
  };

  try {
    const token = signToken('session-user-1');
    const sessionHeaders = {
      authorization: `Bearer ${token}`,
      cookie: '__Host-device_id=sessiondevice0123456789abcdef01234',
      'x-forwarded-for': '203.0.113.88'
    };

    // 1. Device session resolution
    await resolveDevice(makeReq({ method: 'POST', headers: sessionHeaders }), makeRes(), { userId: 'session-user-1' });

    // 2. 10 deposit backup polls
    for (let i = 0; i < 10; i++) {
      const res = makeRes();
      await checkTxHandler(makeReq({
        method: 'GET',
        headers: sessionHeaders,
        query: { transactionId: '22222222-2222-4222-8222-222222222222' }
      }), res);
      assert.equal(res.statusCode, 200);
    }

    // 3. Place 2 orders (auth + 1 Lua rateLimit + 1 SET NX lock each)
    for (let i = 0; i < 2; i++) {
      await verifyAuth(makeReq({ method: 'POST', headers: sessionHeaders }));
      await rateLimit(makeReq({ method: 'POST', headers: sessionHeaders }), makeRes(), 'session-user-1');
      await spy.set(`smm:lock:order:session-user-1:svc-${i}`, 'locked', { nx: true, ex: 10 });
    }

    // 4. Order History status check
    const resHist = makeRes();
    await checkOrdersHandler(makeReq({
      method: 'POST',
      headers: sessionHeaders,
      body: { orderIds: ['ord-s1'] }
    }), resHist);
    assert.equal(resHist.statusCode, 200);

    assert.ok(spy.count() <= 10, `Expected full multi-step session <= 10 Redis commands, got ${spy.count()} (${JSON.stringify(spy.calls)})`);
  } finally {
    globalThis.fetch = origFetch;
  }
});
