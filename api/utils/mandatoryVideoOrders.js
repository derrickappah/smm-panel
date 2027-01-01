import { completeDueOrders, isMissingAutoCompleteColumnError } from './autoCompleteOrder.js';

const WATCH_CHUNK_SIZE = 80;
const MAX_WATCH_FILTER_SCAN = 400;

export function isMissingAdminProcessedError(error) {
  if (!error) return false;
  const message = String(error.message || '').toLowerCase();
  return message.includes('admin_processed');
}

export function isMissingVideoSchemaError(error) {
  if (!error) return false;
  const code = String(error.code || '');
  const message = String(error.message || '').toLowerCase();
  return (
    code === '42703' ||
    code === '42P01' ||
    code === 'PGRST204' ||
    code === 'PGRST205' ||
    message.includes('post_order_video') ||
    message.includes('auto_complete') ||
    message.includes('admin_processed') ||
    message.includes('quantity_max') ||
    message.includes('does not exist') ||
    message.includes('schema cache')
  );
}

export function buildOrderSelectFields({
  includeAutoComplete = true,
  includeVideoCatalogMeta = true,
  includeAdminProcessed = false,
  includeQuantityMax = true,
} = {}) {
  const autoCol = includeAutoComplete ? ' auto_complete_at,' : '';
  const quantityMaxCol = includeQuantityMax ? ' quantity_max,' : '';
  const pkgQuantityMaxCol = includeQuantityMax ? ', quantity_max' : '';
  const processedCols = includeAdminProcessed
    ? ' admin_processed, admin_processed_at, admin_processed_by, admin_processed_by_name,'
    : '';
  const serviceExtra = includeVideoCatalogMeta
    ? ', post_order_video_enabled, post_order_video_title, post_order_video_url'
    : '';
  const serviceAutoExtra = includeAutoComplete
    ? ', auto_complete_enabled, auto_complete_minutes'
    : '';

  return `
    id, api_order_id, user_id, service_id, promotion_package_id, link, quantity,${quantityMaxCol} total_cost, status,
    start_count, remains, runs, interval, api_order_params,
    smmgen_order_id, smmcost_order_id, jbsmmpanel_order_id, worldofsmm_order_id, g1618_order_id, oldsmm_order_id, apiowner_order_id, tiksta_order_id, smmraja_order_id, smmtake_order_id, quickmedia_order_id,
    component_provider_order_ids, combo_id, combo_name, combo_item_name, service_name, is_combo,
    dynamic_provider, dynamic_order_id, comments, last_provider_error, provider_error_details,
    created_at, completed_at, refund_status, last_status_check,${autoCol}${processedCols}
    services (
      id, api_service_id, name, platform, service_type, send_to_telegram, smmgen_service_id, smmcost_service_id, jbsmmpanel_service_id,
      worldofsmm_service_id, g1618_service_id, oldsmm_service_id, apiowner_service_id, tiksta_service_id, smmraja_service_id, smmtake_service_id, quickmedia_service_id, is_combo${serviceExtra}${serviceAutoExtra}
    ),
    promotion_packages (
      id, api_service_id, name, platform, service_type, quantity${pkgQuantityMaxCol}, smmgen_service_id, oldsmm_service_id, apiowner_service_id, tiksta_service_id, smmraja_service_id, smmtake_service_id, quickmedia_service_id, is_combo${serviceExtra}${serviceAutoExtra}
    ),
    profiles (
      name, email, phone_number, role
    )
  `;
}

export async function applyOrderFilters(query, {
  supabase,
  statusFilter = 'all',
  dateFilter = '',
  searchTerm = '',
  searchType = 'all',
  adminProcessedFilter = 'all',
}) {
  let q = query;
  const hasStatus = Boolean(statusFilter && statusFilter !== 'all');
  const hasDate = Boolean(dateFilter);
  const hasSearch = Boolean(searchTerm && String(searchTerm).trim());

  if (adminProcessedFilter === 'processed') {
    q = q.eq('admin_processed', true);
  } else if (adminProcessedFilter === 'unprocessed') {
    q = q
      .eq('admin_processed', false)
      .neq('status', 'canceled')
      .neq('status', 'cancelled')
      .neq('status', 'refunded')
      .neq('status', 'submission_failed')
      .or('refund_status.is.null,refund_status.neq.succeeded');
  }

  if (hasStatus) {
    if (statusFilter === 'refunded') {
      q = q.or('status.eq.refunded,refund_status.eq.succeeded');
    } else if (statusFilter === 'canceled') {
      q = q.or('status.eq.canceled,status.eq.cancelled');
    } else if (statusFilter === 'processing_group') {
      q = q.in('status', ['pending', 'processing', 'in progress']);
    } else if (statusFilter === 'failed_to_smmgen') {
      q = q.is('smmgen_order_id', null)
        .is('smmcost_order_id', null)
        .is('jbsmmpanel_order_id', null)
        .is('worldofsmm_order_id', null)
        .is('g1618_order_id', null)
        .is('oldsmm_order_id', null)
        .is('apiowner_order_id', null)
        .neq('status', 'completed')
        .neq('status', 'cancelled')
        .neq('status', 'canceled')
        .neq('status', 'refunded');
    } else {
      q = q.eq('status', statusFilter);
    }
  }

  if (hasDate) {
    const filterDate = new Date(`${dateFilter}T00:00:00.000Z`);
    const filterDateEnd = new Date(`${dateFilter}T23:59:59.999Z`);
    if (!Number.isNaN(filterDate.getTime()) && !Number.isNaN(filterDateEnd.getTime())) {
      q = q.gte('created_at', filterDate.toISOString()).lte('created_at', filterDateEnd.toISOString());
    }
  }

  if (hasSearch) {
    const trimmedSearch = String(searchTerm).trim();
    const searchPattern = `%${trimmedSearch}%`;
    const isUuid = /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/.test(trimmedSearch);
    const isNumeric = /^\d+$/.test(trimmedSearch);
    const NO_MATCH_UUID = '00000000-0000-0000-0000-000000000000';

    const digitsOnly = trimmedSearch.replace(/[\s\-()]/g, '');
    const looksLikePhone = /^\+?\d{7,15}$/.test(digitsOnly);
    const buildPhonePattern = () => {
      const bare = digitsOnly.replace(/^\+/, '');
      if (bare.startsWith('0') && bare.length === 10) {
        return `%${bare.slice(1)}%`;
      }
      return `%${bare}%`;
    };
    const phonePattern = looksLikePhone ? buildPhonePattern() : searchPattern;

    const buildOrderIdConds = (exact = false) => {
      if (isUuid) {
        return [`id.eq.${trimmedSearch}`];
      }
      if (exact || isNumeric) {
        const conds = [
          `smmgen_order_id.eq.${trimmedSearch}`,
          `smmcost_order_id.eq.${trimmedSearch}`,
          `worldofsmm_order_id.eq.${trimmedSearch}`,
          `g1618_order_id.eq.${trimmedSearch}`,
          `oldsmm_order_id.eq.${trimmedSearch}`,
          `apiowner_order_id.eq.${trimmedSearch}`,
          `tiksta_order_id.eq.${trimmedSearch}`,
          `smmraja_order_id.eq.${trimmedSearch}`,
          `smmtake_order_id.eq.${trimmedSearch}`,
          `quickmedia_order_id.eq.${trimmedSearch}`,
          `dynamic_order_id.eq.${trimmedSearch}`,
        ];
        if (isNumeric) {
          conds.push(`jbsmmpanel_order_id.eq.${trimmedSearch}`);
          conds.push(`api_order_id.eq.${trimmedSearch}`);
        }
        return conds;
      }
      return [
        `smmgen_order_id.ilike.${searchPattern}`,
        `smmcost_order_id.ilike.${searchPattern}`,
        `worldofsmm_order_id.ilike.${searchPattern}`,
        `g1618_order_id.ilike.${searchPattern}`,
        `oldsmm_order_id.ilike.${searchPattern}`,
        `apiowner_order_id.ilike.${searchPattern}`,
        `tiksta_order_id.ilike.${searchPattern}`,
        `smmraja_order_id.ilike.${searchPattern}`,
        `smmtake_order_id.ilike.${searchPattern}`,
        `quickmedia_order_id.ilike.${searchPattern}`,
        `dynamic_order_id.ilike.${searchPattern}`,
      ];
    };

    if (searchType === 'link') {
      q = q.ilike('link', searchPattern);
    } else if (searchType === 'order_id') {
      q = q.or(buildOrderIdConds().join(','));
    } else if (searchType === 'service_name') {
      const conds = [`service_name.ilike.${searchPattern}`];
      if (supabase) {
        const { data: matchingServices } = await supabase
          .from('services')
          .select('id')
          .ilike('name', searchPattern)
          .limit(30);
        if (matchingServices && matchingServices.length > 0) {
          conds.push(`service_id.in.(${matchingServices.map((s) => s.id).join(',')})`);
        }
      }
      q = q.or(conds.join(','));
    } else if (searchType === 'package_name') {
      let matchingIds = [];
      if (supabase) {
        const { data: matchingPackages } = await supabase
          .from('promotion_packages')
          .select('id')
          .ilike('name', searchPattern)
          .limit(30);
        matchingIds = (matchingPackages || []).map((p) => p.id);
      }
      if (matchingIds.length > 0) {
        q = q.in('promotion_package_id', matchingIds);
      } else {
        q = q.eq('promotion_package_id', NO_MATCH_UUID);
      }
    } else if (searchType === 'user_name') {
      let matchingIds = [];
      if (supabase) {
        const { data: matchingProfiles } = await supabase
          .from('profiles')
          .select('id')
          .ilike('name', searchPattern)
          .limit(30);
        matchingIds = (matchingProfiles || []).map((p) => p.id);
      }
      if (matchingIds.length > 0) {
        q = q.in('user_id', matchingIds);
      } else {
        q = q.eq('user_id', NO_MATCH_UUID);
      }
    } else if (searchType === 'user_info') {
      let matchingIds = [];
      if (supabase) {
        const { data: matchingProfiles } = await supabase
          .from('profiles')
          .select('id')
          .or(`name.ilike.${searchPattern},email.ilike.${searchPattern},phone_number.ilike.${phonePattern}`)
          .limit(30);
        matchingIds = (matchingProfiles || []).map((p) => p.id);
      }
      if (matchingIds.length > 0) {
        q = q.in('user_id', matchingIds);
      } else {
        q = q.eq('user_id', NO_MATCH_UUID);
      }
    } else {
      // 'all' - fast-path by input shape to keep search under 1s
      const looksLikeUrl = /^(https?:\/\/|www\.)/i.test(trimmedSearch) || trimmedSearch.includes('/');

      if (isUuid) {
        q = q.or(`id.eq.${trimmedSearch},user_id.eq.${trimmedSearch}`);
      } else if (isNumeric) {
        const conds = [...buildOrderIdConds(true)];
        if (supabase && looksLikePhone) {
          const { data: matchingProfiles } = await supabase
            .from('profiles')
            .select('id')
            .ilike('phone_number', phonePattern)
            .limit(30);
          if (matchingProfiles && matchingProfiles.length > 0) {
            conds.push(`user_id.in.(${matchingProfiles.map((p) => p.id).join(',')})`);
          }
        }
        q = q.or(conds.join(','));
      } else if (looksLikeUrl) {
        q = q.ilike('link', searchPattern);
      } else {
        const idConds = [];

        if (supabase) {
          const [servicesRes, packagesRes, profilesRes] = await Promise.all([
            supabase.from('services').select('id').ilike('name', searchPattern).limit(30),
            supabase.from('promotion_packages').select('id').ilike('name', searchPattern).limit(30),
            supabase
              .from('profiles')
              .select('id')
              .or(`name.ilike.${searchPattern},email.ilike.${searchPattern},phone_number.ilike.${phonePattern}`)
              .limit(30),
          ]);

          if (servicesRes.data && servicesRes.data.length > 0) {
            idConds.push(`service_id.in.(${servicesRes.data.map((s) => s.id).join(',')})`);
          }
          if (packagesRes.data && packagesRes.data.length > 0) {
            idConds.push(`promotion_package_id.in.(${packagesRes.data.map((p) => p.id).join(',')})`);
          }
          if (profilesRes.data && profilesRes.data.length > 0) {
            idConds.push(`user_id.in.(${profilesRes.data.map((p) => p.id).join(',')})`);
          }
        }

        if (idConds.length > 0) {
          // Use indexed FK lookups only to avoid full-table ilike scans on orders
          q = q.or(idConds.join(','));
        } else {
          // Fallback only when no profile/service/package matched
          q = q.or(`service_name.ilike.${searchPattern},link.ilike.${searchPattern}`);
        }
      }
    }
  }

  return { query: q };
}

async function fetchCatalogTable(supabase, tableName) {
  const fullSelect = 'id, name, platform, post_order_video_enabled, post_order_video_title, post_order_video_url, auto_complete_enabled, auto_complete_minutes';
  const videoOnlySelect = 'id, name, platform, post_order_video_enabled, post_order_video_title, post_order_video_url';

  let { data, error } = await supabase
    .from(tableName)
    .select(fullSelect)
    .eq('post_order_video_enabled', true)
    .order('name', { ascending: true });

  if (error && isMissingAutoCompleteColumnError(error)) {
    const retry = await supabase
      .from(tableName)
      .select(videoOnlySelect)
      .eq('post_order_video_enabled', true)
      .order('name', { ascending: true });
    data = retry.data;
    error = retry.error;
  }

  if (error && isMissingVideoSchemaError(error)) {
    return { rows: [], schemaReady: false };
  }

  if (error) {
    console.warn(`[MandatoryVideoOrders] Failed to query ${tableName}:`, error.message);
    return { rows: [], schemaReady: true };
  }

  return { rows: data || [], schemaReady: true };
}

export async function fetchVideoCatalog(supabase) {
  const [servicesRes, packagesRes] = await Promise.all([
    fetchCatalogTable(supabase, 'services'),
    fetchCatalogTable(supabase, 'promotion_packages'),
  ]);

  return {
    services: servicesRes.rows,
    packages: packagesRes.rows,
    serviceSchemaReady: servicesRes.schemaReady && packagesRes.schemaReady,
  };
}

export async function fetchWatchSummaryStats(supabase) {
  const safeCount = async (applyFn) => {
    let q = supabase.from('post_order_video_watches').select('id', { count: 'exact', head: true });
    if (applyFn) q = applyFn(q);
    return await q;
  };

  const [totalRes, watchedRes, pendingRes, dismissedRes] = await Promise.all([
    safeCount(null),
    safeCount((q) => q.eq('completed', true)),
    safeCount((q) => q.eq('completed', false).eq('dismissed_on_error', false)),
    safeCount((q) => q.eq('dismissed_on_error', true)),
  ]);

  const anyError = totalRes.error || watchedRes.error || pendingRes.error || dismissedRes.error;
  if (anyError && isMissingVideoSchemaError(anyError)) {
    return {
      watchTableReady: false,
      totalWatches: 0,
      watchedCount: 0,
      pendingWatchCount: 0,
      dismissedCount: 0,
    };
  }

  return {
    watchTableReady: true,
    totalWatches: totalRes.count || 0,
    watchedCount: watchedRes.count || 0,
    pendingWatchCount: pendingRes.count || 0,
    dismissedCount: dismissedRes.count || 0,
  };
}

function buildFilteredWatchQuery(supabase, { videoWatchFilter = 'all', videoTargetFilter = 'all' }) {
  let q = supabase
    .from('post_order_video_watches')
    .select('id, user_id, order_id, service_id, promotion_package_id, source_type, video_url, video_title, watched_seconds, duration_seconds, max_progress, completed, completed_at, dismissed_on_error, created_at, updated_at', { count: 'exact' });

  if (videoWatchFilter === 'watched') {
    q = q.eq('completed', true);
  } else if (videoWatchFilter === 'pending') {
    q = q.eq('completed', false).eq('dismissed_on_error', false);
  } else if (videoWatchFilter === 'dismissed') {
    q = q.eq('dismissed_on_error', true);
  }

  if (videoTargetFilter === 'global') {
    q = q.eq('source_type', 'global');
  } else if (typeof videoTargetFilter === 'string' && videoTargetFilter.startsWith('service:')) {
    q = q.eq('service_id', videoTargetFilter.slice('service:'.length));
  } else if (typeof videoTargetFilter === 'string' && videoTargetFilter.startsWith('package:')) {
    q = q.eq('promotion_package_id', videoTargetFilter.slice('package:'.length));
  }

  return q.order('created_at', { ascending: false });
}

async function fetchOrdersWithSchemaFallback(supabase, buildQuery) {
  let result = await buildQuery({
    includeAutoComplete: true,
    includeVideoCatalogMeta: true,
    includeAdminProcessed: true,
    includeQuantityMax: true,
  });

  if (result.error && isMissingVideoSchemaError(result.error)) {
    result = await buildQuery({
      includeAutoComplete: true,
      includeVideoCatalogMeta: true,
      includeAdminProcessed: !isMissingAdminProcessedError(result.error),
      includeQuantityMax: false,
    });
  }

  if (result.error && isMissingVideoSchemaError(result.error)) {
    result = await buildQuery({
      includeAutoComplete: false,
      includeVideoCatalogMeta: false,
      includeAdminProcessed: false,
      includeQuantityMax: false,
    });
  }

  return result;
}

async function fetchAdminProcessedStats(supabase, scopeClauses = []) {
  if (!supabase || scopeClauses.length === 0) {
    return {
      adminProcessedSchemaReady: true,
      adminProcessedCount: 0,
      needsProcessingCount: 0,
    };
  }

  const scopeExpr = scopeClauses.join(',');

  const [processedRes, unprocessedRes] = await Promise.all([
    supabase
      .from('orders')
      .select('id', { count: 'exact', head: true })
      .or(scopeExpr)
      .eq('admin_processed', true),
    supabase
      .from('orders')
      .select('id', { count: 'exact', head: true })
      .or(scopeExpr)
      .eq('admin_processed', false)
      .neq('status', 'canceled')
      .neq('status', 'cancelled')
      .neq('status', 'refunded')
      .neq('status', 'submission_failed')
      .or('refund_status.is.null,refund_status.neq.succeeded'),
  ]);

  const err = processedRes.error || unprocessedRes.error;
  if (err && isMissingVideoSchemaError(err)) {
    return {
      adminProcessedSchemaReady: false,
      adminProcessedCount: 0,
      needsProcessingCount: 0,
    };
  }

  return {
    adminProcessedSchemaReady: true,
    adminProcessedCount: processedRes.count || 0,
    needsProcessingCount: unprocessedRes.count || 0,
  };
}

/**
 * Updates `admin_processed` tracking fields on one or more orders.
 */
export async function setOrdersAdminProcessed({
  supabase,
  orderIds = [],
  processed = true,
  adminUser = null,
}) {
  if (!supabase) {
    throw new Error('Supabase client is required');
  }

  const normalizedIds = Array.from(
    new Set(
      (Array.isArray(orderIds) ? orderIds : [orderIds])
        .map((id) => String(id || '').trim())
        .filter(Boolean)
    )
  ).slice(0, 100);

  if (normalizedIds.length === 0) {
    return { updatedOrders: [], updatedCount: 0, migrationRequired: false };
  }

  const isProcessed = Boolean(processed);
  let adminDisplayName =
    adminUser?.user_metadata?.name ||
    adminUser?.email ||
    'Admin';

  if (isProcessed && adminUser?.id) {
    try {
      const { data: profile } = await supabase
        .from('profiles')
        .select('name, email')
        .eq('id', adminUser.id)
        .single();
      if (profile?.name || profile?.email) {
        adminDisplayName = profile.name || profile.email;
      }
    } catch {
      // Non-fatal; fallback to email/Admin label
    }
  }

  const updates = isProcessed
    ? {
        admin_processed: true,
        admin_processed_at: new Date().toISOString(),
        admin_processed_by: adminUser?.id || null,
        admin_processed_by_name: adminDisplayName,
      }
    : {
        admin_processed: false,
        admin_processed_at: null,
        admin_processed_by: null,
        admin_processed_by_name: null,
      };

  const { data, error } = await supabase
    .from('orders')
    .update(updates)
    .in('id', normalizedIds)
    .select('id, admin_processed, admin_processed_at, admin_processed_by, admin_processed_by_name');

  if (error) {
    if (isMissingVideoSchemaError(error) || isMissingAdminProcessedError(error)) {
      return {
        migrationRequired: true,
        updatedOrders: [],
        updatedCount: 0,
        errorMessage: error.message,
      };
    }
    throw error;
  }

  return {
    migrationRequired: false,
    updatedOrders: data || [],
    updatedCount: (data || []).length,
  };
}

async function fetchWatchesByOrderIds(supabase, orderIds) {
  const watchMap = new Map();
  if (!orderIds || orderIds.length === 0) return watchMap;

  for (let i = 0; i < orderIds.length; i += WATCH_CHUNK_SIZE) {
    const chunk = orderIds.slice(i, i + WATCH_CHUNK_SIZE);
    const { data, error } = await supabase
      .from('post_order_video_watches')
      .select('id, user_id, order_id, service_id, promotion_package_id, source_type, video_url, video_title, watched_seconds, duration_seconds, max_progress, completed, completed_at, dismissed_on_error, created_at, updated_at')
      .in('order_id', chunk);

    if (error) {
      if (!isMissingVideoSchemaError(error)) {
        console.warn('[MandatoryVideoOrders] Failed to enrich watches:', error.message);
      }
      return watchMap;
    }

    for (const row of data || []) {
      watchMap.set(String(row.order_id), row);
    }
  }

  return watchMap;
}

/**
 * Fetches mandatory-video service/package/global orders with watch telemetry and auto-complete deadlines.
 */
export async function queryMandatoryVideoOrders({
  supabase,
  pageNum = 0,
  limitNum = 50,
  statusFilter = 'all',
  dateFilter = '',
  searchTerm = '',
  searchType = 'all',
  videoWatchFilter = 'all',
  videoTargetFilter = 'all',
  adminProcessedFilter = 'all',
}) {
  await completeDueOrders(supabase);

  const [catalog, watchStats] = await Promise.all([
    fetchVideoCatalog(supabase),
    fetchWatchSummaryStats(supabase),
  ]);

  const serviceIdSet = new Set(catalog.services.map((s) => s.id));
  const packageIdSet = new Set(catalog.packages.map((p) => p.id));
  const extraOrderIdSet = new Set();

  if (watchStats.watchTableReady) {
    const { data: recentWatches } = await supabase
      .from('post_order_video_watches')
      .select('order_id, service_id, promotion_package_id, source_type')
      .order('created_at', { ascending: false })
      .limit(200);

    for (const w of recentWatches || []) {
      if (w.service_id) serviceIdSet.add(w.service_id);
      else if (w.promotion_package_id) packageIdSet.add(w.promotion_package_id);
      else if (w.order_id && extraOrderIdSet.size < WATCH_CHUNK_SIZE) {
        extraOrderIdSet.add(String(w.order_id));
      }
    }
  }

  const globalScopeClauses = [];
  if (serviceIdSet.size > 0) {
    globalScopeClauses.push(`service_id.in.(${Array.from(serviceIdSet).slice(0, WATCH_CHUNK_SIZE).join(',')})`);
  }
  if (packageIdSet.size > 0) {
    globalScopeClauses.push(`promotion_package_id.in.(${Array.from(packageIdSet).slice(0, WATCH_CHUNK_SIZE).join(',')})`);
  }
  if (extraOrderIdSet.size > 0) {
    globalScopeClauses.push(`id.in.(${Array.from(extraOrderIdSet).slice(0, WATCH_CHUNK_SIZE).join(',')})`);
  }

  const processedStats = await fetchAdminProcessedStats(supabase, globalScopeClauses);
  const effectiveAdminProcessedFilter = processedStats.adminProcessedSchemaReady ? adminProcessedFilter : 'all';

  const from = pageNum * limitNum;
  const to = from + limitNum - 1;
  const hasOrderFilters = Boolean(
    (statusFilter && statusFilter !== 'all') ||
    dateFilter ||
    (searchTerm && String(searchTerm).trim()) ||
    (effectiveAdminProcessedFilter && effectiveAdminProcessedFilter !== 'all')
  );

  // Path A: Watch-state filtered ('watched' | 'pending' | 'dismissed') or explicit 'global' source
  if (videoWatchFilter !== 'all' || videoTargetFilter === 'global') {
    if (!watchStats.watchTableReady) {
      return {
        orders: [],
        total: 0,
        catalog,
        summary: {
          ...watchStats,
          ...processedStats,
          schemaReady: false,
        },
      };
    }

    if (!hasOrderFilters) {
      const { data: watchRows, count: watchCount, error: watchError } = await buildFilteredWatchQuery(
        supabase,
        { videoWatchFilter, videoTargetFilter }
      ).range(from, to);

      if (watchError) {
        throw watchError;
      }

      const orderIds = (watchRows || []).map((w) => String(w.order_id));
      const watchByOrderId = new Map((watchRows || []).map((w) => [String(w.order_id), w]));
      const ordersById = new Map();

      for (let i = 0; i < orderIds.length; i += WATCH_CHUNK_SIZE) {
        const chunk = orderIds.slice(i, i + WATCH_CHUNK_SIZE);
        const { data: chunkOrders, error: chunkError } = await fetchOrdersWithSchemaFallback(
          supabase,
          ({ includeAutoComplete, includeVideoCatalogMeta, includeAdminProcessed, includeQuantityMax }) =>
            supabase
              .from('orders')
              .select(
                buildOrderSelectFields({
                  includeAutoComplete,
                  includeVideoCatalogMeta,
                  includeAdminProcessed,
                  includeQuantityMax,
                })
              )
              .in('id', chunk)
        );
        if (chunkError) throw chunkError;
        for (const o of chunkOrders || []) {
          ordersById.set(String(o.id), o);
        }
      }

      const mergedOrders = orderIds
        .map((id) => {
          const order = ordersById.get(id);
          if (!order) return null;
          return { ...order, video_watch: watchByOrderId.get(id) || null };
        })
        .filter(Boolean);

      return {
        orders: mergedOrders,
        total: watchCount || mergedOrders.length,
        catalog,
        summary: {
          ...watchStats,
          ...processedStats,
          schemaReady: catalog.serviceSchemaReady && watchStats.watchTableReady,
        },
      };
    }

    // With order status/date/search/processed filters combined with watch filter: scan recent watches in chunks
    const { data: candidateWatches, error: scanError } = await buildFilteredWatchQuery(
      supabase,
      { videoWatchFilter, videoTargetFilter }
    ).limit(MAX_WATCH_FILTER_SCAN);

    if (scanError) throw scanError;

    const watchByOrderId = new Map((candidateWatches || []).map((w) => [String(w.order_id), w]));
    const candidateIds = (candidateWatches || []).map((w) => String(w.order_id));
    const collected = [];

    for (let i = 0; i < candidateIds.length; i += WATCH_CHUNK_SIZE) {
      const chunk = candidateIds.slice(i, i + WATCH_CHUNK_SIZE);
      const { data: chunkOrders, error: chunkError } = await fetchOrdersWithSchemaFallback(
        supabase,
        async ({ includeAutoComplete, includeVideoCatalogMeta, includeAdminProcessed, includeQuantityMax }) => {
          const base = supabase
            .from('orders')
            .select(
              buildOrderSelectFields({
                includeAutoComplete,
                includeVideoCatalogMeta,
                includeAdminProcessed,
                includeQuantityMax,
              })
            )
            .in('id', chunk);
          const { query: filtered } = await applyOrderFilters(base, {
            supabase,
            statusFilter,
            dateFilter,
            searchTerm,
            searchType,
            adminProcessedFilter: effectiveAdminProcessedFilter,
          });
          return await filtered.order('created_at', { ascending: false });
        }
      );
      if (chunkError) throw chunkError;
      for (const o of chunkOrders || []) {
        collected.push({ ...o, video_watch: watchByOrderId.get(String(o.id)) || null });
      }
    }

    collected.sort((a, b) => new Date(b.created_at) - new Date(a.created_at));
    return {
      orders: collected.slice(from, to + 1),
      total: collected.length,
      catalog,
      summary: {
        ...watchStats,
        ...processedStats,
        schemaReady: catalog.serviceSchemaReady && watchStats.watchTableReady,
      },
    };
  }

  // Path B: All watch states for video-enabled services/packages/watches
  const targetClauses = [];
  if (typeof videoTargetFilter === 'string' && videoTargetFilter.startsWith('service:')) {
    targetClauses.push(`service_id.eq.${videoTargetFilter.slice('service:'.length)}`);
  } else if (typeof videoTargetFilter === 'string' && videoTargetFilter.startsWith('package:')) {
    targetClauses.push(`promotion_package_id.eq.${videoTargetFilter.slice('package:'.length)}`);
  } else {
    targetClauses.push(...globalScopeClauses);
  }

  if (targetClauses.length === 0) {
    return {
      orders: [],
      total: 0,
      catalog,
      summary: {
        ...watchStats,
        ...processedStats,
        schemaReady: catalog.serviceSchemaReady && watchStats.watchTableReady,
      },
    };
  }

  const { data: orders, count: totalCount, error: ordersError } = await fetchOrdersWithSchemaFallback(
    supabase,
    async ({ includeAutoComplete, includeVideoCatalogMeta, includeAdminProcessed, includeQuantityMax }) => {
      let q = supabase
        .from('orders')
        .select(
          buildOrderSelectFields({
            includeAutoComplete,
            includeVideoCatalogMeta,
            includeAdminProcessed,
            includeQuantityMax,
          }),
          { count: 'exact' }
        )
        .or(targetClauses.join(','));

      const { query: filtered } = await applyOrderFilters(q, {
        supabase,
        statusFilter,
        dateFilter,
        searchTerm,
        searchType,
        adminProcessedFilter: effectiveAdminProcessedFilter,
      });

      return await filtered.order('created_at', { ascending: false }).range(from, to);
    }
  );

  if (ordersError) {
    throw ordersError;
  }

  const orderIds = (orders || []).map((o) => String(o.id));
  const watchMap = watchStats.watchTableReady ? await fetchWatchesByOrderIds(supabase, orderIds) : new Map();

  return {
    orders: (orders || []).map((o) => ({
      ...o,
      video_watch: watchMap.get(String(o.id)) || null,
    })),
    total: totalCount || (orders?.length || 0),
    catalog,
    summary: {
      ...watchStats,
      ...processedStats,
      schemaReady: catalog.serviceSchemaReady && watchStats.watchTableReady,
    },
  };
}
