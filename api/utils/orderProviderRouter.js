/**
 * Deterministic Order Provider Router & Drop Eligibility Classifier
 *
 * Rules:
 * 1. Provider is taken ONLY from the order record (never guessed).
 * 2. Ignore placeholder values where a *_order_id column equals order.id (UUID).
 * 3. If no provider can be resolved, return null so the item routes to Needs Review.
 */

export const BUILT_IN_PROVIDERS = [
  { slug: 'oldsmm', label: 'OldSMM', column: 'oldsmm_order_id' },
  { slug: 'smmcost', label: 'SMMCost', column: 'smmcost_order_id' },
  { slug: 'jbsmmpanel', label: 'JB SMM Panel', column: 'jbsmmpanel_order_id' },
  { slug: 'worldofsmm', label: 'World of SMM', column: 'worldofsmm_order_id' },
  { slug: 'g1618', label: 'G1618', column: 'g1618_order_id' },
  { slug: 'apiowner', label: 'ApiOwner', column: 'apiowner_order_id' },
  { slug: 'tiksta', label: 'Tiksta', column: 'tiksta_order_id' },
  { slug: 'smmraja', label: 'SMM Raja', column: 'smmraja_order_id' },
  { slug: 'smmtake', label: 'SMM Take', column: 'smmtake_order_id' },
  { slug: 'quickmedia', label: 'QuickMedia', column: 'quickmedia_order_id' },
  { slug: 'smmgen', label: 'SMMGen', column: 'smmgen_order_id' },
];

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function isValidProviderOrderId(val, internalOrderId) {
  if (val === null || val === undefined) return false;
  const str = String(val).trim();
  if (!str) return false;
  // Ignore UUID placeholders where a provider column was populated with the internal order UUID
  if (internalOrderId && str.toLowerCase() === String(internalOrderId).trim().toLowerCase()) {
    return false;
  }
  if (UUID_REGEX.test(str)) {
    return false;
  }
  return true;
}

/**
 * Strictly resolve an order's provider and provider_order_id from the order record.
 * Never guesses. Returns { provider_slug: null, provider_order_id: null } if unknown.
 */
export function resolveOrderProvider(order) {
  if (!order || typeof order !== 'object') {
    return { provider_slug: null, provider_order_id: null };
  }

  // 1. Dynamic provider (smm_providers)
  if (order.dynamic_provider && isValidProviderOrderId(order.dynamic_order_id, order.id)) {
    return {
      provider_slug: String(order.dynamic_provider).trim().toLowerCase(),
      provider_order_id: String(order.dynamic_order_id).trim(),
    };
  }

  // 2. Built-in providers (check non-smmgen first, then smmgen, ignoring UUID placeholders)
  for (const p of BUILT_IN_PROVIDERS) {
    if (isValidProviderOrderId(order[p.column], order.id)) {
      return {
        provider_slug: p.slug,
        provider_order_id: String(order[p.column]).trim(),
      };
    }
  }

  // 3. Could not determine provider -> caller must route to Needs Review
  return { provider_slug: null, provider_order_id: null };
}

/**
 * Extract all unique Order IDs (UUIDs or 4-12 digit numbers) from a user message.
 */
export function extractOrderIds(text) {
  if (!text || typeof text !== 'string') return [];
  const matches = text.match(/\b([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|\d{4,12})\b/gi);
  if (!matches) return [];
  return Array.from(new Set(matches.map((m) => m.trim())));
}

/**
 * Check if the user message consists ONLY of order ID(s) and whitespace/punctuation.
 */
export function isBareOrderIdMessage(text) {
  if (!text || typeof text !== 'string') return false;
  const ids = extractOrderIds(text);
  if (ids.length === 0) return false;
  let stripped = text;
  for (const id of ids) {
    stripped = stripped.replace(new RegExp(id, 'gi'), '');
  }
  return stripped.replace(/[\s,;#./-]+/g, '').length === 0;
}

/**
 * Classify complaint intent from user text (handles broken English).
 * Cancel ALWAYS overrides speed_up.
 */
export function classifyComplaintIntent(text, orderStatus = null) {
  const lower = String(text || '').toLowerCase();

  // Cancel overrides everything else
  if (/\b(cancel|stop\s+order|abort)\b/i.test(lower)) {
    return 'cancel';
  }

  // Drop / Refill
  if (/\b(drop|dropped|dropping|refill|reduc|decreas|disappear|gone|vanish|lost\s+(my\s+)?(like|follow))\b/i.test(lower)) {
    return 'refill_drop';
  }

  // Deposit / payment not credited
  if (/\b(deposit|momo|paystack|hubtel|korapay|moolre|not\s+credit|didn'?t\s+reflect|money\s+not|balance\s+not|paid\s+but)\b/i.test(lower)) {
    return 'deposit';
  }

  // Speed up (slow, stuck, not coming, delayed, broken English like "no come", "no dey come")
  if (/\b(not\s+com|no\s+come|no\s+dey\s+come|not\s+deliver|slow|stuck|delay|pending|speed\s*up|hasn'?t\s+come|didn'?t\s+come|not\s+yet|still\s+processing)\b/i.test(lower)) {
    return 'speed_up';
  }

  // Bare Order ID sent alone: pending/in-progress -> speed_up, otherwise ask
  if (isBareOrderIdMessage(text)) {
    const st = String(orderStatus || '').toLowerCase();
    if (['pending', 'processing', 'in progress', 'in_progress'].includes(st)) {
      return 'speed_up';
    }
    return 'ask_what_wrong';
  }

  return 'needs_review';
}

/**
 * Evaluate drop eligibility strictly from the SERVICE NAME (and admin override),
 * never just what the user claims.
 *
 * Returns:
 * - { action: 'queue_refill' }
 * - { action: 'send_instructions', instructions: string }
 * - { action: 'decline_recommend_permanent' }
 * - { action: 'needs_review', reason: string }
 */
export function evaluateDropEligibility(order, service = null) {
  const serviceName = String(service?.name || order?.service_name || '').trim();
  const description = String(service?.description || '').trim();
  const override = service?.ai_refill_override;

  // 1. Admin explicit override takes highest priority
  if (override === true) {
    return { action: 'queue_refill' };
  }

  const hasGuarantee = /\b(permanent|no[\s-]?drop|non[\s-]?drop)\b/i.test(serviceName);

  // 2. Service name has guarantee (and admin did not force-disable it)
  if (override !== false && hasGuarantee) {
    return { action: 'queue_refill' };
  }

  // 3. No guarantee (or admin forced No) -> check whether Likes or Followers
  const isLikes = /\blike/i.test(serviceName);
  const isFollowers = /\bfollow/i.test(serviceName);

  if (isLikes) {
    if (description.length >= 15) {
      return { action: 'send_instructions', instructions: description };
    }
    return { action: 'needs_review', reason: 'Likes service without refill guarantee is missing description instructions' };
  }

  if (isFollowers) {
    return { action: 'decline_recommend_permanent' };
  }

  return { action: 'needs_review', reason: 'Unclear service type or guarantee for drop report' };
}
