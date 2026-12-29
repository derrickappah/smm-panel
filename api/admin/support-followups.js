/**
 * Admin Support Follow-Up Queue API
 *
 * GET  /api/admin/support-followups
 * POST /api/admin/support-followups
 *
 * Admin-only endpoint for managing the complaint queue, bulk-marking Sent,
 * Completed, Cancelled, Rejected (with user chat notifications), custom tabs,
 * and service refill overrides.
 */

import { getServiceRoleClient } from '../utils/auth.js';
import { handlePreflight } from '../utils/corsHeaders.js';
import { BUILT_IN_PROVIDERS } from '../utils/orderProviderRouter.js';

async function verifyAdminUser(req, supabase) {
  const authHeader = req.headers.authorization || '';
  const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : null;
  if (!token) throw new Error('Missing authentication token');

  const { data: { user }, error } = await supabase.auth.getUser(token);
  if (error || !user) throw new Error('Invalid or expired authentication token');

  const { data: profile } = await supabase
    .from('profiles')
    .select('id, role')
    .eq('id', user.id)
    .maybeSingle();

  if (!profile || profile.role !== 'admin') {
    throw new Error('Admin access required');
  }
  return user;
}

function getActionLabel(complaintType) {
  switch (complaintType) {
    case 'speed_up': return 'speed up';
    case 'refill': return 'refill';
    case 'cancel': return 'cancellation';
    case 'deposit': return 'deposit review';
    default: return 'review';
  }
}

async function notifyUserInChat(supabase, adminId, item, newStatus, messageText) {
  if (!item.conversation_id || !messageText) return;
  if (item.last_notified_status === newStatus) return;

  await supabase.from('messages').insert({
    conversation_id: item.conversation_id,
    sender_id: adminId,
    sender_role: 'admin',
    content: messageText,
    is_ai_generated: true,
  });

  await supabase
    .from('conversations')
    .update({ last_message_at: new Date().toISOString(), updated_at: new Date().toISOString() })
    .eq('id', item.conversation_id);
}

export default async function handler(req, res) {
  if (handlePreflight(req, res, ['GET', 'POST'])) return;

  try {
    const supabase = getServiceRoleClient();
    const adminUser = await verifyAdminUser(req, supabase);

    if (req.method === 'GET') {
      const [
        { data: followups, error: fErr },
        { data: customTabs, error: tErr },
        { data: dynamicProviders },
        { data: servicesList },
      ] = await Promise.all([
        supabase
          .from('support_followups')
          .select('*')
          .order('created_at', { ascending: false })
          .limit(500),
        supabase
          .from('support_followup_tabs')
          .select('*')
          .order('display_order', { ascending: true }),
        supabase
          .from('smm_providers')
          .select('slug, name, status')
          .eq('status', 'active'),
        supabase
          .from('services')
          .select('id, name, ai_refill_override')
          .order('name', { ascending: true })
          .limit(500),
      ]);

      if (fErr) throw fErr;
      if (tErr) throw tErr;

      // Attach user profiles
      const userIds = Array.from(new Set((followups || []).map((f) => f.user_id).filter(Boolean)));
      let profileMap = {};
      if (userIds.length > 0) {
        const { data: profiles } = await supabase
          .from('profiles')
          .select('id, name, email')
          .in('id', userIds);
        for (const p of profiles || []) {
          profileMap[p.id] = p;
        }
      }

      const enriched = (followups || []).map((f) => ({
        ...f,
        user: profileMap[f.user_id] || null,
      }));

      // Build unified active provider list (built-in + dynamic + any provider present in queue)
      const providerMap = new Map();
      for (const p of BUILT_IN_PROVIDERS) {
        providerMap.set(p.slug, { slug: p.slug, label: p.label, pendingCount: 0 });
      }
      for (const dp of dynamicProviders || []) {
        const slug = String(dp.slug || '').toLowerCase();
        if (slug && !providerMap.has(slug)) {
          providerMap.set(slug, { slug, label: dp.name || slug, pendingCount: 0 });
        }
      }
      for (const item of enriched) {
        if (item.provider_slug && !providerMap.has(item.provider_slug)) {
          providerMap.set(item.provider_slug, {
            slug: item.provider_slug,
            label: item.provider_slug,
            pendingCount: 0,
          });
        }
        if (item.provider_slug && item.status === 'Pending') {
          providerMap.get(item.provider_slug).pendingCount += 1;
        }
      }

      return res.status(200).json({
        providers: Array.from(providerMap.values()),
        followups: enriched,
        customTabs: customTabs || [],
        services: servicesList || [],
      });
    }

    // POST actions
    const { action } = req.body || {};

    if (action === 'mark_sent') {
      const ids = Array.isArray(req.body.ids) ? req.body.ids : [];
      if (ids.length === 0) return res.status(400).json({ error: 'No items selected' });

      const { data: items } = await supabase
        .from('support_followups')
        .select('*')
        .in('id', ids)
        .eq('status', 'Pending');

      const now = new Date().toISOString();
      for (const item of items || []) {
        const displayId = item.provider_order_id || item.order_id || 'your request';
        const msg = item.order_id
          ? `Order ${displayId} has been sent for ${getActionLabel(item.complaint_type)}. You'll hear from us soon.`
          : `Your ${getActionLabel(item.complaint_type)} request is being processed. You'll hear from us soon.`;

        await supabase
          .from('support_followups')
          .update({ status: 'Sent', sent_at: now, updated_at: now, last_notified_status: 'Sent' })
          .eq('id', item.id);

        await notifyUserInChat(supabase, adminUser.id, item, 'Sent', msg);
      }

      return res.status(200).json({ success: true, count: (items || []).length });
    }

    if (action === 'mark_completed') {
      const ids = Array.isArray(req.body.ids) ? req.body.ids : [];
      if (ids.length === 0) return res.status(400).json({ error: 'No items selected' });

      const { data: items } = await supabase
        .from('support_followups')
        .select('*')
        .in('id', ids);

      const now = new Date().toISOString();
      for (const item of items || []) {
        const displayId = item.provider_order_id || item.order_id || '';
        let msg = `Order ${displayId} has been completed.`;
        if (item.complaint_type === 'refill') {
          msg = `Refill for order ${displayId} is done.`;
        } else if (item.complaint_type === 'deposit' || !displayId) {
          msg = 'Your request has been completed.';
        }

        await supabase
          .from('support_followups')
          .update({ status: 'Completed', resolved_at: now, updated_at: now, last_notified_status: 'Completed' })
          .eq('id', item.id);

        await notifyUserInChat(supabase, adminUser.id, item, 'Completed', msg);
      }

      return res.status(200).json({ success: true, count: (items || []).length });
    }

    if (action === 'mark_cancelled') {
      const ids = Array.isArray(req.body.ids) ? req.body.ids : [];
      if (ids.length === 0) return res.status(400).json({ error: 'No items selected' });

      const { data: items } = await supabase
        .from('support_followups')
        .select('*')
        .in('id', ids);

      const now = new Date().toISOString();
      for (const item of items || []) {
        const displayId = item.provider_order_id || item.order_id || '';
        const msg = displayId
          ? `Order ${displayId} has been cancelled.`
          : 'Your request has been cancelled.';

        await supabase
          .from('support_followups')
          .update({ status: 'Cancelled', resolved_at: now, updated_at: now, last_notified_status: 'Cancelled' })
          .eq('id', item.id);

        await notifyUserInChat(supabase, adminUser.id, item, 'Cancelled', msg);
      }

      return res.status(200).json({ success: true, count: (items || []).length });
    }

    if (action === 'reject') {
      const { id, reason } = req.body;
      if (!id || !reason || !String(reason).trim()) {
        return res.status(400).json({ error: 'Item id and rejection reason are required' });
      }
      const cleanReason = String(reason).trim();

      const { data: item } = await supabase
        .from('support_followups')
        .select('*')
        .eq('id', id)
        .single();

      if (!item) return res.status(404).json({ error: 'Item not found' });

      const now = new Date().toISOString();
      await supabase
        .from('support_followups')
        .update({
          status: 'Rejected',
          rejection_reason: cleanReason,
          resolved_at: now,
          updated_at: now,
          last_notified_status: 'Rejected',
        })
        .eq('id', id);

      const displayId = item.provider_order_id || item.order_id || 'your request';
      const msg = item.order_id
        ? `We couldn't process order ${displayId}: ${cleanReason}.`
        : `We couldn't process your request: ${cleanReason}.`;

      await notifyUserInChat(supabase, adminUser.id, item, 'Rejected', msg);
      return res.status(200).json({ success: true });
    }

    if (action === 'change_type') {
      const { id, complaint_type } = req.body;
      const allowed = ['speed_up', 'cancel', 'refill', 'deposit', 'needs_review'];
      if (!id || !allowed.includes(complaint_type)) {
        return res.status(400).json({ error: 'Invalid id or complaint_type' });
      }
      const { error } = await supabase
        .from('support_followups')
        .update({ complaint_type, custom_tab_id: null, updated_at: new Date().toISOString() })
        .eq('id', id);
      if (error) throw error;
      return res.status(200).json({ success: true });
    }

    if (action === 'move_tab') {
      const ids = Array.isArray(req.body.ids) ? req.body.ids : [];
      const { custom_tab_id } = req.body;
      if (ids.length === 0) return res.status(400).json({ error: 'No items selected' });
      const { error } = await supabase
        .from('support_followups')
        .update({ custom_tab_id: custom_tab_id || null, updated_at: new Date().toISOString() })
        .in('id', ids);
      if (error) throw error;
      return res.status(200).json({ success: true });
    }

    if (action === 'create_tab') {
      const name = String(req.body.name || '').trim();
      if (!name) return res.status(400).json({ error: 'Tab name is required' });
      const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') + '-' + Date.now().toString().slice(-4);
      const { data, error } = await supabase
        .from('support_followup_tabs')
        .insert({ name, slug })
        .select()
        .single();
      if (error) throw error;
      return res.status(200).json({ success: true, tab: data });
    }

    if (action === 'rename_tab') {
      const { id, name } = req.body;
      if (!id || !String(name || '').trim()) return res.status(400).json({ error: 'id and name required' });
      const { error } = await supabase
        .from('support_followup_tabs')
        .update({ name: String(name).trim(), updated_at: new Date().toISOString() })
        .eq('id', id);
      if (error) throw error;
      return res.status(200).json({ success: true });
    }

    if (action === 'toggle_tab_hidden') {
      const { id, is_hidden } = req.body;
      if (!id) return res.status(400).json({ error: 'id required' });
      const { error } = await supabase
        .from('support_followup_tabs')
        .update({ is_hidden: Boolean(is_hidden), updated_at: new Date().toISOString() })
        .eq('id', id);
      if (error) throw error;
      return res.status(200).json({ success: true });
    }

    if (action === 'set_service_refill_override') {
      const { service_id, override } = req.body;
      if (!service_id) return res.status(400).json({ error: 'service_id required' });
      const val = override === true ? true : override === false ? false : null;
      const { error } = await supabase
        .from('services')
        .update({ ai_refill_override: val })
        .eq('id', service_id);
      if (error) throw error;
      return res.status(200).json({ success: true });
    }

    return res.status(400).json({ error: `Unknown action: ${action}` });
  } catch (error) {
    const status = /missing|invalid|expired/i.test(error.message) ? 401
      : /admin access/i.test(error.message) ? 403 : 500;
    console.error('[Admin Support Follow-Ups Error]:', error.message);
    return res.status(status).json({ error: error.message });
  }
}
