import test from 'node:test';
import assert from 'node:assert/strict';
import {
  resolvePostOrderVideoConfig,
  resolveAndCreatePostOrderVideo,
} from '../utils/postOrderVideo.js';

function createMockSupabase({ appSettings = [], upsertResult = null, upsertError = null } = {}) {
  const upsertCalls = [];
  return {
    upsertCalls,
    from(table) {
      if (table === 'app_settings') {
        return {
          select() {
            return {
              async in() {
                return { data: appSettings, error: null };
              },
            };
          },
        };
      }
      if (table === 'post_order_video_watches') {
        return {
          upsert(payload, opts) {
            upsertCalls.push({ payload, opts });
            return {
              select() {
                return {
                  async single() {
                    return {
                      data: upsertError ? null : (upsertResult || { id: 'watch-1', ...payload }),
                      error: upsertError,
                    };
                  },
                };
              },
            };
          },
        };
      }
      throw new Error(`Unexpected table: ${table}`);
    },
  };
}

test('resolvePostOrderVideoConfig prioritizes service > package > global', async () => {
  const mockSupabase = createMockSupabase({
    appSettings: [
      { key: 'post_order_global_video_enabled', value: 'true' },
      { key: 'post_order_global_video_url', value: 'https://cdn.example.com/global.mp4' },
      { key: 'post_order_global_video_title', value: 'Global Video' },
    ],
  });

  const serviceMatch = await resolvePostOrderVideoConfig({
    supabase: mockSupabase,
    serviceRecord: {
      id: 'svc-1',
      name: 'TikTok Views',
      post_order_video_enabled: true,
      post_order_video_url: 'https://cdn.example.com/service.mp4',
      post_order_video_title: 'Service Instructions',
    },
    packageRecord: {
      id: 'pkg-1',
      name: 'Promo Pack',
      post_order_video_enabled: true,
      post_order_video_url: 'https://cdn.example.com/pkg.mp4',
    },
  });

  assert.equal(serviceMatch.source_type, 'service');
  assert.equal(serviceMatch.video_url, 'https://cdn.example.com/service.mp4');
  assert.equal(serviceMatch.video_title, 'Service Instructions');

  const packageMatch = await resolvePostOrderVideoConfig({
    supabase: mockSupabase,
    serviceRecord: {
      id: 'svc-1',
      post_order_video_enabled: false,
      post_order_video_url: 'https://cdn.example.com/service.mp4',
    },
    packageRecord: {
      id: 'pkg-1',
      name: 'Promo Pack',
      post_order_video_enabled: true,
      post_order_video_url: 'https://cdn.example.com/pkg.mp4',
    },
  });

  assert.equal(packageMatch.source_type, 'package');
  assert.equal(packageMatch.video_url, 'https://cdn.example.com/pkg.mp4');
  assert.equal(packageMatch.video_title, 'Promo Pack');

  const globalMatch = await resolvePostOrderVideoConfig({
    supabase: mockSupabase,
    serviceRecord: { id: 'svc-1', post_order_video_enabled: false },
    packageRecord: null,
  });

  assert.equal(globalMatch.source_type, 'global');
  assert.equal(globalMatch.video_url, 'https://cdn.example.com/global.mp4');
  assert.equal(globalMatch.video_title, 'Global Video');
});

test('resolvePostOrderVideoConfig returns null when nothing is enabled or URL is blank', async () => {
  const mockSupabase = createMockSupabase({
    appSettings: [
      { key: 'post_order_global_video_enabled', value: 'true' },
      { key: 'post_order_global_video_url', value: '   ' },
    ],
  });

  const result = await resolvePostOrderVideoConfig({
    supabase: mockSupabase,
    serviceRecord: { id: 'svc-1', post_order_video_enabled: true, post_order_video_url: '' },
  });

  assert.equal(result, null);
});

test('resolveAndCreatePostOrderVideo persists pending watch and fails open on DB error', async () => {
  const okSupabase = createMockSupabase({
    appSettings: [
      { key: 'post_order_global_video_enabled', value: 'true' },
      { key: 'post_order_global_video_url', value: 'https://cdn.example.com/global.mp4' },
    ],
  });

  const created = await resolveAndCreatePostOrderVideo({
    supabase: okSupabase,
    userId: 'user-123',
    orderId: 'order-456',
    serviceRecord: { id: 'svc-1', post_order_video_enabled: false },
  });

  assert.equal(created.order_id, 'order-456');
  assert.equal(created.completed, false);
  assert.equal(okSupabase.upsertCalls.length, 1);
  assert.equal(okSupabase.upsertCalls[0].opts.onConflict, 'user_id,order_id');

  const errSupabase = createMockSupabase({
    appSettings: [
      { key: 'post_order_global_video_enabled', value: 'true' },
      { key: 'post_order_global_video_url', value: 'https://cdn.example.com/global.mp4' },
    ],
    upsertError: { message: 'relation does not exist' },
  });

  const fallback = await resolveAndCreatePostOrderVideo({
    supabase: errSupabase,
    userId: 'user-123',
    orderId: 'order-456',
  });
  assert.equal(fallback, null);
});
