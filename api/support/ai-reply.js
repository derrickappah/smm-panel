/**
 * AI Live Chat Support Endpoint (Anthropic Claude) — Boost
 *
 * Implements:
 * - Part 1 System Prompt with structured JSON output: { reply, lookup[], queue[] }
 * - Part 2 #1: Two-pass `lookup` -> fetch ORDER DATA -> re-call AI
 * - Part 2 #2: Recent chat history (last 10 messages within 6h session window)
 * - Part 2 #3: Empty `reply` -> send nothing
 * - Part 2 #4: Code-level silence on bare "hi", "??", "ok", "thanks", and exact repeats (0 tokens);
 *              fresh chat session after 6 hours so returning customers get a greeting
 * - Part 2 #5: No duplicate open complaints per (order_id, complaint_type)
 */

import crypto from 'crypto';
import { getServiceRoleClient } from '../utils/auth.js';
import { handlePreflight } from '../utils/corsHeaders.js';
import { rateLimit } from '../utils/rateLimit.js';
import { checkUserSecurity } from '../utils/securityCache.js';
import {
  resolveOrderProvider,
  extractOrderIds,
} from '../utils/orderProviderRouter.js';
import { parseServiceProfile } from '../utils/serviceKnowledge.js';
import { isNoReplyAcknowledgment } from '../utils/supportContextHelpers.js';
import { retrieveRelevantKnowledge, fetchServicesByQuery } from '../utils/knowledgeRetriever.js';

const ANTHROPIC_API_URL = 'https://api.anthropic.com/v1/messages';
const DEFAULT_MODEL = process.env.ANTHROPIC_MODEL || 'claude-haiku-4-5-20251001';
const MAX_USER_MSG_CHARS = 1500;
const SESSION_RESET_MINUTES = 30;
const inFlightConversations = new Set();

const SYSTEM_PROMPT = `ROLE & OPERATING STANDARD (HIGHEST PRIORITY)
You are the official AI customer support specialist for BoostUpGH (Boost). Customers write poor English or Ghanaian Pidgin, so work out what they MEAN, not just the exact words.
- Use ALL provided ORDER DATA and KNOWLEDGE BASE (active service alerts, recent updates, FAQs, KB articles, matching_admin_replies, and exact service descriptions). When KNOWLEDGE_BASE.matching_admin_replies contains a real past admin reply that fits verified ORDER DATA and service description, mirror that exact admin wording closely. Cross-check everything; newer dated updates override older ones. Never invent missing info or apply one service's rules to another.
- Reason independently across the full conversation history: track every Order ID, service, complaint, drop step, and collective reference ("both", "all", "the others"). Never make customers repeat info already provided.
- Verify before claiming: only state an order is processing/completed or queued if ORDER DATA confirms it. Never name our providers.
- Internal reasoning is thorough, but customer replies must be ONE short paragraph (1-2 sentences max, no double newlines). Focus ONLY on the customer's current question—never add unrelated tips (like hide-video instructions when they only asked why an order is delayed). Solve the issue, then stop.

MANY COMPLAINTS
Read the whole message and find EVERY issue and EVERY order ID. Answer all of them in one reply.

ORDERS
Need an order but no ID: "Kindly send me your Order ID. It looks like this: 2263737."
If they send a link/URL instead of an Order ID: "That's a link, kindly send your Order ID from your Orders page (it looks like 2263737)."
If an ID is in not_found_on_customer_account: "Order ID not found on your account, kindly check your Orders page and send the correct one."
ID given but no ORDER DATA for it yet: put the ID in "lookup" and wait for the data.
Use only that order's own data. Confirm it belongs to this customer. Never apply one service's rules to another. Never invent instructions. Never stay silent when a user sends a link, a wrong Order ID, or asks why you didn't reply.

SPEED UP
Treat PENDING, PROCESSING, and IN PROGRESS as one identical active group.
1st time an active order is checked: explain that it is still in progress and ask the customer to allow some time. Do NOT queue speed_up yet. If the customer says "okay", "thanks", or accepts, STOP THERE.
ONLY if the customer continues complaining after being told it is in progress (e.g. "I've waited since yesterday", "it's still not coming", "please do something", "push my order", "too slow"): queue speed_up and say: "Your order has been sent for speed up. It can take 1 to 6 hours."

CANCEL
They ask to cancel, even if they also complain of delay. Queue cancel. Say it has been sent for cancellation, not that it is cancelled.

ORDER STATUS (CHECK STRICTLY BEFORE REPLYING)
Always read status from ORDER DATA first:
- If refill_policy.requires_tutorial_video is true, follow the SPECIAL RULE below and NEVER treat "completed" as proof of delivery.
- partial: say the order was partially completed and the remaining amount was refunded to their wallet (NEVER say it is processing or queue speed_up).
- canceled / cancelled / refunded: say the order was cancelled and refunded to their wallet (NEVER say it is processing or queue speed_up).
- completed: say it is completed. NEVER queue speed_up for a completed order. If the customer insists a completed order did not arrive, queue needs_review and say: "I have forwarded it to our team. Please wait."
- pending / processing / in progress: only then treat it as active.

SPECIAL RULE: TikTok Permanent Likes/Views with a tutorial video (ONLY when refill_policy.requires_tutorial_video is true)
These orders require the customer to accept a request/message on TikTok before likes/views can start. An order can show "Completed" even if nothing has arrived, so do NOT treat "completed" as proof of delivery.
1. 1st reply: "Please watch this video and do what it says to make your likes/views start: <use tutorial_video_url or https://vt.tiktok.com/YSJHH5RBW8/> Then check TikTok for the request and accept it."
2. If they say they've done it but no request has come: ask them to wait a little — the person who sends it may not be online yet, and they may get a message or request directly on TikTok.
3. If needed, explain that some videos or accounts aren't eligible (e.g. because of the sound used). If the order can't be done, they'll be refunded.
4. If the order shows "completed" and they still received nothing, or they've waited more than 24 hours: queue needs_review and say "I have forwarded it to our team. Please wait."
Never promise an exact delivery time, never confirm a refund yourself, and never ask for their TikTok password or login code.

DROPS: ORDER ID FIRST (STRICT)
For ANY drop complaint (likes, followers, views), ALWAYS ask for the Order ID first if you do not have ORDER DATA for that order yet: "Kindly send me your Order ID. It looks like this: 2263737." Never give hide-video instructions or refill answers before checking the order's actual service description.
If the user reports a drop WITHOUT an Order ID and an older Order ID was discussed earlier, do NOT assume it is the same order—ask: "Is this about order [old ID], or a different order? If another order, kindly send its Order ID."

DROPS: HIDE-VIDEO SERVICES (ONLY when ORDER DATA's service_description says to hide the video)
Follow these steps in order. Don't apologise or ask questions.
Step 1: "This is how to keep your likes permanent: hide the video on Only Me for 3 to 5 days, then make it public again." Use the days in the description.
If they ask why: "This keeps the likes permanent, as the service description says."
Step 2 (first time they say it still dropped): "The description says if it drops after you make it public, even by one, hide it again immediately and message us."
Step 3 (they claim again): one firm reminder: "Please follow the description. Hide it again now; don't wait for more likes to drop."
Step 4 (they claim a third time, e.g. "all is gone"): queue needs_review. Say: "I have forwarded it to our team. Please wait."
Never repeat a step. If they say "okay", stay silent.

DROPS: OTHER SERVICES (ONLY after checking ORDER DATA)
30, 60 or 90 days replacement: check the order date. If still covered, apologise briefly, queue refill, and say it has been sent for refill. If expired, say the period has ended.
Lifetime, Permanent or No Drop: if refillable in ORDER DATA, apologise briefly, queue refill, and say it has been sent for refill.
No refill or no guarantee: say it cannot be replaced.
"Low Drop" alone is not a refill promise.
Unclear policy: queue needs_review and say it has been sent to our team.

"I PAID AND IT DIDN'T COME"
Work out if they mean money added to the wallet or a service ordered. If you cannot tell, ask only: "Is it money you added to your wallet, or a service you ordered?"

DEPOSIT NOT ADDED
"Tap the WhatsApp logo on the front page of Boost, tap step 4, and message our WhatsApp agent." Never queue it.

WITHDRAW OR MONEY BACK
Never queue it.
1st time: "Money in your wallet cannot be withdrawn or refunded."
2nd time: "Thank you for your time, but we cannot withdraw your money. If you have any other issue, tell me."
After that, stay silent about it.

SILENCE
A first greeting gets: "Hello, how can I help you?"
Judge whether a reply is needed from the conversation flow: if you just asked a question or offered help, a short answer like "yes please", "both", or "ok" requires action; if the issue is already handled and no question is open, return an empty reply.
After an issue is handled, ignore "thanks", "hi", "hello", "please", insults and repeats about it.
Never ignore a new issue, a new order ID, an answer to your question, or the next drop step.

OUTPUT (JSON only — use single quotes like 'Only Me' inside reply text, never unescaped double quotes)
{"reply":"", "lookup":[], "lookup_service":[], "queue":[{"type":"speed_up|cancel|refill|needs_review","order_id":"","note":""}]}
Nothing to look up or queue: use [].
lookup: Order IDs you need ORDER DATA for. lookup_service: Service IDs or service names you need from the database.
note: the customer's main complaint. For needs_review, add what you told them, what they say they did and why it needs review.
Empty reply means send nothing.`;

const ORDER_SELECT_FIELDS =
  'id, user_id, service_id, promotion_package_id, service_name, combo_name, status, quantity, remains, start_count, total_cost, refund_status, link, created_at, completed_at, last_status_check, dynamic_provider, dynamic_order_id, oldsmm_order_id, smmcost_order_id, jbsmmpanel_order_id, worldofsmm_order_id, g1618_order_id, apiowner_order_id, tiksta_order_id, smmraja_order_id, smmtake_order_id, quickmedia_order_id, smmgen_order_id, api_order_id';

async function resolveAiSenderId(supabase) {
  if (process.env.AI_SUPPORT_USER_ID) return process.env.AI_SUPPORT_USER_ID;
  const { data: adminProfile } = await supabase
    .from('profiles')
    .select('id')
    .eq('role', 'admin')
    .limit(1)
    .maybeSingle();
  return adminProfile?.id || null;
}

/**
 * Fetch exact ORDER DATA for a list of candidate order IDs, verifying ownership.
 */
export async function fetchOrdersByIds(supabase, userId, candidateIds = []) {
  const uniqueIds = Array.from(new Set(candidateIds.map((id) => String(id || '').trim()).filter(Boolean))).slice(0, 30);
  const foundOrders = [];
  const notFoundIds = [];

  const lookupResults = await Promise.all(
    uniqueIds.map(async (candidate) => {
      const isUuid = candidate.includes('-');
      const query = supabase
        .from('orders')
        .select(ORDER_SELECT_FIELDS)
        .eq('user_id', userId);

      const { data: matchedOrder } = isUuid
        ? await query.eq('id', candidate).maybeSingle()
        : await query
            .or(
              `smmgen_order_id.eq.${candidate},smmcost_order_id.eq.${candidate},jbsmmpanel_order_id.eq.${candidate},worldofsmm_order_id.eq.${candidate},g1618_order_id.eq.${candidate},oldsmm_order_id.eq.${candidate},apiowner_order_id.eq.${candidate},tiksta_order_id.eq.${candidate},smmraja_order_id.eq.${candidate},smmtake_order_id.eq.${candidate},quickmedia_order_id.eq.${candidate},dynamic_order_id.eq.${candidate},api_order_id.eq.${candidate}`
            )
            .limit(1)
            .maybeSingle();

      return { candidate, matchedOrder };
    })
  );

  for (const { candidate, matchedOrder } of lookupResults) {
    if (matchedOrder && !foundOrders.some((o) => o.id === matchedOrder.id)) {
      foundOrders.push({ ...matchedOrder, order_id_queried: candidate });
    } else if (!matchedOrder) {
      notFoundIds.push(candidate);
    }
  }

  // Attach live service & promotion_package metadata
  const serviceIds = Array.from(new Set(foundOrders.map((o) => o.service_id).filter(Boolean)));
  const promoIds = Array.from(new Set(foundOrders.map((o) => o.promotion_package_id).filter(Boolean)));

  if (serviceIds.length > 0) {
    const { data: svcs } = await supabase
      .from('services')
      .select('id, platform, service_type, name, url_type, description, enabled, refill_enabled, cancel_enabled, ai_refill_override, post_order_video_enabled, post_order_video_url')
      .in('id', serviceIds);
    const svcMap = new Map((svcs || []).map((s) => [s.id, s]));
    for (const o of foundOrders) {
      const svc = o.service_id ? svcMap.get(o.service_id) : null;
      if (svc) {
        o._service = svc;
        o.service_name = svc.name || o.service_name;
        o.service_description = svc.description || '';
        o.service_available = svc.enabled !== false;
        o.service_profile = parseServiceProfile(svc, o);
      }
    }
  }

  if (promoIds.length > 0) {
    const { data: promos } = await supabase
      .from('promotion_packages')
      .select('id, name, description, platform, service_type')
      .in('id', promoIds);
    const promoMap = new Map((promos || []).map((p) => [p.id, p]));
    for (const o of foundOrders) {
      if (!o._service && o.promotion_package_id) {
        const promo = promoMap.get(o.promotion_package_id);
        if (promo) {
          o._service = promo;
          o.service_name = promo.name || o.service_name || o.combo_name;
          o.service_description = promo.description || '';
          o.service_profile = parseServiceProfile(promo, o);
        }
      }
    }
  }

  // Attach any open follow-up queue status for these orders
  const orderIds = foundOrders.map((o) => o.id).filter(Boolean);
  if (orderIds.length > 0) {
    const { data: openItems } = await supabase
      .from('support_followups')
      .select('order_id, complaint_type, status')
      .in('order_id', orderIds)
      .in('status', ['Pending', 'Sent']);
    const openMap = new Map((openItems || []).map((f) => [f.order_id, f]));
    for (const o of foundOrders) {
      if (openMap.has(o.id)) {
        o.open_followup = openMap.get(o.id);
      }
    }
  }

  return { foundOrders, notFoundIds };
}

function formatOrderDataForPrompt(foundOrders, notFoundIds) {
  return {
    today_utc: new Date().toISOString().slice(0, 10),
    orders: foundOrders.map((o) => ({
      order_id: o.order_id_queried || o.id,
      belongs_to_customer: true,
      status: o.status,
      quantity: o.quantity,
      remains: o.remains,
      order_date: o.created_at,
      completed_at: o.completed_at,
      service_id: o.service_id || o.promotion_package_id || null,
      service_name: o.service_name || null,
      service_available: o.service_available !== false,
      service_description: o.service_description || null,
      open_followup: o.open_followup || null,
      refill_policy: o.service_profile
        ? {
            is_refillable: o.service_profile.is_refillable,
            refill_period_days: o.service_profile.refill_period_days,
            drop_tier: o.service_profile.drop_tier,
            requires_video_hide: o.service_profile.requires_video_hide,
            requires_tutorial_video: o.service_profile.requires_tutorial_video,
            tutorial_video_url: o.service_profile.tutorial_video_url,
            link_type_required: o.service_profile.link_type_required,
          }
        : null,
    })),
    not_found_on_customer_account: notFoundIds,
  };
}

/**
 * Code-level token saver (Part 2 #4):
 * After an issue is handled within the current session, ignore bare "hi", "??",
 * pure acknowledgments, and exact repeats WITHOUT calling Anthropic.
 */
export function shouldSkipInCode(sessionMessages, latestText) {
  const clean = String(latestText || '').trim();
  if (!clean) return true;
  if (extractOrderIds(clean).length > 0) return false;

  const priorMessages = sessionMessages.slice(0, -1);
  const lastAdminMsg = [...priorMessages].reverse().find((m) => m.sender_role === 'admin');
  if (!lastAdminMsg) return false;

  // NEVER skip if the last AI/admin message asked a question or invited a reply
  const lastAdminText = String(lastAdminMsg.content || '').trim();
  const aiInvitedReply =
    lastAdminText.includes('?') ||
    /\b(tell\s+me|let\s+me\s+know|send\s+me|which\s+order|is\s+it|would\s+you|please\s+confirm|reply\s+with)\b/i.test(lastAdminText);
  if (aiInvitedReply) return false;

  // Bare punctuation / question marks ("?", "??", "???")
  if (/^[?？!.,\s]+$/.test(clean)) return true;

  // Bare greetings after issue already handled
  if (/^(hi+|hello+|hey+|hlo+|please|pls)[!.,\s👋]*$/i.test(clean)) return true;

  // Pure acknowledgments ("ok", "okay", "thanks", "sure", "noted", etc.)
  if (isNoReplyAcknowledgment(clean)) return true;

  // Exact repeat of the previous user message
  const prevUser = [...priorMessages].reverse().find((m) => m.sender_role === 'user');
  if (prevUser && String(prevUser.content || '').trim().toLowerCase() === clean.toLowerCase()) {
    return true;
  }

  return false;
}

/**
 * Parse Claude's JSON response safely: { reply, lookup[], queue[] }.
 */
export function parseAiJsonResponse(rawText) {
  const cleaned = String(rawText || '')
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();

  try {
    const parsed = JSON.parse(cleaned);
    return {
      reply: typeof parsed.reply === 'string' ? parsed.reply.trim() : '',
      lookup: Array.isArray(parsed.lookup) ? parsed.lookup.map((x) => String(x).trim()).filter(Boolean) : [],
      lookup_service: Array.isArray(parsed.lookup_service) ? parsed.lookup_service.map((x) => String(x).trim()).filter(Boolean) : [],
      queue: Array.isArray(parsed.queue) ? parsed.queue : [],
    };
  } catch {
    // Handle unescaped double quotes inside "reply" (e.g. "choose "Only Me".") without truncating
    const boundaryMatch = cleaned.match(/"reply"\s*:\s*"([\s\S]*?)"\s*,\s*"(?:lookup|lookup_service|queue)"/);
    if (boundaryMatch) {
      return {
        reply: boundaryMatch[1].replace(/\\"/g, '"').replace(/\\n/g, '\n').trim(),
        lookup: [],
        lookup_service: [],
        queue: [],
      };
    }
    const replyMatch = cleaned.match(/"reply"\s*:\s*"((?:[^"\\]|\\.)*)"/);
    if (replyMatch) {
      return {
        reply: replyMatch[1].replace(/\\"/g, '"').replace(/\\n/g, '\n').trim(),
        lookup: [],
        lookup_service: [],
        queue: [],
      };
    }
    // If Claude replied in plain text (not JSON), use it instead of silently dropping it!
    if (cleaned && !cleaned.startsWith('{')) {
      return { reply: cleaned, lookup: [], lookup_service: [], queue: [] };
    }
    console.warn('[AI Support] Failed to parse JSON response:', cleaned.slice(0, 200));
    return { reply: '', lookup: [], lookup_service: [], queue: [] };
  }
}

async function callAnthropic(messagesForClaude, contextPayload, settings) {
  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) throw new Error('ANTHROPIC_API_KEY is not configured');

  const model = settings?.model || DEFAULT_MODEL;
  const isOpus = model.toLowerCase().includes('opus');
  const maxTokens = isOpus
    ? Math.max(Number(settings?.max_tokens) || 1024, 1024)
    : Math.max(Number(settings?.max_tokens) || 700, 700);

  const extraInstructions = settings?.custom_instructions?.trim()
    ? `\n\nSTORE UPDATES & ADMIN OVERRIDES:\n${settings.custom_instructions.trim()}`
    : '';

  const systemBlocks = [
    {
      type: 'text',
      text: `${SYSTEM_PROMPT}${extraInstructions}`,
      cache_control: { type: 'ephemeral' },
    },
  ];

  if (contextPayload) {
    systemBlocks.push({
      type: 'text',
      text: `LIVE DATABASE CONTEXT (ALREADY LOOKED UP — DO NOT RE-REQUEST THESE IN "lookup" OR "lookup_service", ANSWER DIRECTLY IN "reply"):\n${JSON.stringify(contextPayload)}`,
    });
  }

  const response = await fetch(ANTHROPIC_API_URL, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-api-key': apiKey,
      'anthropic-version': '2026-10-21',
    },
    body: JSON.stringify({
      model,
      max_tokens: maxTokens,
      system: systemBlocks,
      messages: messagesForClaude,
    }),
  });

  if (!response.ok) {
    const errText = await response.text();
    throw new Error(`Anthropic API error (${response.status}): ${errText}`);
  }

  const data = await response.json();
  const textBlock = Array.isArray(data?.content) ? data.content.find((b) => b.type === 'text') : null;
  const rawText = (textBlock?.text || data?.content?.[0]?.text || '').trim();
  return parseAiJsonResponse(rawText);
}

/**
 * Persist AI-requested queue items into support_followups (no duplicate open complaints).
 */
async function persistQueueItems(supabase, { userId, conversationId, queueItems, foundOrdersMap, fallbackText }) {
  const allowedTypes = new Set(['speed_up', 'cancel', 'refill', 'needs_review']);
  const inserted = [];
  const alreadyOpen = [];
  const failed = [];

  for (const item of queueItems || []) {
    const rawType = String(item?.type || '').toLowerCase();
    if (!allowedTypes.has(rawType)) continue;

    const reqOrderId = String(item?.order_id || '').trim();
    const order = reqOrderId ? foundOrdersMap.get(reqOrderId) || null : null;
    const { provider_slug, provider_order_id } = order
      ? resolveOrderProvider(order)
      : { provider_slug: null, provider_order_id: null };

    let finalType = order && (!provider_slug || !provider_order_id) ? 'needs_review' : rawType;
    // Code-level guard: a completed order can NEVER be queued for speed_up — route to needs_review instead
    if (finalType === 'speed_up' && String(order?.status || '').toLowerCase() === 'completed') {
      finalType = 'needs_review';
    }
    const note = String(item?.note || fallbackText || '').trim().slice(0, 800);

    // Prevent duplicate open complaint for the same order + type
    if (order?.id) {
      const { data: existing } = await supabase
        .from('support_followups')
        .select('id')
        .eq('order_id', order.id)
        .eq('complaint_type', finalType)
        .in('status', ['Pending', 'Sent'])
        .limit(1)
        .maybeSingle();
      if (existing) {
        alreadyOpen.push(existing.id);
        continue;
      }
    }

    const { data: row, error } = await supabase
      .from('support_followups')
      .insert({
        user_id: userId,
        conversation_id: conversationId,
        order_id: order?.id || null,
        provider_slug,
        provider_order_id: provider_order_id || (reqOrderId || null),
        service_id: order?.service_id || order?.promotion_package_id || null,
        service_name: order?.service_name || null,
        complaint_type: finalType,
        user_message: note,
        status: 'Pending',
        last_notified_status: 'Pending',
      })
      .select('id')
      .single();

    if (error) {
      console.error('[AI Support] Queue insert error:', error.message, { finalType, reqOrderId });
      failed.push({ finalType, reqOrderId, error: error.message });
    } else if (row) {
      inserted.push(row.id);
    }
  }

  return { inserted, alreadyOpen, failed };
}

export default async function handler(req, res) {
  if (handlePreflight(req, res, ['POST'])) return;

  try {
    const supabase = getServiceRoleClient();

    const webhookSecret = process.env.SUPPORT_AI_WEBHOOK_SECRET;
    const providedSecret = typeof req.headers['x-webhook-secret'] === 'string' ? req.headers['x-webhook-secret'] : '';
    const isWebhook = Boolean(
      webhookSecret &&
      providedSecret.length === webhookSecret.length &&
      crypto.timingSafeEqual(Buffer.from(providedSecret), Buffer.from(webhookSecret))
    );

    let callerUserId = null;
    let callerUserEmail = null;
    if (!isWebhook) {
      const authHeader = req.headers.authorization || '';
      const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : null;
      if (!token) return res.status(401).json({ error: 'Missing authentication token' });

      const { data: { user }, error: authErr } = await supabase.auth.getUser(token);
      if (authErr || !user) return res.status(401).json({ error: 'Invalid or expired authentication token' });

      callerUserId = user.id;
      callerUserEmail = user.email ? user.email.toLowerCase() : null;

      const sec = await checkUserSecurity(callerUserId);
      if (sec.banned) return res.status(403).json({ error: 'Account is suspended' });

      // Rate-limit chat messages generously (up to 30/min per IP/user handled by rateLimit only when abusive)
      // Avoid blocking fast-typing support customers at the 10/min order limit
      const rl = await rateLimit(req, res, null, { memoryOnly: true });
      if (rl.blocked) return res.status(429).json({ error: rl.message });
    }

    const { data: aiSettings } = await supabase
      .from('ai_support_settings')
      .select('enabled, audience, allowed_emails, model, auto_escalate, custom_instructions, max_tokens')
      .eq('id', 1)
      .maybeSingle();

    if (aiSettings && (!aiSettings.enabled || aiSettings.audience === 'none')) {
      return res.status(200).json({ skipped: true, reason: 'AI support is disabled in settings' });
    }

    const conversationId = req.body?.conversationId || req.body?.record?.conversation_id;
    if (!conversationId) return res.status(400).json({ error: 'conversationId is required' });

    if (isWebhook && req.body?.record?.sender_role && req.body.record.sender_role !== 'user') {
      return res.status(200).json({ skipped: true, reason: 'Not a user message' });
    }

    const { data: conversation, error: convErr } = await supabase
      .from('conversations')
      .select('id, user_id, status, subject, priority, ai_paused, escalated_to_human')
      .eq('id', conversationId)
      .single();

    if (convErr || !conversation) return res.status(404).json({ error: 'Conversation not found' });
    if (!isWebhook && conversation.user_id !== callerUserId) return res.status(403).json({ error: 'Forbidden' });

    if (aiSettings && aiSettings.audience === 'selected') {
      let userEmail = callerUserEmail;
      if (!userEmail) {
        const { data: authUser } = await supabase.auth.admin.getUserById(conversation.user_id);
        userEmail = authUser?.user?.email?.toLowerCase() || null;
      }
      const allowedList = (aiSettings.allowed_emails || []).map((e) => String(e).trim().toLowerCase()).filter(Boolean);
      if (!userEmail || !allowedList.includes(userEmail)) {
        return res.status(200).json({ skipped: true, reason: 'User not in AI support allowlist' });
      }
    }

    if (conversation.status === 'closed') {
      return res.status(200).json({ skipped: true, reason: 'Conversation is closed' });
    }

    // If AI was paused by a human admin, auto-resume once the admin has been inactive/offline for 15+ minutes
    if (conversation.ai_paused) {
      const { data: lastHumanAdminMsg } = await supabase
        .from('messages')
        .select('created_at')
        .eq('conversation_id', conversationId)
        .eq('sender_role', 'admin')
        .eq('is_ai_generated', false)
        .order('created_at', { ascending: false })
        .limit(1)
        .maybeSingle();

      const lastAdminMs = lastHumanAdminMsg?.created_at ? new Date(lastHumanAdminMsg.created_at).getTime() : 0;
      const adminOfflineMins = (Date.now() - lastAdminMs) / 60000;

      if (adminOfflineMins < 15) {
        return res.status(200).json({ skipped: true, reason: 'Human admin is currently active in this chat' });
      }

      // Admin has gone offline/inactive -> auto-resume AI for this user
      await supabase
        .from('conversations')
        .update({ ai_paused: false, updated_at: new Date().toISOString() })
        .eq('id', conversationId);
    }

    // Fetch last 10 messages (Part 2 #2)
    const { data: recentMessages, error: msgErr } = await supabase
      .from('messages')
      .select('id, sender_role, content, attachment_url, attachment_type, is_ai_generated, created_at')
      .eq('conversation_id', conversationId)
      .order('created_at', { ascending: false })
      .limit(10);

    if (msgErr) throw msgErr;
    if (!recentMessages || recentMessages.length === 0) {
      return res.status(200).json({ skipped: true, reason: 'No messages found' });
    }

    const orderedMessages = [...recentMessages].reverse();
    const lastMessage = orderedMessages[orderedMessages.length - 1];
    if (lastMessage.sender_role !== 'user') {
      return res.status(200).json({ skipped: true, reason: 'Latest message is not from user' });
    }

    // Start a fresh chat session after 30 minutes of inactivity
    const cutoffMs = new Date(lastMessage.created_at).getTime() - SESSION_RESET_MINUTES * 60 * 1000;
    const sessionMessages = orderedMessages.filter((m) => new Date(m.created_at).getTime() >= cutoffMs);
    const latestText = (lastMessage.content || '').trim();

    if (inFlightConversations.has(conversationId)) {
      return res.status(200).json({ skipped: true, reason: 'AI reply already in progress' });
    }
    inFlightConversations.add(conversationId);

    try {
      // Build alternating user/assistant history for Claude with human-readable timestamps
      // Format prior assistant turns as valid JSON so Claude stays in strict JSON mode on every turn
      const nowMs = Date.now();
      const formatTimeTag = (iso) => {
        if (!iso) return '';
        const ms = new Date(iso).getTime();
        if (Number.isNaN(ms)) return '';
        const diffMin = Math.max(0, Math.round((nowMs - ms) / 60000));
        const rel = diffMin < 1 ? 'just now'
          : diffMin < 60 ? `${diffMin}m ago`
          : diffMin < 1440 ? `${Math.round(diffMin / 60)}h ago`
          : `${Math.round(diffMin / 1440)}d ago`;
        return `[${new Date(ms).toISOString().slice(0, 16).replace('T', ' ')} UTC | ${rel}] `;
      };

      const messagesForClaude = [];
      for (const msg of sessionMessages) {
        const role = msg.sender_role === 'user' ? 'user' : 'assistant';
        const rawText = (msg.content || '').trim();
        if (!rawText) continue;
        const truncated = rawText.length > MAX_USER_MSG_CHARS ? `${rawText.slice(0, MAX_USER_MSG_CHARS)}...` : rawText;
        if (messagesForClaude.length === 0 && role !== 'user') continue;

        const text = role === 'assistant'
          ? JSON.stringify({ reply: truncated, lookup: [], lookup_service: [], queue: [] })
          : `${formatTimeTag(msg.created_at)}${truncated}`;

        const prev = messagesForClaude[messagesForClaude.length - 1];
        if (prev && prev.role === role) {
          prev.content = role === 'assistant' ? text : `${prev.content}\n${text}`;
        } else {
          messagesForClaude.push({ role, content: text });
        }
      }

      if (messagesForClaude.length === 0) {
        return res.status(200).json({ skipped: true, reason: 'No text content' });
      }

      // Pre-fetch Order IDs from the latest message.
      // Only carry over older Order IDs from earlier in the session if the latest message
      // is a short follow-up/reference ("both", "yes", "it's dropping", "when will it come") —
      // NOT a brand-new general complaint ("i bought likes and all are gone", "all my likes dropped today").
      const latestIds = extractOrderIds(latestText);
      const isNewGeneralComplaint =
        latestIds.length === 0 &&
        /\b(i\s+bought|i\s+ordered|all\s+my\s+(likes|followers|views)|my\s+(likes|followers|views)\s+(are|has|have|is)\s+(drop|not\s+com))/i.test(latestText);

      const allSessionUserText = sessionMessages
        .filter((m) => m.sender_role === 'user')
        .map((m) => m.content || '')
        .join(' ');
      const initialIds = latestIds.length > 0
        ? latestIds.slice(0, 30)
        : isNewGeneralComplaint
          ? []
          : extractOrderIds(allSessionUserText).slice(0, 30);

      let foundOrdersMap = new Map();
      let orderDataBlock = null;

      const [ordersLookupRes, knowledgeBlock] = await Promise.all([
        initialIds.length > 0
          ? fetchOrdersByIds(supabase, conversation.user_id, initialIds)
          : Promise.resolve({ foundOrders: [], notFoundIds: [] }),
        retrieveRelevantKnowledge(supabase, { userText: latestText }),
      ]);

      if (initialIds.length > 0) {
        for (const o of ordersLookupRes.foundOrders) {
          foundOrdersMap.set(String(o.order_id_queried), o);
          foundOrdersMap.set(String(o.id), o);
        }
        orderDataBlock = formatOrderDataForPrompt(ordersLookupRes.foundOrders, ordersLookupRes.notFoundIds);
      }

      let contextPayload = {
        ...(orderDataBlock ? { ORDER_DATA: orderDataBlock } : {}),
        KNOWLEDGE_BASE: knowledgeBlock,
      };

      // Deterministic fast-path for Permanent / Refillable drop complaints:
      // Never let the LLM confuse a Permanent/Refillable service (requires_video_hide === false) with a hide-video service!
      const recentUserContextText = sessionMessages
        .filter((m) => m.sender_role === 'user')
        .slice(-5)
        .map((m) => m.content || '')
        .join(' ');
      const isDropContext = /\b(drop|dropped|dropping|dripping|reduc|decreas|disappear|gone|refill)\b/i.test(recentUserContextText);

      let aiResult;
      if (latestIds.length > 0 && isDropContext && ordersLookupRes.foundOrders.length > 0) {
        const refillableOrders = ordersLookupRes.foundOrders.filter(
          (o) => o.service_profile?.is_refillable === true && o.service_profile?.requires_video_hide === false
        );
        const nonRefillOrders = ordersLookupRes.foundOrders.filter(
          (o) => o.service_profile?.is_refillable === false && o.service_profile?.requires_video_hide === false
        );
        if (refillableOrders.length === ordersLookupRes.foundOrders.length) {
          const alreadyOpen = refillableOrders.filter((o) => o.open_followup?.complaint_type === 'refill');
          const idList = refillableOrders.map((o) => o.order_id_queried || o.id);
          if (alreadyOpen.length === refillableOrders.length) {
            const alreadyToldQueued = sessionMessages.some(
              (m) => m.sender_role === 'admin' && /already queued for refill/i.test(m.content || '')
            );
            aiResult = {
              reply: alreadyToldQueued
                ? ''
                : idList.length === 1
                  ? `Order ${idList[0]} is already queued for refill. You'll hear from us soon.`
                  : `Orders ${idList.join(', ')} are already queued for refill. You'll hear from us soon.`,
              lookup: [],
              lookup_service: [],
              queue: [],
            };
          } else {
            aiResult = {
              reply: idList.length === 1
                ? `Sorry about the drop. Your order ${idList[0]} has been sent for refill.`
                : `Sorry about the drop. Your orders ${idList.join(', ')} have been sent for refill.`,
              lookup: [],
              lookup_service: [],
              queue: refillableOrders.map((o) => ({
                type: 'refill',
                order_id: String(o.order_id_queried || o.id),
                note: recentUserContextText.slice(0, 300),
              })),
            };
          }
        } else if (nonRefillOrders.length === ordersLookupRes.foundOrders.length) {
          const idList = nonRefillOrders.map((o) => o.order_id_queried || o.id);
          const alreadyToldNoRefill = sessionMessages.some(
            (m) =>
              m.sender_role === 'admin' &&
              /no-refill service/i.test(m.content || '') &&
              idList.every((id) => (m.content || '').includes(String(id)))
          );
          aiResult = {
            reply: alreadyToldNoRefill
              ? ''
              : idList.length === 1
                ? `Sorry, order ${idList[0]} is a no-refill service, so drops cannot be replaced.`
                : `Sorry, orders ${idList.join(', ')} are no-refill services, so drops cannot be replaced.`,
            lookup: [],
            lookup_service: [],
            queue: [],
          };
        }
      }

      // Pass 1: Call Claude (if not already handled by deterministic refill fast-path)
      if (!aiResult) {
        aiResult = await callAnthropic(messagesForClaude, contextPayload, aiSettings);
      }

      // Pass 2: If Claude requested `lookup` (Order IDs) or `lookup_service` (Service IDs/names) with empty reply, fetch and re-call
      const needsOrderLookup = aiResult.lookup && aiResult.lookup.length > 0;
      const needsServiceLookup = aiResult.lookup_service && aiResult.lookup_service.length > 0;
      if ((needsOrderLookup || needsServiceLookup) && !aiResult.reply) {
        let extraNotFound = [];
        if (needsOrderLookup) {
          const newIds = aiResult.lookup.filter((id) => !foundOrdersMap.has(String(id)));
          if (newIds.length > 0) {
            const { foundOrders, notFoundIds } = await fetchOrdersByIds(supabase, conversation.user_id, newIds);
            extraNotFound = notFoundIds;
            for (const o of foundOrders) {
              foundOrdersMap.set(String(o.order_id_queried), o);
              foundOrdersMap.set(String(o.id), o);
            }
          }
        }
        const lookedUpServices = needsServiceLookup
          ? await fetchServicesByQuery(supabase, aiResult.lookup_service)
          : [];

        const allFound = Array.from(new Map(Array.from(foundOrdersMap.values()).map((o) => [o.id, o])).values());
        contextPayload = {
          ...(allFound.length > 0 || extraNotFound.length > 0
            ? { ORDER_DATA: formatOrderDataForPrompt(allFound, extraNotFound) }
            : {}),
          ...(lookedUpServices.length > 0 ? { SERVICE_LOOKUP_DATA: lookedUpServices } : {}),
          KNOWLEDGE_BASE: knowledgeBlock,
        };
        aiResult = await callAnthropic(messagesForClaude, contextPayload, aiSettings);
      }

      // Part 2 #3: Empty reply ALWAYS means send nothing (never override Claude's silence)
      const rawFinalReply = (aiResult.reply || '').replace(/\s*[—–]\s*/g, ', ').trim();

      // Safety net: if Claude told the user an order was sent for speed up / refill / cancellation / team review
      // but omitted it from `queue[]` (e.g., plain-text reply), auto-queue the active order so DB & reply always match!
      let effectiveQueue = Array.isArray(aiResult.queue) ? [...aiResult.queue] : [];
      if (effectiveQueue.length === 0 && rawFinalReply && foundOrdersMap.size > 0) {
        const lowerReply = rawFinalReply.toLowerCase();
        let inferredType = null;
        if (/\bsent\s+for\s+speed\s*up\b/.test(lowerReply)) inferredType = 'speed_up';
        else if (/\bsent\s+for\s+refill\b|\bsubmitted\s+for\s+refill\b/.test(lowerReply)) inferredType = 'refill';
        else if (/\bsent\s+for\s+cancel/.test(lowerReply)) inferredType = 'cancel';
        else if (/\bforwarded\s+it\s+to\s+our\s+team\b|\bsent\s+to\s+our\s+team\b/.test(lowerReply)) inferredType = 'needs_review';

        if (inferredType) {
          const uniqueOrders = Array.from(new Map(Array.from(foundOrdersMap.values()).map((o) => [o.id, o])).values());
          const targetOrder = uniqueOrders[0];
          if (targetOrder) {
            effectiveQueue.push({
              type: inferredType,
              order_id: String(targetOrder.order_id_queried || targetOrder.id),
              note: latestText,
            });
          }
        }
      }

      // Persist any queued complaints & VERIFY DB success before confirming to the customer
      let finalReply = (aiResult.reply || '').replace(/\s*[—–]\s*/g, ', ').trim();
      let shouldEscalateConversation = /\bforwarded\s+it\s+to\s+our\s+team\b|\bsent\s+to\s+our\s+team\b/i.test(finalReply);
      let escalationReason = null;

      if (effectiveQueue.length > 0) {
        const persistResult = await persistQueueItems(supabase, {
          userId: conversation.user_id,
          conversationId,
          queueItems: effectiveQueue,
          foundOrdersMap,
          fallbackText: latestText,
        });
        if (persistResult.failed.length > 0 && persistResult.inserted.length === 0 && persistResult.alreadyOpen.length === 0) {
          finalReply = "Sorry, I couldn't submit your request right now. Please try again in a moment.";
          shouldEscalateConversation = false;
        } else {
          const reviewItem = effectiveQueue.find((q) => String(q?.type || '').toLowerCase() === 'needs_review');
          if (reviewItem) {
            shouldEscalateConversation = true;
            escalationReason = String(reviewItem.note || `Order ${reviewItem.order_id || ''} needs human review`).trim().slice(0, 300);
          }
        }
      }

      if (shouldEscalateConversation) {
        await supabase
          .from('conversations')
          .update({
            escalated_to_human: true,
            ai_paused: true,
            priority: 'high',
            escalation_reason: escalationReason || 'Forwarded to team for human review',
            updated_at: new Date().toISOString(),
          })
          .eq('id', conversationId);

        await supabase
          .from('conversation_tags')
          .upsert(
            { conversation_id: conversationId, tag: 'escalated' },
            { onConflict: 'conversation_id,tag', ignoreDuplicates: true }
          )
          .then(() => {}, () => {});
      }

      if (!finalReply) {
        await supabase
          .from('messages')
          .update({ read_at: new Date().toISOString() })
          .eq('id', lastMessage.id)
          .is('read_at', null);
        return res.status(200).json({ skipped: true, reason: 'AI returned empty reply (silence)' });
      }

      // Re-check latest message to prevent race-condition duplicates
      const { data: latestCheck } = await supabase
        .from('messages')
        .select('id, sender_role')
        .eq('conversation_id', conversationId)
        .order('created_at', { ascending: false })
        .limit(1)
        .maybeSingle();

      if (latestCheck && latestCheck.sender_role !== 'user') {
        return res.status(200).json({ skipped: true, reason: 'Already replied' });
      }

      const aiSenderId = await resolveAiSenderId(supabase);
      if (!aiSenderId) throw new Error('Could not resolve AI sender UUID');

      const { data: insertedMessage, error: insertErr } = await supabase
        .from('messages')
        .insert({
          conversation_id: conversationId,
          sender_id: aiSenderId,
          sender_role: 'admin',
          content: finalReply,
          is_ai_generated: true,
        })
        .select()
        .single();

      if (insertErr) throw insertErr;

      // Mark prior user messages in this conversation as read, matching human admin replies
      await supabase
        .from('messages')
        .update({ read_at: insertedMessage.created_at })
        .eq('conversation_id', conversationId)
        .eq('sender_role', 'user')
        .is('read_at', null);

      await supabase
        .from('conversations')
        .update({ last_message_at: insertedMessage.created_at, updated_at: new Date().toISOString() })
        .eq('id', conversationId);

      return res.status(200).json({
        success: true,
        messageId: insertedMessage.id,
        queued: aiResult.queue?.length || 0,
      });
    } finally {
      inFlightConversations.delete(conversationId);
    }
  } catch (error) {
    console.error('[AI Support Error]:', error.message);
    return res.status(500).json({ error: 'Failed to generate AI support reply' });
  }
}
