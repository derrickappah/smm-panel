import { getServiceRoleClient } from './auth.js';
import { getCached, setCached } from './redisClient.js';

const FALLBACK_SECRET_KEY = process.env.BACHS_SECRET_KEY || '';
const FALLBACK_WEBHOOK_SECRET = process.env.BACHS_WEBHOOK_SECRET || '';
const FALLBACK_MODE = (process.env.BACHS_MODE || 'sandbox').toLowerCase().trim();
const BACHS_CONFIG_CACHE_KEY = 'smm:config:bachs_v1';
const BACHS_CONFIG_TTL_SECONDS = 300; // 5 minutes

/**
 * Get dynamic Bachs configuration.
 * Prioritizes database `app_settings` and falls back to environment variables.
 */
export async function getBachsConfig(supabaseClient = null) {
  try {
    const cached = await getCached(BACHS_CONFIG_CACHE_KEY);
    if (cached && typeof cached === 'object' && cached.baseUrl) {
      return cached;
    }

    const supabase = supabaseClient || getServiceRoleClient();
    const { data: settings, error } = await supabase
      .from('app_settings')
      .select('key, value')
      .in('key', [
        'bachs_secret_key',
        'bachs_webhook_secret',
        'bachs_mode',
        'payment_method_bachs_enabled',
        'payment_method_bachs_min_deposit'
      ]);

    if (error) {
      console.warn('[Bachs Config] Error reading app_settings, using fallback env:', error.message);
    }

    const settingsMap = (settings || []).reduce((acc, row) => {
      acc[row.key] = row.value;
      return acc;
    }, {});

    const secretKey = settingsMap.bachs_secret_key || FALLBACK_SECRET_KEY;
    const webhookSecret = settingsMap.bachs_webhook_secret || FALLBACK_WEBHOOK_SECRET;
    const rawMode = (settingsMap.bachs_mode || FALLBACK_MODE || 'sandbox').toLowerCase().trim();
    const isConfigured = !!(secretKey && webhookSecret);
    const isEnabled = isConfigured && settingsMap.payment_method_bachs_enabled !== 'false';
    const minDeposit = parseFloat(settingsMap.payment_method_bachs_min_deposit || '1');

    // Auto-detect live mode if secret key starts with sk_live_ or mode is explicitly 'live'/'production'
    const isLive = secretKey.startsWith('sk_live_') || rawMode === 'live' || rawMode === 'production';
    const baseUrl = isLive ? 'https://api.bachs.io' : 'https://sandbox-api.bachs.io';

    const result = {
      secretKey,
      webhookSecret,
      mode: isLive ? 'live' : 'sandbox',
      isLive,
      isEnabled,
      minDeposit: isNaN(minDeposit) ? 1 : minDeposit,
      baseUrl,
      checkoutSessionsUrl: `${baseUrl}/v1/checkout-sessions`
    };
    await setCached(BACHS_CONFIG_CACHE_KEY, result, BACHS_CONFIG_TTL_SECONDS);
    return result;
  } catch (err) {
    console.error('[Bachs Config] Failed to load config:', err);
    const isLive = FALLBACK_SECRET_KEY.startsWith('sk_live_') || FALLBACK_MODE === 'live' || FALLBACK_MODE === 'production';
    const baseUrl = isLive ? 'https://api.bachs.io' : 'https://sandbox-api.bachs.io';
    return {
      secretKey: FALLBACK_SECRET_KEY,
      webhookSecret: FALLBACK_WEBHOOK_SECRET,
      mode: isLive ? 'live' : 'sandbox',
      isLive,
      isEnabled: false,
      minDeposit: 1,
      baseUrl,
      checkoutSessionsUrl: `${baseUrl}/v1/checkout-sessions`
    };
  }
}
