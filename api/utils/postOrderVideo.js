const GLOBAL_VIDEO_SETTING_KEYS = [
  'post_order_global_video_enabled',
  'post_order_global_video_url',
  'post_order_global_video_title',
];

/**
 * Resolves the applicable mandatory post-order video configuration.
 * Priority: Service-specific -> Promotion Package-specific -> Global fallback.
 */
export async function resolvePostOrderVideoConfig({
  supabase,
  serviceRecord = null,
  packageRecord = null,
}) {
  const serviceUrl = typeof serviceRecord?.post_order_video_url === 'string'
    ? serviceRecord.post_order_video_url.trim()
    : '';
  if (serviceRecord?.post_order_video_enabled && serviceUrl) {
    return {
      source_type: 'service',
      video_url: serviceUrl,
      video_title: (serviceRecord.post_order_video_title || '').trim() || serviceRecord.name || 'Important Order Video',
      service_id: serviceRecord.id || null,
      promotion_package_id: null,
    };
  }

  const packageUrl = typeof packageRecord?.post_order_video_url === 'string'
    ? packageRecord.post_order_video_url.trim()
    : '';
  if (packageRecord?.post_order_video_enabled && packageUrl) {
    return {
      source_type: 'package',
      video_url: packageUrl,
      video_title: (packageRecord.post_order_video_title || '').trim() || packageRecord.name || 'Important Order Video',
      service_id: null,
      promotion_package_id: packageRecord.id || null,
    };
  }

  if (!supabase) return null;

  const { data: settingsRows, error: settingsError } = await supabase
    .from('app_settings')
    .select('key, value')
    .in('key', GLOBAL_VIDEO_SETTING_KEYS);

  if (settingsError) {
    console.warn('[PostOrderVideo] Failed to read global post-order video settings:', settingsError.message);
    return null;
  }

  const settingsMap = {};
  for (const row of settingsRows || []) {
    settingsMap[row.key] = row.value;
  }

  const globalEnabled = settingsMap.post_order_global_video_enabled === 'true';
  const globalUrl = typeof settingsMap.post_order_global_video_url === 'string'
    ? settingsMap.post_order_global_video_url.trim()
    : '';

  if (globalEnabled && globalUrl) {
    return {
      source_type: 'global',
      video_url: globalUrl,
      video_title: (settingsMap.post_order_global_video_title || '').trim() || 'Important Order Instructions',
      service_id: serviceRecord?.id || null,
      promotion_package_id: packageRecord?.id || null,
    };
  }

  return null;
}

/**
 * Resolves and persists a pending post-order video watch record for a successfully placed order.
 * Fails open so an already-placed order is never blocked by video tracking issues.
 */
export async function resolveAndCreatePostOrderVideo({
  supabase,
  userId,
  orderId,
  serviceRecord = null,
  packageRecord = null,
}) {
  if (!supabase || !userId || !orderId) return null;

  try {
    const config = await resolvePostOrderVideoConfig({
      supabase,
      serviceRecord,
      packageRecord,
    });

    if (!config) return null;

    const payload = {
      user_id: userId,
      order_id: String(orderId),
      service_id: config.service_id,
      promotion_package_id: config.promotion_package_id,
      source_type: config.source_type,
      video_url: config.video_url,
      video_title: config.video_title,
      watched_seconds: 0,
      max_progress: 0,
      completed: false,
    };

    const { data, error } = await supabase
      .from('post_order_video_watches')
      .upsert(payload, { onConflict: 'user_id,order_id' })
      .select('id, user_id, order_id, service_id, promotion_package_id, source_type, video_url, video_title, watched_seconds, duration_seconds, max_progress, completed, created_at')
      .single();

    if (error) {
      console.warn('[PostOrderVideo] Failed to persist pending watch:', error.message);
      return null;
    }

    return data;
  } catch (err) {
    console.warn('[PostOrderVideo] Unexpected error creating pending watch:', err.message);
    return null;
  }
}
