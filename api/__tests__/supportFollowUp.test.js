import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  resolveOrderProvider,
  extractOrderIds,
  isBareOrderIdMessage,
  classifyComplaintIntent,
  evaluateDropEligibility,
} from '../utils/orderProviderRouter.js';
import {
  normalizeStyledText,
  parseServiceProfile,
  evaluateDropComplaint,
} from '../utils/serviceKnowledge.js';
import {
  isPrePurchaseServiceQuestion,
  isBalanceQuestion,
  detectWhatsAppStepRedirect,
  detectRepetitiveWaitingFollowUp,
  isIncompleteDeliveryReport,
  isNewIssueAfterClosure,
} from '../utils/supportContextHelpers.js';
import { shouldSkipInCode, parseAiJsonResponse } from '../support/ai-reply.js';
import { extractSearchKeywords } from '../utils/knowledgeRetriever.js';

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

describe('4. ERROR 15 — Complete Service Knowledge & Nuanced Conditions', () => {
  it('normalizes Unicode Small Caps & Bold service names (permanent / zero drop)', () => {
    const profile = parseServiceProfile({
      id: 'svc-1',
      name: '9k - 12k TikTok Views 🚀 ᴘᴇʀᴍᴀɴᴇɴᴛ ꜰᴏʀᴇᴠᴇʀ • ᴢᴇʀᴏ ᴅʀᴏᴘ ❤️',
      description: 'no drop',
    });
    assert.equal(profile.drop_tier, 'permanent');
    assert.equal(profile.is_refillable, true);
    assert.equal(profile.refill_period_days, 'lifetime');

    const boldProfile = parseServiceProfile({
      id: 'svc-2',
      name: 'Tiktok Followers 𝐏𝐄𝐑𝐌𝐀𝐍𝐄𝐍𝐓 𝐍𝐎 𝐃𝐑𝐎𝐏',
      description: '',
    });
    assert.equal(boldProfile.drop_tier, 'permanent');
    assert.equal(boldProfile.is_refillable, true);
  });

  it('enforces 60-day and 30-day refill periods accurately', () => {
    const svc60 = {
      id: 'svc-60',
      name: 'Tiktok Followers - Low Drop - any drops will be replaced for 60 days',
      description: 'If you lose any followers within 60 days, send your Order ID.',
    };
    const now = new Date('2026-12-29T18:00:00Z').getTime();

    // 10 days ago -> eligible
    const within = evaluateDropComplaint(
      { id: 'o1', order_id_queried: '3329944', completed_at: '2026-12-19T18:00:00Z' },
      svc60,
      'my followers dropped',
      now
    );
    assert.equal(within.action, 'queue_refill');
    assert.match(within.reply, /#3329944 has been submitted for refill/i);

    // 75 days ago -> expired
    const expired = evaluateDropComplaint(
      { id: 'o2', order_id_queried: '3329944', completed_at: '2026-10-15T18:00:00Z' },
      svc60,
      'my followers dropped',
      now
    );
    assert.equal(expired.action, 'refill_expired');
    assert.match(expired.reply, /60-day refill period/i);
  });

  it('understands 3-day video hide nuance and instructs hiding 2 more days', () => {
    const likesSvc = {
      id: 'svc-likes',
      name: 'TikTok Likes + Views',
      description: 'After your likes are completed: Hide the video to "Only Me" • Keep it hidden for 3 or 5 days.',
    };
    const res = evaluateDropComplaint(
      { id: 'o3', order_id_queried: '551122' },
      likesSvc,
      'I hid my video for three days, but my likes are still dropping'
    );
    assert.equal(res.action, 'hide_more_days');
    assert.equal(
      res.reply,
      'Please hide the video again for another 2 days. If the likes continue dropping, kindly contact us.'
    );
  });

  it('follows database when customer claims permanent but service is no-refill', () => {
    const noRefillSvc = {
      id: 'svc-nr',
      name: 'Tiktok Followers Fast',
      description: 'not guaranteed - it can drop - use page link not video link',
    };
    const res = evaluateDropComplaint(
      { id: 'o4', order_id_queried: '3329944' },
      noRefillSvc,
      'I bought permanent followers and they dropped!'
    );
    assert.equal(res.action, 'decline_recommend_permanent');
    assert.equal(res.profile.link_type_required, 'profile');
    assert.match(res.reply, /no-refill service/i);
  });
});

describe('5. Section 12 — WhatsApp Steps, Repetition Control, Incomplete Delivery & Re-Opening', () => {
  it('redirects deposit/buy/missing-deposit questions to the right homepage WhatsApp step', () => {
    assert.equal(detectWhatsAppStepRedirect('how do i deposit money?')?.step, 1);
    assert.equal(detectWhatsAppStepRedirect('how to buy followers')?.step, 2);
    const step4 = detectWhatsAppStepRedirect('i paid via momo but my deposit has not reflected');
    assert.equal(step4?.step, 4);
    assert.equal(step4?.queueDeposit, true);
  });

  it('handles repetitive waiting replies ("hmm", "okay", "really?") with one calm line', () => {
    const history = [
      { sender_role: 'user', content: 'my order is slow' },
      { sender_role: 'admin', content: 'Your order is still processing, kindly allow 1 to 6 hours.' },
    ];
    assert.match(detectRepetitiveWaitingFollowUp(history, 'hmm') || '', /Please allow the stated time/i);
    assert.match(detectRepetitiveWaitingFollowUp(history, 'okay') || '', /Please allow the stated time/i);
    assert.equal(detectRepetitiveWaitingFollowUp(history, '12328624'), null);
  });

  it('detects incomplete delivery on completed orders, pre-purchase questions, and balance queries', () => {
    assert.equal(isIncompleteDeliveryReport('it says completed but i only got 50 out of 200'), true);
    assert.equal(isPrePurchaseServiceQuestion('does tiktok permanent likes work?'), true);
    assert.equal(isBalanceQuestion('what is my wallet balance?'), true);
  });

  it('re-opens resolved chat on genuinely new issue, ignores closing "thanks"', () => {
    assert.equal(isNewIssueAfterClosure('thanks'), false);
    assert.equal(isNewIssueAfterClosure('ok thank you'), false);
    assert.equal(isNewIssueAfterClosure('12328624'), true);
    assert.equal(isNewIssueAfterClosure('I have another order that dropped'), true);
  });
});

describe('6. Context-Aware Silence (Conversation State)', () => {
  it('NEVER skips short replies ("ok", "yes please") when AI just asked a question or invited a reply', () => {
    const invitedHistory = [
      { sender_role: 'user', content: '164838676' },
      { sender_role: 'admin', content: 'Your order 164838676 is completed. If the views are no longer showing, tell me and I will help you.' },
      { sender_role: 'user', content: 'yes please' },
    ];
    assert.equal(shouldSkipInCode(invitedHistory, 'yes please'), false);

    const questionHistory = [
      { sender_role: 'user', content: '49645198, 3775501' },
      { sender_role: 'admin', content: 'Which order is it, 49645198 or 3775501?' },
      { sender_role: 'user', content: 'both' },
    ];
    assert.equal(shouldSkipInCode(questionHistory, 'both'), false);
  });

  it('skips pure closing filler ("ok", "thanks", "??") after AI already closed/handled the issue', () => {
    const closedHistory = [
      { sender_role: 'user', content: '12337549' },
      { sender_role: 'admin', content: 'Your order has been sent for speed up. It can take 1 to 6 hours.' },
      { sender_role: 'user', content: 'ok' },
    ];
    assert.equal(shouldSkipInCode(closedHistory, 'ok'), true);
    assert.equal(shouldSkipInCode(closedHistory, 'thanks'), true);
    assert.equal(shouldSkipInCode(closedHistory, '??'), true);
  });
});

describe('7. Multi-Source Knowledge Retriever & AI-Driven Silence', () => {
  it('extracts meaningful keywords and strips stop words / order IDs', () => {
    const kws = extractSearchKeywords('please my tiktok likes 12328624 are dropping');
    assert.deepEqual(kws, ['tiktok', 'likes', 'dropping']);
  });

  it('parses lookup_service and AI-decided empty reply silence cleanly', () => {
    const parsed = parseAiJsonResponse('{"reply":"","lookup":[],"lookup_service":["tiktok permanent followers"],"queue":[]}');
    assert.equal(parsed.reply, '');
    assert.deepEqual(parsed.lookup_service, ['tiktok permanent followers']);
    assert.deepEqual(parsed.queue, []);
  });
});

describe('8. Quote-Safe JSON Reply Parsing', () => {
  it('does not truncate reply when Claude emits unescaped double quotes like "Only Me"', () => {
    const brokenJson = '{"reply":"To hide your video, tap the three dots, select Privacy, and choose "Only Me".","lookup":[],"lookup_service":[],"queue":[]}';
    const parsed = parseAiJsonResponse(brokenJson);
    assert.equal(parsed.reply, 'To hide your video, tap the three dots, select Privacy, and choose "Only Me".');
  });
});

describe('9. Special Rule: TikTok Permanent Likes/Views with Tutorial Video', () => {
  it('detects range TikTok Permanent Likes/Views services and attaches default tutorial URL', () => {
    const p1 = parseServiceProfile({
      id: 'svc-range-1',
      name: '1k- 4k Permanent Tiktok Likes + 3K–10k Views Fast',
      description: 'No Drop Permanent - make sure you watch the vidoe on how to make the likes start',
    });
    assert.equal(p1.requires_tutorial_video, true);
    assert.equal(p1.tutorial_video_url, 'https://vt.tiktok.com/YSJHH5RBW8/');

    const p2 = parseServiceProfile({
      id: 'svc-range-2',
      name: '16K–20K PERMANENT TIKTOK VIEWS + FREE BONUS LIKES',
      description: 'please wtach the vidoe and accept the request',
    });
    assert.equal(p2.requires_tutorial_video, true);
  });

  it('uses custom post_order_video_url when post_order_video_enabled is true', () => {
    const p = parseServiceProfile({
      id: 'svc-custom-vid',
      name: 'TikTok Likes Custom',
      post_order_video_enabled: true,
      post_order_video_url: 'https://vt.tiktok.com/CUSTOM123/',
    });
    assert.equal(p.requires_tutorial_video, true);
    assert.equal(p.tutorial_video_url, 'https://vt.tiktok.com/CUSTOM123/');
  });

  it('does not trigger tutorial video rule for ordinary non-range services', () => {
    const p = parseServiceProfile({
      id: 'svc-normal',
      name: 'Tiktok Likes Fast',
      description: 'Instant start',
    });
    assert.equal(p.requires_tutorial_video, false);
    assert.equal(p.tutorial_video_url, null);
  });
});
