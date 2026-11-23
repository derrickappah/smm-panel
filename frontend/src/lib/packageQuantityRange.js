/**
 * Helpers for variable quantity ranges on Promotion Packages & Order displays
 * (e.g., 1,000 - 4,000 / 1K - 4K).
 */

export function formatCompactQtyNumber(quantity) {
  const num = Number(quantity);
  if (!Number.isFinite(num) || num <= 0) return '0';
  if (num >= 1000000) {
    return `${(num / 1000000).toFixed(1).replace(/\.0$/, '')}M`;
  }
  if (num >= 1000) {
    return `${(num / 1000).toFixed(1).replace(/\.0$/, '')}K`;
  }
  return String(Math.round(num));
}

function resolveBounds(recordOrQty, optionalMax) {
  if (recordOrQty && typeof recordOrQty === 'object') {
    const min = Number(recordOrQty.quantity || 0);
    const rawMax =
      recordOrQty.quantity_max ??
      recordOrQty.promotion_packages?.quantity_max ??
      null;
    const max = rawMax === null || rawMax === undefined || rawMax === '' ? null : Number(rawMax);
    const hasRange = Number.isFinite(min) && Number.isFinite(max) && min > 0 && max > min;
    return {
      min: Number.isFinite(min) && min > 0 ? min : 0,
      max: hasRange ? max : null,
      hasRange,
    };
  }

  const min = Number(recordOrQty || 0);
  const max =
    optionalMax === null || optionalMax === undefined || optionalMax === ''
      ? null
      : Number(optionalMax);
  const hasRange = Number.isFinite(min) && Number.isFinite(max) && min > 0 && max > min;
  return {
    min: Number.isFinite(min) && min > 0 ? min : 0,
    max: hasRange ? max : null,
    hasRange,
  };
}

export function getEffectiveQuantityMax(recordOrQty, optionalMax) {
  return resolveBounds(recordOrQty, optionalMax).max;
}

export function hasVariableQuantityRange(recordOrQty, optionalMax) {
  return resolveBounds(recordOrQty, optionalMax).hasRange;
}

/**
 * Formats package/order quantity for compact cards (e.g. "1K - 4K" or "1K").
 */
export function formatQuantityCompact(recordOrQty, optionalMax) {
  const { min, max, hasRange } = resolveBounds(recordOrQty, optionalMax);
  if (hasRange) {
    return `${formatCompactQtyNumber(min)} - ${formatCompactQtyNumber(max)}`;
  }
  return formatCompactQtyNumber(min);
}

/**
 * Formats full comma-separated quantity / range (e.g. "1,000 - 4,000 (Estimated Range)").
 */
export function formatQuantityRangeFull(
  recordOrQty,
  optionalMax,
  { estimatedLabel = false, fixedLabel = false } = {}
) {
  const { min, max, hasRange } = resolveBounds(recordOrQty, optionalMax);
  if (hasRange) {
    const suffix = estimatedLabel ? ' (Estimated Range)' : '';
    return `${min.toLocaleString()} - ${max.toLocaleString()}${suffix}`;
  }
  const suffix = fixedLabel ? ' (Fixed)' : '';
  return `${min.toLocaleString()}${suffix}`;
}

/**
 * Formats an order's displayed quantity string across customer Order History and Admin tables.
 */
export function formatOrderQuantityDisplay(order, { includePlus = false } = {}) {
  const { min, max, hasRange } = resolveBounds(order);
  const prefix = includePlus ? '+' : '';
  if (hasRange) {
    return `${prefix}${min.toLocaleString()} - ${max.toLocaleString()}`;
  }
  return `${prefix}${min.toLocaleString()}`;
}

/**
 * Validates and normalizes `quantity` and `quantity_max` from Admin Promotion Package forms.
 */
export function normalizePackageQuantityFields(form) {
  const minQty = parseInt(String(form?.quantity ?? '').replace(/,/g, '').trim(), 10);
  if (!Number.isFinite(minQty) || minQty <= 0) {
    throw new Error('Quantity must be greater than 0.');
  }

  const variableEnabled = Boolean(form?.has_variable_quantity);
  if (!variableEnabled) {
    return {
      quantity: minQty,
      quantity_max: null,
    };
  }

  const maxQty = parseInt(String(form?.quantity_max ?? '').replace(/,/g, '').trim(), 10);
  if (!Number.isFinite(maxQty) || maxQty <= minQty) {
    throw new Error('Max quantity must be greater than Min quantity for a variable result range.');
  }

  return {
    quantity: minQty,
    quantity_max: maxQty,
  };
}

/**
 * Detects missing `quantity_max` column errors and either warns clearly or strips safely.
 */
export function isMissingQuantityMaxColumnError(error) {
  if (!error) return false;
  const msg = String(error.message || '').toLowerCase();
  return (
    (error.code === '42703' || error.code === 'PGRST204') ||
    msg.includes('quantity_max')
  );
}

export function stripQuantityMaxOrThrow(payload, error = null) {
  const msg = String(error?.message || '').toLowerCase();
  if (msg.includes('quantity_max') || isMissingQuantityMaxColumnError(error)) {
    if (payload?.quantity_max != null) {
      throw new Error(
        'Database migration required: please run supabase/migrations/20261123_variable_promo_package_quantity.sql in the Supabase SQL Editor before saving a variable quantity range.'
      );
    }
    const { quantity_max: _omit, ...rest } = payload || {};
    return rest;
  }
  return payload;
}
