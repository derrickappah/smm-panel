export const DEFAULT_AUTO_COMPLETE_MINUTES = 1;

export const UNFINALIZED_ORDER_STATUSES = ['pending', 'processing', 'in progress'];

export const PROVIDER_ID_KEYS = [
  'smmgen_service_id',
  'smmcost_service_id',
  'jbsmmpanel_service_id',
  'worldofsmm_service_id',
  'g1618_service_id',
  'oldsmm_service_id',
  'apiowner_service_id',
  'tiksta_service_id',
  'smmraja_service_id',
  'smmtake_service_id',
  'quickmedia_service_id',
];

/**
 * Returns true when a service/package form or record has at least one external SMM provider ID configured.
 */
export function hasExternalProviderConfigured(record) {
  if (!record || typeof record !== 'object') return false;

  for (const key of PROVIDER_ID_KEYS) {
    const val = record[key];
    if (val !== null && val !== undefined && String(val).trim() !== '' && String(val).trim() !== '0') {
      return true;
    }
  }

  const customIds = record.custom_provider_service_ids;
  if (customIds && typeof customIds === 'object') {
    for (const val of Object.values(customIds)) {
      if (val !== null && val !== undefined && String(val).trim() !== '') {
        return true;
      }
    }
  }

  return false;
}

/**
 * Merges Post-Order Video form changes and automatically defaults Auto-Complete ON (1 minute)
 * when toggling Post-Order Video ON for a service/package without an external provider.
 */
export function applyPostOrderVideoChange(prevState, nextVideoFields) {
  const prev = prevState || {};
  const next = nextVideoFields || {};
  const wasEnabled = Boolean(prev.post_order_video_enabled);
  const willBeEnabled = Boolean(next.post_order_video_enabled);

  if (!wasEnabled && willBeEnabled && !hasExternalProviderConfigured(prev)) {
    const currentMinutes = Number(prev.auto_complete_minutes);
    return {
      ...prev,
      ...next,
      auto_complete_enabled: true,
      auto_complete_minutes:
        Number.isFinite(currentMinutes) && currentMinutes > 0
          ? prev.auto_complete_minutes
          : String(DEFAULT_AUTO_COMPLETE_MINUTES),
    };
  }

  return {
    ...prev,
    ...next,
  };
}

/**
 * Normalizes and validates auto-complete payload fields before saving to Supabase.
 */
export function normalizeAutoCompleteFields(state) {
  const enabled = Boolean(state?.auto_complete_enabled);
  const parsed = Number(state?.auto_complete_minutes);

  if (enabled && (!Number.isFinite(parsed) || parsed <= 0)) {
    throw new Error('Auto-complete time must be greater than 0 minutes.');
  }

  const normalizedMinutes =
    Number.isFinite(parsed) && parsed > 0
      ? Math.round(parsed * 100) / 100
      : DEFAULT_AUTO_COMPLETE_MINUTES;

  return {
    auto_complete_enabled: enabled,
    auto_complete_minutes: normalizedMinutes,
  };
}

/**
 * Returns true if an unfinalized order has passed its auto_complete_at deadline.
 */
export function isAutoCompleteDue(order, nowMs = Date.now()) {
  if (!order?.auto_complete_at) return false;
  const status = String(order.status || '').toLowerCase();
  if (!UNFINALIZED_ORDER_STATUSES.includes(status)) return false;

  const dueMs = Date.parse(order.auto_complete_at);
  return Number.isFinite(dueMs) && dueMs <= nowMs;
}

/**
 * Computes the milliseconds until the earliest unfinalized order reaches auto_complete_at,
 * or null if no unfinalized order has a scheduled auto_complete_at within maxWindowMs.
 */
export function getNextAutoCompleteDelayMs(
  orders,
  nowMs = Date.now(),
  maxWindowMs = 24 * 60 * 60 * 1000
) {
  if (!Array.isArray(orders) || orders.length === 0) return null;

  let earliestDueMs = null;
  for (const order of orders) {
    if (!order?.auto_complete_at) continue;
    const status = String(order.status || '').toLowerCase();
    if (!UNFINALIZED_ORDER_STATUSES.includes(status)) continue;

    const dueMs = Date.parse(order.auto_complete_at);
    if (!Number.isFinite(dueMs)) continue;

    if (earliestDueMs === null || dueMs < earliestDueMs) {
      earliestDueMs = dueMs;
    }
  }

  if (earliestDueMs === null) return null;
  const diffMs = earliestDueMs - nowMs;
  if (diffMs > maxWindowMs) return null;

  return diffMs <= 0 ? 250 : diffMs + 300;
}
