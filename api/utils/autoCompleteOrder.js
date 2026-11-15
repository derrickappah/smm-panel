const UNFINALIZED_STATUSES = ['pending', 'processing', 'in progress'];

/**
 * Returns true when a Supabase/PostgREST error indicates auto_complete columns
 * have not yet been added to the schema cache.
 */
export function isMissingAutoCompleteColumnError(error) {
  if (!error) return false;
  const msg = String(error.message || '').toLowerCase();
  return (
    error.code === '42703' ||
    error.code === 'PGRST204' ||
    msg.includes('auto_complete') ||
    msg.includes('schema cache')
  );
}

/**
 * Computes the auto_complete_at ISO timestamp for an order placed now,
 * or null if auto-complete is disabled on the service/package.
 */
export function resolveAutoCompleteAt(itemRecord, nowMs = Date.now()) {
  if (!itemRecord || itemRecord.auto_complete_enabled !== true) {
    return null;
  }

  const rawMinutes = itemRecord.auto_complete_minutes;
  const minutes =
    rawMinutes === null || rawMinutes === undefined || rawMinutes === ''
      ? 1
      : Number(rawMinutes);

  if (!Number.isFinite(minutes) || minutes <= 0) {
    return null;
  }

  return new Date(nowMs + Math.round(minutes * 60 * 1000)).toISOString();
}

/**
 * Safely writes order updates that may include auto_complete_at, retrying without
 * auto_complete_at if the database schema hasn't been migrated yet.
 */
export async function updateOrderWithAutoCompleteFallback(queryBuilderFactory, payload) {
  const result = await queryBuilderFactory(payload);
  if (result?.error && payload && 'auto_complete_at' in payload && isMissingAutoCompleteColumnError(result.error)) {
    const { auto_complete_at: _omit, ...rest } = payload;
    return queryBuilderFactory(rest);
  }
  return result;
}

/**
 * Atomically marks unfinalized orders whose auto_complete_at <= now as completed.
 * Fails open (returns []) when auto_complete_at does not exist yet in the DB.
 */
export async function completeDueOrders(
  supabase,
  { orderIds = null, userId = null, nowIso = new Date().toISOString() } = {}
) {
  if (!supabase) return [];
  if (Array.isArray(orderIds) && orderIds.length === 0) return [];

  let query = supabase
    .from('orders')
    .update({
      status: 'completed',
      completed_at: nowIso,
      last_status_check: nowIso,
      updated_at: nowIso,
    })
    .not('auto_complete_at', 'is', null)
    .lte('auto_complete_at', nowIso)
    .in('status', UNFINALIZED_STATUSES);

  if (Array.isArray(orderIds) && orderIds.length > 0) {
    query = query.in('id', orderIds);
  }
  if (userId) {
    query = query.eq('user_id', userId);
  }

  const { data, error } = await query.select('id, status, completed_at');
  if (error) {
    if (isMissingAutoCompleteColumnError(error)) {
      return [];
    }
    throw error;
  }

  return Array.isArray(data) ? data : [];
}
