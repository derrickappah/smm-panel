import { useState, useEffect, useMemo } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase } from '@/lib/supabase';
import { queryClient as defaultQueryClient } from '@/lib/queryClient';

export const PAYMENT_SETTINGS_QUERY_KEY = ['payment-settings'];

export const DEFAULT_PAYMENT_ORDER = [
  'moolre_web',
  'bachs',
  'expresspay',
  'hubtel',
  'paystack',
  'manual',
  'korapay_ghs',
  'korapay_ngn',
  'moolre'
];

// Centralized default values to avoid hardcoding in multiple places
export const DEFAULT_PAYMENT_SETTINGS = {
  paymentMethodSettings: {
    paystack_enabled: false,
    manual_enabled: false,
    hubtel_enabled: false,
    korapay_enabled: false,
    korapay_ghs_enabled: false,
    korapay_ngn_enabled: false,
    moolre_enabled: false,
    moolre_web_enabled: true, // Enable by default for immediate UI
    expresspay_enabled: true,
    bachs_enabled: true
  },
  paymentMethodsOrder: DEFAULT_PAYMENT_ORDER,
  minDepositSettings: {
    paystack_min: 10,
    manual_min: 10,
    hubtel_min: 1,
    korapay_min: 1,
    korapay_ghs_min: 1,
    korapay_ngn_min: 1,
    moolre_min: 1,
    moolre_web_min: 1,
    expresspay_min: 1,
    bachs_min: 1
  },
  manualDepositDetails: {
    phone_number: '',
    account_name: '',
    instructions: ''
  },
  whatsappNumber: '0500861771',
  supportPhoneNumber: '0500861771',
  telegramAccount: '',
  requireCaptcha: false, // Default to false (Admins can toggle on/off)
  requireOtp: false, // Default to false (Admins can toggle on/off)
  requirePhoneVerification: false, // Default to false (Admins can toggle on/off via Moolre SMS)
  moolreSenderId: 'Boostupgh',
  depositMethod: 'moolre_web' // Default method
};

export const prioritizeMoolreWeb = (order, paymentMethodSettings) => {
  const baseOrder = Array.isArray(order) && order.length > 0 ? order : DEFAULT_PAYMENT_ORDER;
  if (!paymentMethodSettings?.moolre_web_enabled) {
    return baseOrder;
  }
  return ['moolre_web', ...baseOrder.filter((m) => m !== 'moolre_web')];
};

export const isPaymentMethodEnabled = (method, paymentMethodSettings) => {
  if (!method || !paymentMethodSettings) return false;
  if (method === 'bachs') return !!paymentMethodSettings.bachs_enabled;
  if (method === 'paystack') return !!paymentMethodSettings.paystack_enabled;
  if (method === 'manual') return !!paymentMethodSettings.manual_enabled;
  if (method === 'hubtel') return !!paymentMethodSettings.hubtel_enabled;
  if (method === 'korapay_ghs') return !!paymentMethodSettings.korapay_ghs_enabled;
  if (method === 'korapay_ngn') return !!paymentMethodSettings.korapay_ngn_enabled;
  if (method === 'korapay') return false; // deprecated in favor of korapay_ghs / korapay_ngn
  if (method === 'moolre') return !!paymentMethodSettings.moolre_enabled;
  if (method === 'moolre_web') return !!paymentMethodSettings.moolre_web_enabled;
  if (method === 'expresspay') return !!paymentMethodSettings.expresspay_enabled;
  return false;
};

export const getFirstEnabledPaymentMethod = (paymentMethodSettings, paymentMethodsOrder = DEFAULT_PAYMENT_ORDER) => {
  if (!paymentMethodSettings) return null;
  const order = prioritizeMoolreWeb(paymentMethodsOrder, paymentMethodSettings);

  for (const method of order) {
    if (isPaymentMethodEnabled(method, paymentMethodSettings)) {
      return method;
    }
  }
  return null;
};

// Fetcher function that can be used by useQuery
export const fetchPaymentSettingsFn = async () => {
  const { data, error } = await supabase
    .from('app_settings')
    .select('key, value')
    .in('key', [
      'payment_method_paystack_enabled',
      'payment_method_manual_enabled',
      'payment_method_hubtel_enabled',
      'payment_method_korapay_enabled',
      'payment_method_korapay_ghs_enabled',
      'payment_method_korapay_ngn_enabled',
      'payment_method_moolre_enabled',
      'payment_method_moolre_web_enabled',
      'payment_method_expresspay_enabled',
      'payment_method_bachs_enabled',
      'payment_methods_order',
      'payment_method_paystack_min_deposit',
      'payment_method_manual_min_deposit',
      'payment_method_hubtel_min_deposit',
      'payment_method_korapay_min_deposit',
      'payment_method_korapay_ghs_min_deposit',
      'payment_method_korapay_ngn_min_deposit',
      'payment_method_moolre_min_deposit',
      'payment_method_moolre_web_min_deposit',
      'payment_method_expresspay_min_deposit',
      'payment_method_bachs_min_deposit',
      'manual_deposit_phone_number',
      'manual_deposit_account_name',
      'manual_deposit_instructions',
      'whatsapp_number',
      'require_captcha',
      'require_otp',
      'require_phone_verification',
      'moolre_sender_id',
      'hubtel_sender_id',
      'primary_sms_provider',
      'fallback_sms_provider',
      'support_phone_number',
      'telegram_account'
    ]);

  if (error) {
    console.error('Error fetching payment settings:', error);
    throw error;
  }

  // Start with defaults
  const settings = { ...DEFAULT_PAYMENT_SETTINGS };
  const rawSettings = {};

  // Map array to object for easier lookup
  data?.forEach(item => {
    rawSettings[item.key] = item.value;
  });

  // Helper to get boolean with default
  const getEnabled = (key, defaultVal) => {
    if (rawSettings[key] === undefined) return defaultVal;
    return rawSettings[key] === 'true';
  };

  // Helper to get float with default
  const getMin = (key, defaultVal) => {
    if (rawSettings[key] === undefined) return defaultVal;
    return parseFloat(rawSettings[key]) || defaultVal;
  };

  // Helper to get string with default
  const getString = (key, defaultVal) => {
    return rawSettings[key] || defaultVal;
  };

  // Parse Enabled Status
  const generalKorapayEnabled = getEnabled('payment_method_korapay_enabled', DEFAULT_PAYMENT_SETTINGS.paymentMethodSettings.korapay_enabled);
  settings.paymentMethodSettings = {
    paystack_enabled: getEnabled('payment_method_paystack_enabled', DEFAULT_PAYMENT_SETTINGS.paymentMethodSettings.paystack_enabled),
    manual_enabled: getEnabled('payment_method_manual_enabled', DEFAULT_PAYMENT_SETTINGS.paymentMethodSettings.manual_enabled),
    hubtel_enabled: getEnabled('payment_method_hubtel_enabled', DEFAULT_PAYMENT_SETTINGS.paymentMethodSettings.hubtel_enabled),
    korapay_enabled: generalKorapayEnabled,
    korapay_ghs_enabled: rawSettings['payment_method_korapay_ghs_enabled'] !== undefined
      ? getEnabled('payment_method_korapay_ghs_enabled', false)
      : generalKorapayEnabled,
    korapay_ngn_enabled: rawSettings['payment_method_korapay_ngn_enabled'] !== undefined
      ? getEnabled('payment_method_korapay_ngn_enabled', false)
      : generalKorapayEnabled,
    moolre_enabled: getEnabled('payment_method_moolre_enabled', DEFAULT_PAYMENT_SETTINGS.paymentMethodSettings.moolre_enabled),
    moolre_web_enabled: getEnabled('payment_method_moolre_web_enabled', DEFAULT_PAYMENT_SETTINGS.paymentMethodSettings.moolre_web_enabled),
    expresspay_enabled: getEnabled('payment_method_expresspay_enabled', DEFAULT_PAYMENT_SETTINGS.paymentMethodSettings.expresspay_enabled),
    bachs_enabled: getEnabled('payment_method_bachs_enabled', DEFAULT_PAYMENT_SETTINGS.paymentMethodSettings.bachs_enabled)
  };

  // Parse Payment Methods Order
  let parsedOrder = DEFAULT_PAYMENT_ORDER;
  if (rawSettings['payment_methods_order']) {
    try {
      const parsed = JSON.parse(rawSettings['payment_methods_order']);
      if (Array.isArray(parsed) && parsed.length > 0) {
        const existing = new Set(parsed);
        const missing = DEFAULT_PAYMENT_ORDER.filter(m => !existing.has(m));
        parsedOrder = [...parsed, ...missing];
      }
    } catch {
      parsedOrder = DEFAULT_PAYMENT_ORDER;
    }
  }
  settings.paymentMethodsOrder = prioritizeMoolreWeb(parsedOrder, settings.paymentMethodSettings);

  // Parse Min Deposits
  const generalKorapayMin = getMin('payment_method_korapay_min_deposit', DEFAULT_PAYMENT_SETTINGS.minDepositSettings.korapay_min);
  settings.minDepositSettings = {
    paystack_min: getMin('payment_method_paystack_min_deposit', DEFAULT_PAYMENT_SETTINGS.minDepositSettings.paystack_min),
    manual_min: getMin('payment_method_manual_min_deposit', DEFAULT_PAYMENT_SETTINGS.minDepositSettings.manual_min),
    hubtel_min: getMin('payment_method_hubtel_min_deposit', DEFAULT_PAYMENT_SETTINGS.minDepositSettings.hubtel_min),
    korapay_min: generalKorapayMin,
    korapay_ghs_min: getMin('payment_method_korapay_ghs_min_deposit', generalKorapayMin),
    korapay_ngn_min: getMin('payment_method_korapay_ngn_min_deposit', generalKorapayMin),
    moolre_min: getMin('payment_method_moolre_min_deposit', DEFAULT_PAYMENT_SETTINGS.minDepositSettings.moolre_min),
    moolre_web_min: getMin('payment_method_moolre_web_min_deposit', DEFAULT_PAYMENT_SETTINGS.minDepositSettings.moolre_web_min),
    expresspay_min: getMin('payment_method_expresspay_min_deposit', DEFAULT_PAYMENT_SETTINGS.minDepositSettings.expresspay_min),
    bachs_min: getMin('payment_method_bachs_min_deposit', DEFAULT_PAYMENT_SETTINGS.minDepositSettings.bachs_min)
  };

  // Parse Manual Details
  settings.manualDepositDetails = {
    phone_number: getString('manual_deposit_phone_number', DEFAULT_PAYMENT_SETTINGS.manualDepositDetails.phone_number),
    account_name: getString('manual_deposit_account_name', DEFAULT_PAYMENT_SETTINGS.manualDepositDetails.account_name),
    instructions: getString('manual_deposit_instructions', DEFAULT_PAYMENT_SETTINGS.manualDepositDetails.instructions)
  };

  // Parse WhatsApp
  settings.whatsappNumber = getString('whatsapp_number', DEFAULT_PAYMENT_SETTINGS.whatsappNumber);

  // Parse Support Phone Number
  settings.supportPhoneNumber = getString('support_phone_number', DEFAULT_PAYMENT_SETTINGS.supportPhoneNumber);

  // Parse Telegram Account (preserve empty string so admins can hide the icon)
  settings.telegramAccount = rawSettings['telegram_account'] !== undefined
    ? rawSettings['telegram_account']
    : DEFAULT_PAYMENT_SETTINGS.telegramAccount;

  // Parse CAPTCHA
  settings.requireCaptcha = getEnabled('require_captcha', DEFAULT_PAYMENT_SETTINGS.requireCaptcha);

  // Parse OTP Verification
  settings.requireOtp = getEnabled('require_otp', DEFAULT_PAYMENT_SETTINGS.requireOtp);

  // Parse Phone & SMS Verification Settings
  settings.requirePhoneVerification = getEnabled('require_phone_verification', DEFAULT_PAYMENT_SETTINGS.requirePhoneVerification);
  settings.moolreSenderId = getString('moolre_sender_id', DEFAULT_PAYMENT_SETTINGS.moolreSenderId);
  settings.hubtelSenderId = getString('hubtel_sender_id', 'Boostupgh');
  settings.primarySmsProvider = getString('primary_sms_provider', 'hubtel');
  settings.fallbackSmsProvider = getString('fallback_sms_provider', 'moolre');

  // Determine Deposit Method
  settings.depositMethod = getFirstEnabledPaymentMethod(settings.paymentMethodSettings, parsedOrder);

  try { if (typeof window !== 'undefined') { sessionStorage.setItem('boostup_cached_payment_settings', JSON.stringify(settings)); } } catch {}
  return settings;
};

const getCachedPaymentSettings = () => {
  try {
    if (typeof window !== 'undefined') {
      const cached = sessionStorage.getItem('boostup_cached_payment_settings');
      if (cached) return JSON.parse(cached);
    }
  } catch {}
  return DEFAULT_PAYMENT_SETTINGS;
};

// Prefetch function to populate cache
export const prefetchPaymentSettings = async () => {
  try {
    if (typeof window !== 'undefined' && sessionStorage.getItem('boostup_cached_payment_settings')) return;
    return await defaultQueryClient.prefetchQuery({
      queryKey: PAYMENT_SETTINGS_QUERY_KEY,
      queryFn: fetchPaymentSettingsFn
    });
  } catch (err) {
    console.warn('Error prefetching payment settings:', err);
  }
};

// Singleton Realtime & BroadcastChannel sync for payment settings across all mounted hook consumers
let sharedPaymentChannel = null;
let sharedBroadcastChannel = null;
let paymentChannelSubscribers = 0;

function subscribePaymentSettingsSync(queryClient) {
  paymentChannelSubscribers++;

  if (!sharedPaymentChannel) {
    sharedPaymentChannel = supabase
      .channel('payment-settings-realtime')
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'app_settings'
        },
        () => {
          queryClient.invalidateQueries({ queryKey: PAYMENT_SETTINGS_QUERY_KEY });
        }
      )
      .on(
        'broadcast',
        { event: 'payment_settings_changed' },
        () => {
          queryClient.invalidateQueries({ queryKey: PAYMENT_SETTINGS_QUERY_KEY });
        }
      )
      .subscribe();
  }

  if (!sharedBroadcastChannel) {
    try {
      if (typeof window !== 'undefined' && 'BroadcastChannel' in window) {
        sharedBroadcastChannel = new BroadcastChannel('payment_settings_sync');
        sharedBroadcastChannel.onmessage = () => {
          queryClient.invalidateQueries({ queryKey: PAYMENT_SETTINGS_QUERY_KEY });
        };
      }
    } catch {
      // Ignore BroadcastChannel errors
    }
  }

  return () => {
    paymentChannelSubscribers = Math.max(0, paymentChannelSubscribers - 1);
    if (paymentChannelSubscribers === 0) {
      if (sharedPaymentChannel) {
        supabase.removeChannel(sharedPaymentChannel);
        sharedPaymentChannel = null;
      }
      if (sharedBroadcastChannel) {
        sharedBroadcastChannel.close();
        sharedBroadcastChannel = null;
      }
    }
  };
}

export const usePaymentMethods = () => {
  const queryClient = useQueryClient();

  const { data, isLoading, refetch } = useQuery({
    queryKey: PAYMENT_SETTINGS_QUERY_KEY,
    queryFn: fetchPaymentSettingsFn,
    staleTime: 30 * 60 * 1000, // 30 min cache TTL — Realtime subscription handles live sync from admin changes
    gcTime: 60 * 60 * 1000,
    refetchInterval: false, // Realtime handles live sync
    refetchOnWindowFocus: false,
    placeholderData: getCachedPaymentSettings // Use defaults while loading
  });

  // Real-time synchronization for app_settings changes (singleton across all components)
  useEffect(() => {
    return subscribePaymentSettingsSync(queryClient);
  }, [queryClient]);

  // Load from localStorage or use data default
  const getInitialMethod = () => {
    const saved = typeof window !== 'undefined' ? localStorage.getItem('last_deposit_method') : null;
    return saved || data?.depositMethod || DEFAULT_PAYMENT_SETTINGS.depositMethod;
  };

  // Manage selected deposit method state locally to allow UI switching
  const [internalDepositMethod, setInternalDepositMethod] = useState(getInitialMethod);

  const currentSettings = data?.paymentMethodSettings || DEFAULT_PAYMENT_SETTINGS.paymentMethodSettings;
  const paymentMethodsOrder = useMemo(
    () => prioritizeMoolreWeb(data?.paymentMethodsOrder || DEFAULT_PAYMENT_SETTINGS.paymentMethodsOrder, currentSettings),
    [data?.paymentMethodsOrder, currentSettings]
  );

  // Compute effective deposit method synchronously so that if the current selection
  // is turned off by admins, it immediately resolves to an enabled method (or null)
  const effectiveDepositMethod = useMemo(() => {
    // If internal state is an enabled method, keep using it
    if (internalDepositMethod && isPaymentMethodEnabled(internalDepositMethod, currentSettings)) {
      return internalDepositMethod;
    }
    // Otherwise fallback to first enabled method from settings according to custom order
    return getFirstEnabledPaymentMethod(currentSettings, paymentMethodsOrder);
  }, [internalDepositMethod, currentSettings, paymentMethodsOrder]);

  // Synchronize internal state and localStorage whenever effective method changes
  useEffect(() => {
    if (internalDepositMethod !== effectiveDepositMethod) {
      setInternalDepositMethod(effectiveDepositMethod);
    }
    if (typeof window !== 'undefined') {
      if (effectiveDepositMethod) {
        localStorage.setItem('last_deposit_method', effectiveDepositMethod);
      } else {
        localStorage.removeItem('last_deposit_method');
      }
    }
  }, [effectiveDepositMethod, internalDepositMethod]);

  // Wrapper for setDepositMethod to persist in localStorage
  const setDepositMethod = (method) => {
    if (isPaymentMethodEnabled(method, currentSettings)) {
      setInternalDepositMethod(method);
      if (typeof window !== 'undefined') {
        localStorage.setItem('last_deposit_method', method);
      }
    }
  };

  return {
    depositMethod: effectiveDepositMethod,
    setDepositMethod,
    paymentMethodSettings: currentSettings,
    paymentMethodsOrder,
    minDepositSettings: data?.minDepositSettings || DEFAULT_PAYMENT_SETTINGS.minDepositSettings,
    manualDepositDetails: data?.manualDepositDetails || DEFAULT_PAYMENT_SETTINGS.manualDepositDetails,
    whatsappNumber: data?.whatsappNumber || DEFAULT_PAYMENT_SETTINGS.whatsappNumber,
    supportPhoneNumber: data?.supportPhoneNumber || DEFAULT_PAYMENT_SETTINGS.supportPhoneNumber,
    telegramAccount: data?.telegramAccount ?? DEFAULT_PAYMENT_SETTINGS.telegramAccount,
    requireCaptcha: data?.requireCaptcha ?? DEFAULT_PAYMENT_SETTINGS.requireCaptcha,
    requireOtp: data?.requireOtp ?? DEFAULT_PAYMENT_SETTINGS.requireOtp,
    requirePhoneVerification: data?.requirePhoneVerification ?? DEFAULT_PAYMENT_SETTINGS.requirePhoneVerification,
    moolreSenderId: data?.moolreSenderId || DEFAULT_PAYMENT_SETTINGS.moolreSenderId,
    isLoading,
    refetch: () => {
      queryClient.invalidateQueries({ queryKey: PAYMENT_SETTINGS_QUERY_KEY });
      refetch();
    }
  };
};
