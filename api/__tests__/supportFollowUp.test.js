import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  resolveOrderProvider,
  extractOrderIds,
  isBareOrderIdMessage,
  classifyComplaintIntent,
  evaluateDropEligibility,
} from '../utils/orderProviderRouter.js';

describe('1. Provider Routing (Never Guesses)', () => {
  it('routes SMMGen order strictly to smmgen', () => {
    const res = resolveOrderProvider({ id: 'uuid-1', smmgen_order_id: '99838736' });
    assert.deepEqual(res, { provider_slug: 'smmgen', provider_order_id: '99838736' });
  });

  it('routes OldSMM order even when smmgen_order_id holds internal UUID placeholder', () => {
    const res = resolveOrderProvider({
      id: '8affe081-b6ee-446b-a17c-c79bb7a85ba2',
      smmgen_order_id: '8affe081-b6ee-446b-a17c-c79bb7a85ba2',
      oldsmm_order_id: '12328624',
    });
    assert.deepEqual(res, { provider_slug: 'oldsmm', provider_order_id: '12328624' });
  });

  it('routes SMMCost, JBSMMPanel, and dynamic providers accurately', () => {
    assert.deepEqual(
      resolveOrderProvider({ id: 'u2', smmcost_order_id: '551122' }),
      { provider_slug: 'smmcost', provider_order_id: '551122' }
    );
    assert.deepEqual(
      resolveOrderProvider({ id: 'u3', jbsmmpanel_order_id: '774411' }),
      { provider_slug: 'jbsmmpanel', provider_order_id: '774411' }
    );
    assert.deepEqual(
      resolveOrderProvider({ id: 'u4', dynamic_provider: 'FastPanel', dynamic_order_id: '880099' }),
      { provider_slug: 'fastpanel', provider_order_id: '880099' }
    );
  });

  it('returns null provider when unknown so it routes to Needs Review', () => {
    const res = resolveOrderProvider({
      id: '8affe081-b6ee-446b-a17c-c79bb7a85ba2',
      smmgen_order_id: '8affe081-b6ee-446b-a17c-c79bb7a85ba2',
    });
    assert.deepEqual(res, { provider_slug: null, provider_order_id: null });
  });
});

describe('2. Drop Eligibility (Service Name & Admin Override)', () => {
  it('queues Refill for Permanent, No Drop, and Non-Drop services', () => {
    assert.equal(evaluateDropEligibility({ service_name: 'TikTok Permanent Likes' }).action, 'queue_refill');
    assert.equal(evaluateDropEligibility({ service_name: 'IG Followers [No Drop]' }).action, 'queue_refill');
    assert.equal(evaluateDropEligibility({ service_name: 'TikTok Non-Drop Followers' }).action, 'queue_refill');
  });

  it('sends instructions for non-guaranteed Likes when description exists, else Needs Review', () => {
    const withDesc = evaluateDropEligibility(
      { service_name: 'TikTok Fast Likes' },
      { name: 'TikTok Fast Likes', description: 'Hide video to Only me for 3-5 days after completion.' }
    );
    assert.equal(withDesc.action, 'send_instructions');

    const noDesc = evaluateDropEligibility(
      { service_name: 'TikTok Fast Likes' },
      { name: 'TikTok Fast Likes', description: '' }
    );
    assert.equal(noDesc.action, 'needs_review');
  });

  it('declines and recommends permanent for non-guaranteed Followers', () => {
    const res = evaluateDropEligibility({ service_name: 'TikTok Cheap Followers' });
    assert.equal(res.action, 'decline_recommend_permanent');
  });

  it('respects admin ai_refill_override Force Yes and Force No', () => {
    const forceYes = evaluateDropEligibility(
      { service_name: 'TikTok Cheap Followers' },
      { name: 'TikTok Cheap Followers', ai_refill_override: true }
    );
    assert.equal(forceYes.action, 'queue_refill');

    const forceNo = evaluateDropEligibility(
      { service_name: 'TikTok Permanent Followers' },
      { name: 'TikTok Permanent Followers', ai_refill_override: false }
    );
    assert.equal(forceNo.action, 'decline_recommend_permanent');
  });
});

describe('3. Multi-ID Extraction & Broken English Intents', () => {
  it('extracts multiple order IDs from a single message', () => {
    const ids = extractOrderIds('please 12328624 and 99838736, 551122 my likes no come');
    assert.deepEqual(ids, ['12328624', '99838736', '551122']);
  });

  it('handles broken English speed up and cancel overriding speed up', () => {
    assert.equal(classifyComplaintIntent('my likes no dey come'), 'speed_up');
    assert.equal(classifyComplaintIntent('order 12328624 not coming cancel it please'), 'cancel');
    assert.equal(classifyComplaintIntent('my likes all has drop'), 'refill_drop');
    assert.equal(classifyComplaintIntent('i paid momo but balance not credited'), 'deposit');
  });

  it('treats bare Order ID as speed_up for pending/in-progress, otherwise asks', () => {
    assert.equal(isBareOrderIdMessage('12328624'), true);
    assert.equal(classifyComplaintIntent('12328624', 'in progress'), 'speed_up');
    assert.equal(classifyComplaintIntent('12328624', 'completed'), 'ask_what_wrong');
  });
});
