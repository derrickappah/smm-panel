import { supabase } from '@/lib/supabase';

/**
 * Cancels one or more of the signed-in user's orders.
 *
 * @param {string|string[]} orderIds - Internal order ID(s)
 * @returns {Promise<{success: boolean, results: Array, summary: Object}>}
 */
export async function cancelOrders(orderIds) {
  const ids = (Array.isArray(orderIds) ? orderIds : [orderIds]).filter(Boolean);

  if (ids.length === 0) {
    throw new Error('No order selected');
  }

  const { data: { session } } = await supabase.auth.getSession();
  const token = session?.access_token;

  if (!token) {
    throw new Error('Please sign in again to cancel this order');
  }

  const response = await fetch('/api/order/cancel', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`
    },
    body: JSON.stringify({ order_ids: ids })
  });

  let payload = null;
  try {
    payload = await response.json();
  } catch {
    payload = null;
  }

  if (!response.ok) {
    throw new Error(payload?.message || payload?.error || 'Unable to cancel this order right now');
  }

  return payload || { success: true, results: [], summary: {} };
}

/**
 * Extracts the single result entry for an order from a cancel response.
 */
export function getCancelResult(payload, orderId) {
  const results = payload?.results || [];
  return results.find(r => String(r.order_id) === String(orderId)) || null;
}
