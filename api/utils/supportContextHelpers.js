/**
 * On-Demand Support Context & Conversation Control Helpers
 *
 * Keeps token consumption low by fetching service catalogue slices and wallet
 * balances ONLY when the user's message actually needs them.
 */

import { parseServiceProfile } from './serviceKnowledge.js';
import { extractOrderIds } from './orderProviderRouter.js';

const PLATFORMS = ['tiktok', 'instagram', 'youtube', 'facebook', 'telegram', 'whatsapp', 'snapchat', 'twitter', 'x'];
const SERVICE_TYPES = ['likes', 'followers', 'views', 'comments', 'shares', 'saves', 'subscribers', 'members'];

/**
 * Detect if the user is asking a pre-purchase / pricing / recommendation question.
 */
export function isPrePurchaseServiceQuestion(text) {
  const lower = String(text || '').toLowerCase();
  return /\b(how\s+much|price|cost|rate|recommend|which\s+service|does\s+.*work|best\s+(service|likes|followers)|permanent\s+followers|available\s+service)\b/i.test(lower);
}

/**
 * Detect if the user is asking about their wallet balance or refund credit.
 */
export function isBalanceQuestion(text) {
  const lower = String(text || '').toLowerCase();
  return /\b(my\s+balance|wallet\s+balance|how\s+much\s+do\s+i\s+have|balance\s+check|did\s+.*refund\s+.*balance|money\s+back\s+in\s+my\s+account)\b/i.test(lower);
}

/**
 * On-demand search of at most 5 matching enabled services from Supabase.
 * Never loads the whole catalogue into the prompt.
 */
export async function searchRelevantServices(supabase, userText) {
  const lower = String(userText || '').toLowerCase();
  const matchedPlatform = PLATFORMS.find((p) => new RegExp(`\\b${p}\\b`, 'i').test(lower)) || null;
  const matchedType = SERVICE_TYPES.find((t) => lower.includes(t.replace(/s$/, ''))) || null;

  let query = supabase
    .from('services')
    .select('id, platform, service_type, name, rate, min_quantity, max_quantity, url_type, description, ai_refill_override')
    .eq('enabled', true)
    .order('display_order', { ascending: true })
    .limit(5);

  if (matchedPlatform) {
    query = query.ilike('platform', `%${matchedPlatform}%`);
  }
  if (matchedType) {
    query = query.ilike('name', `%${matchedType.replace(/s$/, '')}%`);
  }

  const { data } = await query;
  return (data || []).map((s) => ({
    id: s.id,
    name: s.name,
    platform: s.platform,
    rate: s.rate,
    min_quantity: s.min_quantity,
    max_quantity: s.max_quantity,
    profile: parseServiceProfile(s),
  }));
}

/**
 * Fetch user's live wallet balance from profiles.
 */
export async function fetchUserBalance(supabase, userId) {
  const { data } = await supabase
    .from('profiles')
    .select('balance')
    .eq('id', userId)
    .maybeSingle();
  return data?.balance ?? null;
}

/**
 * Homepage WhatsApp 4-step redirection:
 * - Step 1: How to deposit money
 * - Step 2: How to buy likes, followers, and other services
 * - Step 3: Order/service complaints (handled here by AI)
 * - Step 4: Payment made but deposit not reflected (live WhatsApp agent)
 */
export function detectWhatsAppStepRedirect(text) {
  const lower = String(text || '').toLowerCase().trim();
  if (!lower) return null;

  // Step 4: Paid but deposit not reflected
  if (/\b(paid|deposited|sent\s+money|momo|deducted)\b/i.test(lower) && /\b(not\s+reflect|didn'?t\s+reflect|not\s+credit|not\s+showing|not\s+in|missing\s+deposit)/i.test(lower)) {
    return {
      step: 4,
      reply: 'For a payment made that has not reflected, kindly tap the WhatsApp logo on the homepage and select Step 4 to reach a Live Support Agent.',
      queueDeposit: true,
    };
  }

  // Step 1: How to deposit money
  if (/\b(how\s+(to|do\s+i|can\s+i)\s+(deposit|add\s+funds|top\s*up|fund|pay))\b/i.test(lower)) {
    return {
      step: 1,
      reply: 'To deposit money, tap the WhatsApp logo on the homepage and select Step 1 (or open the Deposit page).',
      queueDeposit: false,
    };
  }

  // Step 2: How to buy likes/followers/services
  if (/\b(how\s+(to|do\s+i|can\s+i)\s+(buy|order|purchase|get)\s+(likes|followers|views|comments|services))\b/i.test(lower)) {
    return {
      step: 2,
      reply: 'To buy likes, followers, or other services, tap the WhatsApp logo on the homepage and select Step 2.',
      queueDeposit: false,
    };
  }

  return null;
}

/**
 * Smart repetition control:
 * If the AI already told the user to wait and the user replies with "hmm", "okay", "really?",
 * or repeats the same waiting complaint, respond briefly once without burning an AI call.
 */
export function detectRepetitiveWaitingFollowUp(orderedMessages, latestText) {
  const lower = String(latestText || '').toLowerCase().trim();
  if (!lower || extractOrderIds(lower).length > 0) return null;

  const prevAi = [...(orderedMessages || [])]
    .reverse()
    .find((m) => m.sender_role === 'admin');

  if (!prevAi || !prevAi.content) return null;
  const prevLower = prevAi.content.toLowerCase();
  const alreadyToldToWait = /\b(allow\s+up\s+to|still\s+processing|in\s+progress|stated\s+time|wait\s+a\s+bit|1\s+to\s+6\s+hours)\b/i.test(prevLower);
  if (!alreadyToldToWait) return null;

  const isShortAckOrRepeat =
    /^(hmm+|hm+|ok(ay)?|kk|alright|really\??|still\??|why\??|sure|ohk|please|pls)[!.\s?]*$/i.test(lower) ||
    /\b(still\s+(not|no)\s+com|why\s+(is\s+it\s+)?taking\s+(so\s+)?long|it\s+said\s+instant)\b/i.test(lower);

  if (isShortAckOrRepeat) {
    return "Please allow the stated time for your order to complete. If it doesn't arrive after that time, kindly contact us again.";
  }

  return null;
}

/**
 * Detect if the user reports incomplete delivery on a completed order.
 */
export function isIncompleteDeliveryReport(text) {
  const lower = String(text || '').toLowerCase();
  return /\b(incomplete|not\s+complete|didn'?t\s+get\s+all|only\s+(got|received)\s+\d+|missing\s+\d+|half\s+of|partial|less\s+than\s+i\s+(bought|ordered))\b/i.test(lower);
}

/**
 * Pure acknowledgments / closing fillers that should NOT receive an AI reply at all
 * (prevents endless "ok" -> reply -> "sure" -> reply loops).
 */
export function isNoReplyAcknowledgment(text) {
  const lower = String(text || '').toLowerCase().trim();
  if (!lower) return true;
  return /^(ok(ay)?|kk+|ohk|alright|aight|sure|noted|got\s+it|yh|yeah|yep|yes(\s+please)?|thanks?|thank\s+you|ok(ay)?\s+thanks?|ok(ay)?\s+thank\s+you|i'?m\s+waiting|waiting|will\s+wait|fine|cool|great|good|nice|bye|welcome)[!.,\s👍🙏😊👌❤️]*$/i.test(lower);
}

/**
 * Detect if a message on a resolved conversation is a genuinely new complaint/question
 * (so the conversation should reopen) vs. a closing acknowledgment ("thanks", "ok").
 */
export function isNewIssueAfterClosure(text) {
  const lower = String(text || '').toLowerCase().trim();
  if (!lower) return false;
  if (/^(ok(ay)?\s+)?(thanks?|thank\s+you|alright|bye|noted|appreciate\s+it)[!.\s🙏👍]*$/i.test(lower)) {
    return false;
  }
  if (extractOrderIds(lower).length > 0) return true;
  if (lower.length >= 12) return true;
  return /\b(help|order|deposit|refund|drop|cancel|likes|followers|views|buy|price)\b/i.test(lower);
}
