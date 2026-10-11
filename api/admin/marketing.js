/**
 * Customer Intelligence, Segmentation & SMS Marketing API Handler
 * 
 * Path: /api/admin/marketing
 * Security: Restricted to Admins only via verifyAdmin
 */

import { verifyAdmin, getServiceRoleClient } from '../utils/auth.js';
import { setCorsHeaders } from '../utils/corsHeaders.js';
import zlib from 'zlib';

// Canonical Segment Definitions
export const CANONICAL_SEGMENTS = [
  {
    code: 1,
    name: 'Frequent Depositors With Low Balances',
    goal: 'Deposit',
    description: 'Deposited >= 3 times in 90 days, recent orders, but currently low wallet balance.',
    recommendedCopy: 'BoostUpGH: Your balance is low ({{balance}}). Top up now to keep your orders running smoothly! Reply STOP to opt out'
  },
  {
    code: 2,
    name: 'Repeat Buyers Who May Need to Top Up',
    goal: 'Deposit',
    description: 'Ordered >= 3 times recently, but current balance is below typical order cost.',
    recommendedCopy: 'BoostUpGH: Ready for your next boost? Your current balance is {{balance}}. Top up easily today: Reply STOP to opt out'
  },
  {
    code: 3,
    name: 'Regular Depositors Who Have Stopped',
    goal: 'Win-Back Deposit',
    description: 'Previously deposited regularly but interval exceeded 2x their personal gap.',
    recommendedCopy: 'BoostUpGH: We miss you! Enjoy fast social media delivery on your next top-up. Reply STOP to opt out'
  },
  {
    code: 4,
    name: 'Previously Deposited, Low Balance Active',
    goal: 'Deposit',
    description: 'Has deposited before, balance is zero/low, actively visited in last 14 days.',
    recommendedCopy: 'BoostUpGH: Welcome back! Add funds to your wallet to start instant orders today. Reply STOP to opt out'
  },
  {
    code: 5,
    name: 'Zero/Low Balance With Abandoned or Failed Deposits',
    goal: 'Finish Deposit',
    description: 'Tried to deposit in the last 30 days but attempt failed/expired; no pending attempt.',
    recommendedCopy: 'BoostUpGH: Your recent top-up was not completed. Finish your payment securely to activate your orders. Reply STOP to opt out'
  },
  {
    code: 6,
    name: 'Positive Balance With Shortfall for Viewed Service',
    goal: 'Specific Top-Up',
    description: 'Holds funds but insufficient for intended or frequent service.',
    recommendedCopy: 'BoostUpGH: You have {{balance}} in your wallet. Top up the difference to get your favourite service instantly! Reply STOP to opt out'
  },
  {
    code: 7,
    name: 'Money Available But Quiet (Order Goal)',
    goal: 'Order (No Deposit Request)',
    description: 'Has sufficient wallet funds (GHS 15+) but has not ordered in 21+ days.',
    recommendedCopy: 'BoostUpGH: You have {{balance}} waiting in your wallet! Put your funds to work with fast orders today. Reply STOP to opt out'
  },
  {
    code: 8,
    name: 'First-Time Depositors',
    goal: 'Second Deposit / First Order',
    description: 'Has made exactly 1 lifetime deposit and needs guidance for repeat purchase.',
    recommendedCopy: 'BoostUpGH: Thank you for your first deposit! Place your order now or top up anytime for fast delivery. Reply STOP to opt out'
  },
  {
    code: 9,
    name: 'Repeat Buyers Who Stopped Ordering',
    goal: 'Order Reactivation',
    description: 'Has >= 3 orders historically but overdue on typical ordering interval.',
    recommendedCopy: 'BoostUpGH: Looking to grow your social presence again? Check out our newly updated fast services today! Reply STOP to opt out'
  },
  {
    code: 10,
    name: 'Never-Deposited Active Customers',
    goal: 'First Deposit',
    description: '0 lifetime deposits, but actively browsed or initiated actions recently.',
    recommendedCopy: 'BoostUpGH: Ready to grow your followers and likes? Top up your wallet in seconds to get started! Reply STOP to opt out'
  },
  {
    code: 11,
    name: 'Never-Deposited Inactive Customers',
    goal: 'Cold Benchmark',
    description: '0 lifetime deposits, no activity in 30+ days. Excluded by default from campaigns.',
    recommendedCopy: 'BoostUpGH: Boost your social media accounts today with Ghana’s trusted SMM panel! Reply STOP to opt out'
  },
  {
    code: 12,
    name: 'Customers With Unresolved Payments',
    goal: 'HOLD (Support Queue)',
    description: 'Has pending or initiated deposits. STRICTLY EXCLUDED from marketing campaigns.',
    recommendedCopy: 'N/A - EXCLUDED FROM MARKETING'
  }
];

// Formula injection protection for CSV
function sanitizeCsvCell(val) {
  const str = String(val ?? '');
  if (/^[=\+\-@\t\r]/.test(str)) {
    return `'${str}`;
  }
  return str;
}

export default async function handler(req, res) {
  setCorsHeaders(req, res);

  if (req.method === 'OPTIONS') return res.status(200).end();
  if (req.method !== 'GET' && req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  try {
    // 1. Verify Admin Permissions
    let authUser, supabase, isAdmin;
    try {
      const auth = await verifyAdmin(req);
      authUser = auth.user;
      supabase = auth.supabase;
      isAdmin = auth.isAdmin;
    } catch (authErr) {
      return res.status(401).json({ error: 'Unauthorized: ' + authErr.message });
    }

    if (!isAdmin) {
      return res.status(403).json({ error: 'Admin access required' });
    }

    const serviceClient = getServiceRoleClient();
    const action = req.body?.action || req.query?.action || 'overview';

    // -------------------------------------------------------------------------
    // ACTION: OVERVIEW STATS
    // -------------------------------------------------------------------------
    if (action === 'overview') {
      // Attempt RPC call
      const { data: rpcData, error: rpcError } = await serviceClient.rpc('tg_get_marketing_overview');

      if (!rpcError && rpcData) {
        return res.status(200).json({
          success: true,
          overview: rpcData,
          segments: CANONICAL_SEGMENTS
        });
      }

      // Fallback calculation directly if migration hasn't been applied yet
      const [
        { count: totalUsers },
        { count: usersWithPhone },
        { count: positiveBalanceUsers },
        { count: zeroBalanceUsers },
        { count: recentActiveUsers }
      ] = await Promise.all([
        serviceClient.from('profiles').select('*', { count: 'exact', head: true }),
        serviceClient.from('profiles').select('*', { count: 'exact', head: true }).not('phone_number', 'is', null),
        serviceClient.from('profiles').select('*', { count: 'exact', head: true }).gt('balance', 0),
        serviceClient.from('profiles').select('*', { count: 'exact', head: true }).eq('balance', 0),
        serviceClient.from('profiles').select('*', { count: 'exact', head: true }).gte('last_seen_at', new Date(Date.now() - 14 * 86400000).toISOString())
      ]);

      return res.status(200).json({
        success: true,
        overview: {
          snapshot_date: new Date().toISOString().split('T')[0],
          total_registered: totalUsers || 0,
          total_with_phone: usersWithPhone || 0,
          total_eligible: usersWithPhone || 0,
          total_never_deposited: 0,
          total_deposited_before: 0,
          total_zero_balance: zeroBalanceUsers || 0,
          total_positive_balance: positiveBalanceUsers || 0,
          total_low_balance: 0,
          total_recent_active: recentActiveUsers || 0,
          total_unresolved_or_abandoned: 0,
          total_repeat_buyers: 0,
          total_dormant: 0,
          segment_counts: {
            s1: 0, s2: 0, s3: 0, s4: 0, s5: 0, s6: 0, s7: 0, s8: 0, s9: 0, s10: 0, s11: 0, s12: 0
          },
          suppression_count: 0,
          audit_log_count: 0,
          needs_refresh: true
        },
        segments: CANONICAL_SEGMENTS
      });
    }

    // -------------------------------------------------------------------------
    // ACTION: GET SEGMENTS LIST & METADATA
    // -------------------------------------------------------------------------
    if (action === 'segments') {
      const { data: countsData } = await serviceClient
        .from('tg_customer_features_daily')
        .select('primary_segment')
        .limit(1000);

      return res.status(200).json({
        success: true,
        segments: CANONICAL_SEGMENTS
      });
    }

    // -------------------------------------------------------------------------
    // ACTION: CUSTOMERS EXPLORER (Paginated, Searchable, Filterable)
    // -------------------------------------------------------------------------
    if (action === 'customers') {
      const {
        segment,
        search = '',
        balance_state = '',
        priority = '',
        is_eligible,
        limit = 50,
        offset = 0,
        sort_field = 'verified_balance',
        sort_order = 'desc'
      } = req.method === 'POST' ? req.body : req.query;

      const { data, error } = await serviceClient.rpc('tg_get_customers_explorer', {
        p_segment: segment ? parseInt(segment, 10) : null,
        p_search: search.trim(),
        p_balance_state: balance_state,
        p_priority: priority,
        p_is_eligible: is_eligible !== undefined && is_eligible !== '' ? is_eligible === 'true' || is_eligible === true : null,
        p_limit: parseInt(limit, 10),
        p_offset: parseInt(offset, 10),
        p_sort_field: sort_field,
        p_sort_order: sort_order
      });

      if (error) {
        // Fallback to querying profiles table directly if feature table not populated yet
        let q = serviceClient.from('profiles').select('id, name, email, phone_number, balance, role, created_at, last_seen_at', { count: 'exact' });
        if (search) {
          q = q.or(`email.ilike.%${search}%,phone_number.ilike.%${search}%,name.ilike.%${search}%`);
        }
        q = q.order(sort_field === 'verified_balance' ? 'balance' : 'created_at', { ascending: sort_order === 'asc' });
        q = q.range(parseInt(offset, 10), parseInt(offset, 10) + parseInt(limit, 10) - 1);

        const { data: fallbackProfiles, count: fallbackCount, error: fbErr } = await q;
        if (fbErr) throw fbErr;

        return res.status(200).json({
          success: true,
          customers: (fallbackProfiles || []).map(p => ({
            user_id: p.id,
            raw_phone: p.phone_number,
            phone_e164: p.phone_number,
            verified_balance: Number(p.balance || 0),
            balance_state: Number(p.balance || 0) === 0 ? 'ZERO' : 'SUFFICIENT_FOR_USUAL',
            deposits_lifetime: 0,
            total_deposit_amount: 0,
            orders_lifetime: 0,
            total_spend: 0,
            last_deposit_at: null,
            last_order_at: null,
            last_active_at: p.last_seen_at,
            primary_segment: 10,
            priority_category: 'medium',
            selection_reason: 'Calculated from profile baseline',
            is_eligible: !!p.phone_number,
            ineligibility_reasons: []
          })),
          total: fallbackCount || 0
        });
      }

      const total = data && data.length > 0 ? parseInt(data[0].total_count, 10) : 0;
      return res.status(200).json({
        success: true,
        customers: data || [],
        total
      });
    }

    // -------------------------------------------------------------------------
    // ACTION: CUSTOMER DETAIL (Deep Dive Financial & Behavioral Audit)
    // -------------------------------------------------------------------------
    if (action === 'customer_detail') {
      const userId = req.body?.user_id || req.query?.user_id;
      if (!userId) {
        return res.status(400).json({ error: 'user_id is required' });
      }

      const [
        { data: profile },
        { data: deposits },
        { data: orders },
        { data: auditLogs },
        { data: balanceAudits },
        { data: features }
      ] = await Promise.all([
        serviceClient.from('profiles').select('*').eq('id', userId).single(),
        serviceClient.from('transactions').select('*').eq('user_id', userId).eq('type', 'deposit').order('created_at', { ascending: false }).limit(20),
        serviceClient.from('orders').select('*').eq('user_id', userId).order('created_at', { ascending: false }).limit(20),
        serviceClient.from('activity_logs').select('*').eq('user_id', userId).order('created_at', { ascending: false }).limit(20),
        serviceClient.from('balance_audit_log').select('*').eq('user_id', userId).order('created_at', { ascending: false }).limit(10),
        serviceClient.from('tg_customer_features_daily').select('*').eq('user_id', userId).order('snapshot_date', { ascending: false }).limit(1).maybeSingle()
      ]);

      return res.status(200).json({
        success: true,
        customer: {
          profile,
          features,
          deposits: deposits || [],
          orders: orders || [],
          activityLogs: auditLogs || [],
          balanceAudits: balanceAudits || []
        }
      });
    }

    // -------------------------------------------------------------------------
    // ACTION: PREVIEW CAMPAIGN AUDIENCE
    // -------------------------------------------------------------------------
    if (action === 'preview_campaign') {
      const {
        segment_codes = [],
        holdout_pct = 10,
        max_recipients = 5000
      } = req.body;

      if (!Array.isArray(segment_codes) || segment_codes.length === 0) {
        return res.status(400).json({ error: 'At least one segment must be selected' });
      }

      // Segment 12 (unresolved payment hold) must NEVER be included
      const sanitizedSegments = segment_codes.filter(s => parseInt(s, 10) !== 12);

      // Fetch eligible counts from snapshot
      const { data: eligibleUsers, error: elError } = await serviceClient
        .from('tg_customer_features_daily')
        .select('phone_e164, verified_balance, priority_category')
        .in('primary_segment', sanitizedSegments)
        .eq('is_eligible', true)
        .not('phone_e164', 'is', null)
        .order('verified_balance', { ascending: true })
        .limit(max_recipients);

      if (elError) throw elError;

      const totalEligible = eligibleUsers ? eligibleUsers.length : 0;
      const holdoutCount = Math.round(totalEligible * (holdout_pct / 100));
      const treatmentCount = totalEligible - holdoutCount;

      // Read configured SMS unit price
      const { data: priceConfig } = await serviceClient
        .from('tg_config')
        .select('value')
        .eq('key', 'SMS_UNIT_PRICE_GHS')
        .single();

      const unitPrice = parseFloat(priceConfig?.value || '0.00');
      const estimatedCost = treatmentCount * unitPrice;

      return res.status(200).json({
        success: true,
        total_eligible: totalEligible,
        treatment_count: treatmentCount,
        holdout_count: holdoutCount,
        holdout_pct,
        unit_price_ghs: unitPrice,
        estimated_cost_ghs: estimatedCost,
        cost_configured: unitPrice > 0
      });
    }

    // -------------------------------------------------------------------------
    // ACTION: FREEZE CAMPAIGN (Lock Audience & Assign Holdout)
    // -------------------------------------------------------------------------
    if (action === 'freeze_campaign') {
      const {
        name,
        objective = 'deposit',
        segment_codes = [],
        filters = {},
        message_template,
        holdout_pct = 10,
        max_recipients = 5000
      } = req.body;

      if (!name || !name.trim()) {
        return res.status(400).json({ error: 'Campaign name is required' });
      }

      if (!message_template || !message_template.trim()) {
        return res.status(400).json({ error: 'Message template is required' });
      }

      // Enforce mandatory opt-out wording
      const lowerTemplate = message_template.toLowerCase();
      if (!lowerTemplate.includes('stop') && !lowerTemplate.includes('opt out') && !lowerTemplate.includes('unsubscribe')) {
        return res.status(400).json({
          error: 'Compliance check failed: Message template must include opt-out wording (e.g. "Reply STOP to opt out")'
        });
      }

      const sanitizedSegments = segment_codes.filter(s => parseInt(s, 10) !== 12);

      const { data, error } = await serviceClient.rpc('tg_freeze_campaign', {
        p_name: name.trim(),
        p_objective: objective,
        p_segment_codes: sanitizedSegments,
        p_filters: filters,
        p_message_template: message_template.trim(),
        p_holdout_pct: parseInt(holdout_pct, 10),
        p_max_recipients: parseInt(max_recipients, 10),
        p_admin_id: authUser.id
      });

      if (error) throw error;

      return res.status(200).json({
        success: true,
        campaign: data
      });
    }

    // -------------------------------------------------------------------------
    // ACTION: REVALIDATE CAMPAIGN (Pre-Send Live Check)
    // -------------------------------------------------------------------------
    if (action === 'revalidate_campaign') {
      const campaignId = req.body?.campaign_id || req.query?.campaign_id;
      if (!campaignId) {
        return res.status(400).json({ error: 'campaign_id is required' });
      }

      const { data, error } = await serviceClient.rpc('tg_revalidate_campaign_recipients', {
        p_campaign_id: campaignId
      });

      if (error) throw error;

      return res.status(200).json({
        success: true,
        revalidation: data
      });
    }

    // -------------------------------------------------------------------------
    // ACTION: EXPORT CAMPAIGN AUDIENCE TO CSV (Safe & Protected)
    // -------------------------------------------------------------------------
    if (action === 'export_csv') {
      const campaignId = req.body?.campaign_id || req.query?.campaign_id;
      if (!campaignId) {
        return res.status(400).json({ error: 'campaign_id is required' });
      }

      // Revalidate recipients immediately before export
      await serviceClient.rpc('tg_revalidate_campaign_recipients', {
        p_campaign_id: campaignId
      });

      // Fetch TREATMENT recipients only (HOLDOUT IS STRICTLY EXCLUDED)
      const { data: recipients, error } = await serviceClient
        .from('tg_campaign_recipients')
        .select(`
          id,
          user_id,
          phone_e164,
          arm,
          segment_primary,
          priority_category,
          balance_at_selection,
          selection_reason,
          rendered_message,
          recheck_status
        `)
        .eq('campaign_id', campaignId)
        .eq('arm', 'treatment')
        .eq('recheck_status', 'valid');

      if (error) throw error;

      if (!recipients || recipients.length === 0) {
        return res.status(400).json({ error: 'No valid treatment recipients available for export.' });
      }

      // CSV Headers
      const headers = [
        'User ID',
        'Phone Number (E.164)',
        'Local Phone',
        'Verified Balance (GHS)',
        'Segment Code',
        'Priority',
        'Reason For Selection',
        'Rendered SMS Message'
      ];

      const csvRows = [headers.join(',')];

      recipients.forEach(r => {
        const localPhone = r.phone_e164?.startsWith('+233')
          ? '0' + r.phone_e164.substring(4)
          : r.phone_e164;

        const row = [
          sanitizeCsvCell(r.user_id),
          sanitizeCsvCell(r.phone_e164),
          sanitizeCsvCell(localPhone),
          sanitizeCsvCell(Number(r.balance_at_selection || 0).toFixed(2)),
          sanitizeCsvCell(r.segment_primary),
          sanitizeCsvCell(r.priority_category),
          sanitizeCsvCell(r.selection_reason),
          sanitizeCsvCell(r.rendered_message)
        ].map(cell => `"${String(cell).replace(/"/g, '""')}"`);

        csvRows.push(row.join(','));
      });

      // Update campaign status
      await serviceClient
        .from('tg_campaigns')
        .update({
          status: 'exported',
          exported_at: new Date().toISOString(),
          exported_by: authUser.id
        })
        .eq('id', campaignId);

      // Mark recipients as exported
      await serviceClient
        .from('tg_campaign_recipients')
        .update({ exported_in_csv: true })
        .eq('campaign_id', campaignId)
        .eq('arm', 'treatment')
        .eq('recheck_status', 'valid');

      // Audit Log
      await serviceClient.from('tg_audit_log').insert({
        actor_id: authUser.id,
        action: 'export_campaign_csv',
        entity: 'tg_campaigns',
        entity_id: campaignId,
        details: {
          recipients_count: recipients.length,
          exported_at: new Date().toISOString()
        }
      });

      const fileContent = csvRows.join('\n');
      const gzipped = zlib.gzipSync(Buffer.from(fileContent, 'utf-8'));

      res.setHeader('Content-Encoding', 'gzip');
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename=marketing_campaign_${campaignId}_${new Date().toISOString().split('T')[0]}.csv`);

      return res.status(200).send(gzipped);
    }

    // -------------------------------------------------------------------------
    // ACTION: EXPORT SINGLE SEGMENT TO CSV (Direct Segment Download)
    // -------------------------------------------------------------------------
    if (action === 'export_segment') {
      const segmentCodeRaw = req.body?.segment_code || req.query?.segment_code;
      const segmentCode = parseInt(segmentCodeRaw, 10);

      if (isNaN(segmentCode) || segmentCode < 1 || segmentCode > 12) {
        return res.status(400).json({ error: 'Valid segment_code (1-12) is required' });
      }

      const segmentDef = CANONICAL_SEGMENTS.find(s => s.code === segmentCode);
      const isHoldSegment = segmentCode === 12;

      // Deduplicate by phone_e164 (pick most recently active account)
      const exportQuery = `
        SELECT 
          DISTINCT ON (f.phone_e164)
          f.user_id,
          f.phone_e164,
          f.raw_phone,
          f.verified_balance,
          f.balance_state,
          f.primary_segment,
          f.priority_category,
          f.selection_reason,
          f.deposits_lifetime,
          f.total_deposit_amount,
          f.last_deposit_at,
          f.orders_lifetime,
          f.total_spend,
          f.last_order_at,
          f.shortfall,
          f.target_service_name,
          f.is_eligible,
          f.ineligibility_reasons
        FROM public.tg_customer_features_daily f
        WHERE f.snapshot_date = CURRENT_DATE 
          AND f.primary_segment = $1
          ${isHoldSegment ? '' : 'AND f.is_eligible = TRUE'}
        ORDER BY f.phone_e164, f.last_active_at DESC NULLS LAST;
      `;

      // Use rpc or direct postgres execute if available, or postgres query through Supabase
      // In Supabase JS client, we can query tg_customer_features_daily directly
      let customers = [];
      const { data: dbData, error: dbError } = await serviceClient
        .from('tg_customer_features_daily')
        .select(`
          user_id,
          phone_e164,
          raw_phone,
          verified_balance,
          balance_state,
          primary_segment,
          priority_category,
          selection_reason,
          deposits_lifetime,
          total_deposit_amount,
          last_deposit_at,
          orders_lifetime,
          total_spend,
          last_order_at,
          shortfall,
          target_service_name,
          is_eligible,
          ineligibility_reasons,
          last_active_at
        `)
        .eq('snapshot_date', new Date().toISOString().split('T')[0])
        .eq('primary_segment', segmentCode)
        .order('last_active_at', { ascending: false, nullsFirst: false });

      if (dbError) throw dbError;

      // Filter eligibility (except Segment 12 which is an audit list)
      const filtered = (dbData || []).filter(c => isHoldSegment || c.is_eligible === true);

      // Deduplicate by normalized phone
      const seenPhones = new Set();
      filtered.forEach(c => {
        const phone = c.phone_e164 || c.raw_phone;
        if (!phone) return;
        if (!seenPhones.has(phone)) {
          seenPhones.add(phone);
          customers.push(c);
        }
      });

      if (customers.length === 0) {
        return res.status(400).json({ error: `No users found in Segment ${segmentCode} for export.` });
      }

      // Build CSV with formula injection protection
      const headers = [
        'User ID',
        'Phone Number (E.164)',
        'Local Phone (Ghana)',
        'Verified Balance (GHS)',
        'Segment Code',
        'Segment Name',
        'Primary Goal',
        'Priority',
        'Shortfall (GHS)',
        'Target Service',
        'Lifetime Deposits Count',
        'Lifetime Deposits Total (GHS)',
        'Last Deposit Date',
        'Lifetime Orders Count',
        'Lifetime Orders Total (GHS)',
        'Last Order Date',
        'Selection Rationale',
        'Recommended SMS Copy'
      ];

      const csvRows = [headers.join(',')];

      customers.forEach(c => {
        const localPhone = c.phone_e164?.startsWith('+233')
          ? '0' + c.phone_e164.substring(4)
          : (c.raw_phone || '');

        const renderedCopy = (segmentDef?.recommendedCopy || '')
          .replace(/\{\{balance\}\}/g, `GHS ${Number(c.verified_balance || 0).toFixed(2)}`)
          .replace(/\{\{shortfall\}\}/g, `GHS ${Number(c.shortfall || 0).toFixed(2)}`);

        const row = [
          sanitizeCsvCell(c.user_id),
          sanitizeCsvCell(c.phone_e164 || ''),
          sanitizeCsvCell(localPhone),
          sanitizeCsvCell(Number(c.verified_balance || 0).toFixed(2)),
          sanitizeCsvCell(c.primary_segment),
          sanitizeCsvCell(segmentDef?.name || `Segment ${c.primary_segment}`),
          sanitizeCsvCell(segmentDef?.goal || ''),
          sanitizeCsvCell(c.priority_category || 'medium'),
          sanitizeCsvCell(Number(c.shortfall || 0).toFixed(2)),
          sanitizeCsvCell(c.target_service_name || ''),
          sanitizeCsvCell(c.deposits_lifetime || 0),
          sanitizeCsvCell(Number(c.total_deposit_amount || 0).toFixed(2)),
          sanitizeCsvCell(c.last_deposit_at || ''),
          sanitizeCsvCell(c.orders_lifetime || 0),
          sanitizeCsvCell(Number(c.total_spend || 0).toFixed(2)),
          sanitizeCsvCell(c.last_order_at || ''),
          sanitizeCsvCell(c.selection_reason || ''),
          sanitizeCsvCell(renderedCopy)
        ].map(cell => `"${String(cell).replace(/"/g, '""')}"`);

        csvRows.push(row.join(','));
      });

      // Audit Log
      await serviceClient.from('tg_audit_log').insert({
        actor_id: authUser.id,
        action: 'export_segment_csv',
        entity: 'tg_customer_features_daily',
        details: {
          segment_code: segmentCode,
          segment_name: segmentDef?.name,
          recipients_count: customers.length,
          exported_at: new Date().toISOString()
        }
      });

      const safeSegName = (segmentDef?.name || `segment_${segmentCode}`)
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '_')
        .replace(/^_+|_+$/g, '');

      const fileContent = csvRows.join('\n');
      const gzipped = zlib.gzipSync(Buffer.from(fileContent, 'utf-8'));

      res.setHeader('Content-Encoding', 'gzip');
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename=segment_${segmentCode}_${safeSegName}_${new Date().toISOString().split('T')[0]}.csv`);

      return res.status(200).send(gzipped);
    }

    // -------------------------------------------------------------------------
    // ACTION: CAMPAIGNS LIST
    // -------------------------------------------------------------------------
    if (action === 'campaigns') {
      const { data: campaigns, error } = await serviceClient
        .from('tg_campaigns')
        .select('*')
        .order('created_at', { ascending: false })
        .limit(50);

      if (error) throw error;

      return res.status(200).json({
        success: true,
        campaigns: campaigns || []
      });
    }

    // -------------------------------------------------------------------------
    // ACTION: CAMPAIGN DETAIL & OUTCOMES
    // -------------------------------------------------------------------------
    if (action === 'campaign_detail') {
      const campaignId = req.body?.campaign_id || req.query?.campaign_id;
      if (!campaignId) {
        return res.status(400).json({ error: 'campaign_id is required' });
      }

      const [
        { data: campaign },
        { data: recipientsCount },
        { data: outcomes }
      ] = await Promise.all([
        serviceClient.from('tg_campaigns').select('*').eq('id', campaignId).single(),
        serviceClient.from('tg_campaign_recipients').select('arm', { count: 'exact' }).eq('campaign_id', campaignId),
        serviceClient.from('tg_campaign_outcomes').select('*').eq('campaign_id', campaignId).maybeSingle()
      ]);

      return res.status(200).json({
        success: true,
        campaign,
        outcomes
      });
    }

    // -------------------------------------------------------------------------
    // ACTION: SUPPRESSION LIST MANAGEMENT
    // -------------------------------------------------------------------------
    if (action === 'suppression_list') {
      const { limit = 100, offset = 0, search = '' } = req.body;
      let q = serviceClient.from('tg_suppression').select('*', { count: 'exact' });

      if (search) {
        q = q.ilike('phone_e164', `%${search}%`);
      }

      const { data, count, error } = await q.order('added_at', { ascending: false }).range(offset, offset + limit - 1);
      if (error) throw error;

      return res.status(200).json({
        success: true,
        suppressions: data || [],
        total: count || 0
      });
    }

    if (action === 'add_suppression') {
      const { phones = [], reason = 'opt_out', notes = '' } = req.body;
      if (!Array.isArray(phones) || phones.length === 0) {
        return res.status(400).json({ error: 'At least one phone number is required' });
      }

      const entries = phones
        .map(p => {
          let clean = (p || '').replace(/\D/g, '');
          if (clean.startsWith('0') && clean.length === 10) clean = '233' + clean.substring(1);
          if (clean.length >= 9) return '+' + clean;
          return null;
        })
        .filter(Boolean)
        .map(phone_e164 => ({
          phone_e164,
          reason,
          source: 'admin',
          notes,
          added_by: authUser.id
        }));

      const { data, error } = await serviceClient
        .from('tg_suppression')
        .upsert(entries, { onConflict: 'phone_e164' });

      if (error) throw error;

      return res.status(200).json({
        success: true,
        message: `${entries.length} numbers added to suppression list`
      });
    }

    // -------------------------------------------------------------------------
    // ACTION: CONFIG MANAGEMENT
    // -------------------------------------------------------------------------
    if (action === 'get_config') {
      const { data: configs, error } = await serviceClient.from('tg_config').select('*').order('key');
      if (error) throw error;

      return res.status(200).json({
        success: true,
        configs: configs || []
      });
    }

    if (action === 'update_config') {
      const { key, value } = req.body;
      if (!key || value === undefined) {
        return res.status(400).json({ error: 'Key and value are required' });
      }

      const { error } = await serviceClient
        .from('tg_config')
        .update({
          value: String(value),
          updated_by: authUser.id,
          updated_at: new Date().toISOString()
        })
        .eq('key', key);

      if (error) throw error;

      return res.status(200).json({
        success: true,
        message: `Config ${key} updated successfully`
      });
    }

    // -------------------------------------------------------------------------
    // ACTION: ON-DEMAND FEATURE REFRESH
    // -------------------------------------------------------------------------
    if (action === 'refresh_features') {
      const { data, error } = await serviceClient.rpc('tg_refresh_customer_features');
      if (error) throw error;

      return res.status(200).json({
        success: true,
        result: data
      });
    }

    return res.status(400).json({ error: `Unknown action: ${action}` });

  } catch (error) {
    console.error('[ADMIN MARKETING API ERROR]:', error);
    return res.status(error.status || 500).json({
      error: error.message || 'Internal server error'
    });
  }
}
