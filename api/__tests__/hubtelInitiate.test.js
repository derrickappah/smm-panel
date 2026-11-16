import test from 'node:test';
import assert from 'node:assert/strict';
import jwt from 'jsonwebtoken';

const JWT_SECRET = 'test-jwt-secret-for-hubtel-initiate-tests-123456';
process.env.SUPABASE_URL = 'https://example.supabase.co';
process.env.SUPABASE_ANON_KEY = 'anon-key';
process.env.SUPABASE_SERVICE_ROLE_KEY = 'service-role-key';
process.env.SUPABASE_JWT_SECRET = JWT_SECRET;
process.env.HUBTEL_API_ID = 'test-client-id';
process.env.HUBTEL_API_KEY = 'test-client-secret';
process.env.HUBTEL_MERCHANT_ACCOUNT = '2012345';
process.env.NODE_ENV = 'test';

import { __resetCacheForTests } from '../utils/redisClient.js';
import { __resetSecurityCacheForTests, DENYLIST_KEY } from '../utils/securityCache.js';
import { invalidateConfigCache } from '../utils/config.js';
import hubtelInitiateHandler from '../payments/hubtel/initiate.js';
import envSettingsHandler from '../admin/env-settings.js';

function createMockRedis(initialKv = {}) {
  const kv = new Map(Object.entries(initialKv));
  const hashes = new Map([[DENYLIST_KEY, new Map([['_init', '1']])]]);
  const deletedKeys = [];

  return {
    kv,
    deletedKeys,
    async get(key) {
      return kv.has(key) ? kv.get(key) : null;
    },
    async set(key, value) {
      kv.set(key, value);
      return 'OK';
    },
    async del(key) {
      deletedKeys.push(key);
      return kv.delete(key) ? 1 : 0;
    },
    async hgetall(key) {
      const h = hashes.get(key);
      return h ? Object.fromEntries(h.entries()) : null;
    }
  };
}

function createMockSupabase() {
  return {
    from() {
      return {
        select() { return this; },
        eq() { return this; },
        in() { return this; },
        order() { return this; },
        maybeSingle: async () => ({ data: null, error: null })
      };
    }
  };
}

function signToken(sub, role = 'authenticated') {
  return jwt.sign({ sub, role, exp: Math.floor(Date.now() / 1000) + 3600 }, JWT_SECRET);
}

function makeRes() {
  const res = {
    statusCode: 200,
    headers: {},
    body: null,
    setHeader(k, v) { this.headers[k] = v; },
    status(code) { this.statusCode = code; return this; },
    json(payload) { this.body = payload; return this; },
    end() { return this; }
  };
  return res;
}

test('hubtel/initiate succeeds immediately when stale cache says disabled but DB says enabled', async () => {
  __resetCacheForTests(null);
  await invalidateConfigCache();

  const mockRedis = createMockRedis({
    'smm:system:full_config': JSON.stringify({
      payment_method_hubtel_enabled: { value: 'false', description: '' },
      payment_method_hubtel_min_deposit: { value: '5', description: '' }
    })
  });
  __resetCacheForTests(mockRedis);
  __resetSecurityCacheForTests(createMockSupabase());

  const origFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    const u = String(url);
    if (u.includes('/rest/v1/app_settings')) {
      return new Response(JSON.stringify([
        { key: 'payment_method_hubtel_enabled', value: 'true' },
        { key: 'payment_method_hubtel_min_deposit', value: '1' }
      ]), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    if (u.includes('/rest/v1/transactions')) {
      if (init?.method === 'POST') {
        return new Response(JSON.stringify({
          id: 'tx-hubtel-1',
          user_id: 'user-hubtel-1',
          amount: 10,
          status: 'pending',
          deposit_method: 'hubtel',
          client_reference: 'ref-123'
        }), { status: 201, headers: { 'content-type': 'application/json' } });
      }
      return new Response(JSON.stringify({}), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    if (u.includes('/rest/v1/activity_logs')) {
      return new Response(JSON.stringify({}), { status: 201, headers: { 'content-type': 'application/json' } });
    }
    if (u.includes('payproxyapi.hubtel.com/items/initiate')) {
      return new Response(JSON.stringify({
        responseCode: '0000',
        data: {
          checkoutId: 'chk-123',
          checkoutUrl: 'https://pay.hubtel.com/checkout/chk-123'
        }
      }), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    return new Response(JSON.stringify([]), { status: 200, headers: { 'content-type': 'application/json' } });
  };

  try {
    const token = signToken('user-hubtel-1');
    const req = {
      method: 'POST',
      headers: {
        origin: 'http://localhost:3000',
        authorization: `Bearer ${token}`,
        cookie: '__Host-device_id=hubteldevice0123456789abcdef0123'
      },
      body: { amount: 2, description: 'Wallet Deposit' }
    };
    const res = makeRes();
    await hubtelInitiateHandler(req, res);

    assert.equal(res.statusCode, 200);
    assert.equal(res.body.success, true);
    assert.equal(res.body.checkoutUrl, 'https://pay.hubtel.com/checkout/chk-123');
    assert.ok(mockRedis.deletedKeys.includes('smm:system:full_config'));
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('hubtel/initiate returns 400 disabled when both cache and DB have Hubtel disabled', async () => {
  __resetCacheForTests(null);
  await invalidateConfigCache();

  const mockRedis = createMockRedis({
    'smm:system:full_config': JSON.stringify({
      payment_method_hubtel_enabled: { value: 'false', description: '' },
      payment_method_hubtel_min_deposit: { value: '1', description: '' }
    })
  });
  __resetCacheForTests(mockRedis);
  __resetSecurityCacheForTests(createMockSupabase());

  const origFetch = globalThis.fetch;
  globalThis.fetch = async (url) => {
    const u = String(url);
    if (u.includes('/rest/v1/app_settings')) {
      return new Response(JSON.stringify([
        { key: 'payment_method_hubtel_enabled', value: 'false' },
        { key: 'payment_method_hubtel_min_deposit', value: '1' }
      ]), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    return new Response(JSON.stringify([]), { status: 200, headers: { 'content-type': 'application/json' } });
  };

  try {
    const token = signToken('user-hubtel-2');
    const req = {
      method: 'POST',
      headers: {
        origin: 'http://localhost:3000',
        authorization: `Bearer ${token}`,
        cookie: '__Host-device_id=hubteldevice0123456789abcdef0123'
      },
      body: { amount: 10, description: 'Wallet Deposit' }
    };
    const res = makeRes();
    await hubtelInitiateHandler(req, res);

    assert.equal(res.statusCode, 400);
    assert.match(res.body.error, /currently disabled/i);
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('admin/env-settings invalidate_cache clears shared payment & system config keys', async () => {
  __resetCacheForTests(null);
  const mockRedis = createMockRedis({
    'smm:system:full_config': '{"a":1}',
    'smm:config:bachs_v1': '{"b":1}',
    'smm:config:expresspay_v1': '{"c":1}',
    'smm:user:admin-1:role': 'admin'
  });
  __resetCacheForTests(mockRedis);
  __resetSecurityCacheForTests(createMockSupabase());

  const token = signToken('admin-1');
  const req = {
    method: 'POST',
    headers: {
      origin: 'http://localhost:3000',
      authorization: `Bearer ${token}`
    },
    body: { action: 'invalidate_cache' }
  };
  const res = makeRes();
  await envSettingsHandler(req, res);

  assert.equal(res.statusCode, 200);
  assert.equal(res.body.success, true);
  assert.ok(mockRedis.deletedKeys.includes('smm:system:full_config'));
  assert.ok(mockRedis.deletedKeys.includes('smm:config:bachs_v1'));
  assert.ok(mockRedis.deletedKeys.includes('smm:config:expresspay_v1'));
});
