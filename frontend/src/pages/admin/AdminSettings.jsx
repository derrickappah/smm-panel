import React, { memo, useState, useEffect, useCallback, useMemo } from 'react';
import { useQueryClient, useMutation } from '@tanstack/react-query';
import { supabase } from '@/lib/supabase';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Switch } from '@/components/ui/switch';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardDescription, CardHeader, CardTitle, CardFooter } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { Separator } from '@/components/ui/separator';
import { RefreshCw, Save, CreditCard, Banknote, Smartphone, Globe, MessageCircle, ShieldCheck, Send, CheckCircle2, Clock, XCircle, Plus, Key, GripVertical } from 'lucide-react';
import { toast } from 'sonner';
import { logUserActivity } from '@/lib/activityLogger';
import { usePaymentMethods, DEFAULT_PAYMENT_ORDER } from '@/hooks/usePaymentMethods';
import PostOrderVideoConfigCard from '@/components/admin/PostOrderVideoConfigCard';
import { AdminStatusPill } from '@/components/admin/AdminPageShell';
import {
  DndContext,
  closestCenter,
  KeyboardSensor,
  PointerSensor,
  useSensor,
  useSensors,
} from '@dnd-kit/core';
import {
  arrayMove,
  SortableContext,
  sortableKeyboardCoordinates,
  useSortable,
  rectSortingStrategy,
} from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';

const SortablePaymentMethodCard = ({ method, handleTogglePaymentMethod, isTogglePending, handleUpdateMinDeposit }) => {
  const {
    attributes,
    listeners,
    setNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({ id: method.id });

  const style = {
    transform: CSS.Transform.toString(transform),
    transition,
    opacity: isDragging ? 0.6 : 1,
    zIndex: isDragging ? 20 : 1,
  };

  return (
    <div ref={setNodeRef} style={style}>
      <Card className={`group transition-all duration-200 rounded-[22px] border h-full shadow-[0_1px_2px_rgba(15,23,42,0.03)] ${method.enabled ? 'bg-white border-slate-200/80 hover:border-indigo-300/80 hover:shadow-[0_6px_18px_-10px_rgba(79,70,229,0.2)]' : 'border-slate-200/60 bg-[#F4F6FB]/70'} ${isDragging ? 'ring-2 ring-indigo-500/40 shadow-lg cursor-grabbing' : ''}`}>
        <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
          <div className="flex items-center gap-2">
            <button
              type="button"
              {...attributes}
              {...listeners}
              className="cursor-grab active:cursor-grabbing text-slate-400 hover:text-slate-700 p-1 -ml-1 rounded-lg transition-colors touch-none"
              aria-label={`Drag to reorder ${method.name}`}
            >
              <GripVertical className="w-5 h-5" />
            </button>
            <div className={`p-2 rounded-xl ${method.color}`}>
              <method.icon className="w-4 h-4" />
            </div>
          </div>
          <Switch
            checked={method.enabled}
            onCheckedChange={(checked) => handleTogglePaymentMethod(method.id, checked)}
            disabled={isTogglePending}
            aria-label={`Toggle ${method.name}`}
          />
        </CardHeader>
        <CardContent>
          <div className="flex justify-between items-start gap-2 mb-4">
            <div className="min-w-0">
              <CardTitle className="text-base font-semibold tracking-tight text-slate-900">{method.name}</CardTitle>
              <CardDescription className="text-xs text-slate-500 mt-1">
                {method.description}
              </CardDescription>
            </div>
            <AdminStatusPill status={method.enabled ? 'active' : 'disabled'} label={method.enabled ? 'Active' : 'Inactive'} />
          </div>

          <div className="space-y-2 pt-3 border-t border-slate-100">
            <div className="flex items-center justify-between">
              <Label htmlFor={`${method.id}-min`} className="text-xs font-medium text-slate-600">
                Min Deposit (₵)
              </Label>
              <Input
                id={`${method.id}-min`}
                type="number"
                step="0.01"
                min="0.01"
                defaultValue={method.min}
                onBlur={(e) => {
                  const val = parseFloat(e.target.value);
                  if (!isNaN(val) && val > 0 && val !== method.min) {
                    handleUpdateMinDeposit(method.id, val);
                  }
                }}
                className="w-24 h-8 rounded-xl text-right admin-tabular text-sm bg-[#F4F6FB] border-slate-200/80 focus:bg-white"
              />
            </div>
          </div>
        </CardContent>
      </Card>
    </div>
  );
};

const AdminSettings = memo(({ section = 'all' }) => {
  const showPaymentMethods = section === 'all' || section === 'payment-methods';
  const showSiteSettings = section === 'all' || section === 'site-settings';
  const queryClient = useQueryClient();
  const {
    paymentMethodSettings: remotePaymentSettings,
    minDepositSettings: remoteMinDepositSettings,
    manualDepositDetails: remoteManualDepositDetails,
    whatsappNumber: remoteWhatsappNumber,
    supportPhoneNumber: remoteSupportPhoneNumber,
    telegramAccount: remoteTelegramAccount,
    requireCaptcha: remoteRequireCaptcha,
    requireOtp: remoteRequireOtp,
    requirePhoneVerification: remoteRequirePhoneVerification,
    moolreSenderId: remoteMoolreSenderId,
    paymentMethodsOrder: remotePaymentOrder,
    isLoading,
    refetch
  } = usePaymentMethods();

  const [paymentMethodSettings, setPaymentMethodSettings] = useState(remotePaymentSettings);
  const [minDepositSettings, setMinDepositSettings] = useState(remoteMinDepositSettings);
  const [manualDepositDetails, setManualDepositDetails] = useState(remoteManualDepositDetails);
  const [whatsappNumber, setWhatsappNumber] = useState(remoteWhatsappNumber);
  const [supportPhoneNumber, setSupportPhoneNumber] = useState(remoteSupportPhoneNumber);
  const [telegramAccount, setTelegramAccount] = useState(remoteTelegramAccount || '');
  const [requireCaptcha, setRequireCaptcha] = useState(remoteRequireCaptcha);
  const [requireOtp, setRequireOtp] = useState(remoteRequireOtp);
  const [requirePhoneVerification, setRequirePhoneVerification] = useState(remoteRequirePhoneVerification);
  const [moolreVasKey, setMoolreVasKey] = useState('');
  const [moolreSenderId, setMoolreSenderId] = useState(remoteMoolreSenderId || 'Boostupgh');
  const [paymentMethodsOrder, setPaymentMethodsOrder] = useState(remotePaymentOrder || DEFAULT_PAYMENT_ORDER);

  // DnD sensors for payment method cards reordering
  const paymentOrderSensors = useSensors(
    useSensor(PointerSensor, {
      activationConstraint: {
        distance: 8,
      },
    }),
    useSensor(KeyboardSensor, {
      coordinateGetter: sortableKeyboardCoordinates,
    })
  );

  // Hubtel & Provider Routing State
  const [hubtelClientId, setHubtelClientId] = useState('');
  const [hubtelClientSecret, setHubtelClientSecret] = useState('');
  const [hubtelSenderId, setHubtelSenderId] = useState('Boostupgh');
  const [primarySmsProvider, setPrimarySmsProvider] = useState('hubtel');
  const [fallbackSmsProvider, setFallbackSmsProvider] = useState('moolre');
  const [testingHubtelSms, setTestingHubtelSms] = useState(false);
  const [testPhoneRecipient, setTestPhoneRecipient] = useState('');

  const [smsBalance, setSmsBalance] = useState(null);
  const [loadingSmsBalance, setLoadingSmsBalance] = useState(false);
  const [senderIdsList, setSenderIdsList] = useState([]);
  const [loadingSenderIds, setLoadingSenderIds] = useState(false);
  const [newSenderIdInput, setNewSenderIdInput] = useState('');
  const [creatingSenderId, setCreatingSenderId] = useState(false);
  const [savingMoolreConfig, setSavingMoolreConfig] = useState(false);

  // expressPay Ghana State
  const [expresspayMerchantId, setExpresspayMerchantId] = useState('');
  const [expresspayApiKey, setExpresspayApiKey] = useState('');
  const [expresspayMode, setExpresspayMode] = useState('live');
  const [savingExpresspayConfig, setSavingExpresspayConfig] = useState(false);

  // Bachs Gateway State
  const [bachsSecretKey, setBachsSecretKey] = useState('');
  const [bachsWebhookSecret, setBachsWebhookSecret] = useState('');
  const [bachsMode, setBachsMode] = useState('live');
  const [savingBachsConfig, setSavingBachsConfig] = useState(false);

  // Global Post-Order Mandatory Video State
  const [globalPostOrderVideo, setGlobalPostOrderVideo] = useState({
    post_order_video_enabled: false,
    post_order_video_url: '',
    post_order_video_title: 'Important Order Instructions',
  });
  const [savingGlobalVideo, setSavingGlobalVideo] = useState(false);

  // Floating Support Icon Click Stats State
  const [iconClickStats, setIconClickStats] = useState({
    total: 0,
    whatsappTotal: 0,
    whatsappToday: 0,
    whatsapp7d: 0,
    telegramTotal: 0,
    telegramToday: 0,
    telegram7d: 0,
    giftTotal: 0,
    giftToday: 0,
    gift7d: 0,
  });
  const [loadingIconClickStats, setLoadingIconClickStats] = useState(false);

  const fetchIconClickStats = useCallback(async () => {
    setLoadingIconClickStats(true);
    try {
      const { data, error } = await supabase
        .from('activity_logs')
        .select('action_type, metadata, created_at')
        .in('action_type', ['support_icon_click', 'lifetime_reward_icon_click'])
        .order('created_at', { ascending: false })
        .limit(5000);

      if (error) throw error;

      const now = new Date();
      const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
      const sevenDaysAgo = now.getTime() - 7 * 24 * 60 * 60 * 1000;

      let whatsappTotal = 0;
      let whatsappToday = 0;
      let whatsapp7d = 0;
      let telegramTotal = 0;
      let telegramToday = 0;
      let telegram7d = 0;
      let giftTotal = 0;
      let giftToday = 0;
      let gift7d = 0;

      (data || []).forEach((row) => {
        const icon = (row.entity_id || row.metadata?.icon || '').toLowerCase();
        const ts = row.created_at ? new Date(row.created_at).getTime() : 0;

        if (row.action_type === 'lifetime_reward_icon_click' || icon === 'lifetime_reward_gift') {
          giftTotal += 1;
          if (ts >= startOfToday) giftToday += 1;
          if (ts >= sevenDaysAgo) gift7d += 1;
        } else if (icon === 'whatsapp') {
          whatsappTotal += 1;
          if (ts >= startOfToday) whatsappToday += 1;
          if (ts >= sevenDaysAgo) whatsapp7d += 1;
        } else if (icon === 'telegram') {
          telegramTotal += 1;
          if (ts >= startOfToday) telegramToday += 1;
          if (ts >= sevenDaysAgo) telegram7d += 1;
        }
      });

      setIconClickStats({
        total: whatsappTotal + telegramTotal + giftTotal,
        whatsappTotal,
        whatsappToday,
        whatsapp7d,
        telegramTotal,
        telegramToday,
        telegram7d,
        giftTotal,
        giftToday,
        gift7d,
      });
    } catch (err) {
      console.warn('Failed to load floating icon click stats:', err);
    } finally {
      setLoadingIconClickStats(false);
    }
  }, []);

  const invalidateBackendConfigCache = useCallback(async () => {
    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session?.access_token) return;
      await fetch('/api/admin/env-settings', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${session.access_token}`
        },
        body: JSON.stringify({ action: 'invalidate_cache' })
      });
    } catch {
      // Best-effort cache invalidation
    }
  }, []);

  const fetchGlobalPostOrderVideoSettings = useCallback(async () => {
    try {
      const { data, error } = await supabase
        .from('app_settings')
        .select('key, value')
        .in('key', [
          'post_order_global_video_enabled',
          'post_order_global_video_url',
          'post_order_global_video_title',
        ]);

      if (!error && data) {
        const next = {
          post_order_video_enabled: false,
          post_order_video_url: '',
          post_order_video_title: 'Important Order Instructions',
        };
        data.forEach((item) => {
          if (item.key === 'post_order_global_video_enabled') {
            next.post_order_video_enabled = item.value === 'true';
          } else if (item.key === 'post_order_global_video_url') {
            next.post_order_video_url = item.value || '';
          } else if (item.key === 'post_order_global_video_title' && item.value) {
            next.post_order_video_title = item.value;
          }
        });
        setGlobalPostOrderVideo(next);
      }
    } catch (err) {
      console.warn('Failed to load global post-order video settings:', err);
    }
  }, []);

  const handleSaveGlobalPostOrderVideo = async () => {
    if (globalPostOrderVideo.post_order_video_enabled && !globalPostOrderVideo.post_order_video_url?.trim()) {
      toast.error('Please upload a video file or enter a direct video URL before saving.');
      return;
    }

    setSavingGlobalVideo(true);
    try {
      const updates = [
        {
          key: 'post_order_global_video_enabled',
          value: String(Boolean(globalPostOrderVideo.post_order_video_enabled)),
          description: 'Enable global mandatory post-order video fallback',
        },
        {
          key: 'post_order_global_video_url',
          value: (globalPostOrderVideo.post_order_video_url || '').trim(),
          description: 'Direct video URL for global mandatory post-order video',
        },
        {
          key: 'post_order_global_video_title',
          value: (globalPostOrderVideo.post_order_video_title || '').trim() || 'Important Order Instructions',
          description: 'Title shown on global mandatory post-order video modal',
        },
      ];

      for (const item of updates) {
        const { error } = await supabase
          .from('app_settings')
          .upsert(item, { onConflict: 'key' });
        if (error) throw error;
      }

      toast.success('Global post-order video settings saved!');
    } catch (err) {
      console.error('Failed to save global post-order video settings:', err);
      toast.error(err.message || 'Failed to save global post-order video settings');
    } finally {
      setSavingGlobalVideo(false);
    }
  };

  const fetchBachsSettings = useCallback(async () => {
    try {
      const { data, error } = await supabase
        .from('app_settings')
        .select('key, value')
        .in('key', ['bachs_secret_key', 'bachs_webhook_secret', 'bachs_mode']);

      if (!error && data) {
        data.forEach(item => {
          if (item.key === 'bachs_secret_key' && item.value) setBachsSecretKey(item.value);
          if (item.key === 'bachs_webhook_secret' && item.value) setBachsWebhookSecret(item.value);
          if (item.key === 'bachs_mode' && item.value) setBachsMode(item.value);
        });
      }
    } catch (err) {
      console.warn('Failed to load Bachs settings:', err);
    }
  }, []);

  const handleSaveBachsSettings = async () => {
    setSavingBachsConfig(true);
    try {
      const updates = [
        { key: 'bachs_secret_key', value: bachsSecretKey.trim(), description: 'Bachs API Secret Key (sk_live_... or sk_sandbox_...)' },
        { key: 'bachs_webhook_secret', value: bachsWebhookSecret.trim(), description: 'Bachs Webhook Endpoint Signing Secret (whsec_...)' },
        { key: 'bachs_mode', value: bachsMode.trim(), description: 'Bachs environment mode (sandbox or live)' }
      ];

      for (const item of updates) {
        const { error } = await supabase
          .from('app_settings')
          .upsert(item, { onConflict: 'key' });
        if (error) throw error;
      }

      await invalidateBackendConfigCache();
      toast.success('Bachs configuration saved successfully!');
    } catch (err) {
      console.error('Failed to save Bachs settings:', err);
      toast.error(err.message || 'Failed to save Bachs settings');
    } finally {
      setSavingBachsConfig(false);
    }
  };

  const fetchExpressPaySettings = useCallback(async () => {
    try {
      const { data, error } = await supabase
        .from('app_settings')
        .select('key, value')
        .in('key', ['expresspay_merchant_id', 'expresspay_api_key', 'expresspay_mode']);

      if (!error && data) {
        data.forEach(item => {
          if (item.key === 'expresspay_merchant_id' && item.value) setExpresspayMerchantId(item.value);
          if (item.key === 'expresspay_api_key' && item.value) setExpresspayApiKey(item.value);
          if (item.key === 'expresspay_mode' && item.value) setExpresspayMode(item.value);
        });
      }
    } catch (err) {
      console.warn('Failed to load expressPay settings:', err);
    }
  }, []);

  const handleSaveExpressPaySettings = async () => {
    setSavingExpresspayConfig(true);
    try {
      const updates = [
        { key: 'expresspay_merchant_id', value: expresspayMerchantId.trim(), description: 'expressPay Ghana Merchant ID' },
        { key: 'expresspay_api_key', value: expresspayApiKey.trim(), description: 'expressPay Ghana Security API Key' },
        { key: 'expresspay_mode', value: expresspayMode.trim(), description: 'expressPay Ghana environment mode (sandbox or live)' }
      ];

      for (const item of updates) {
        const { error } = await supabase
          .from('app_settings')
          .upsert(item, { onConflict: 'key' });
        if (error) throw error;
      }

      await invalidateBackendConfigCache();
      toast.success('expressPay configuration saved successfully!');
    } catch (err) {
      console.error('Failed to save expressPay settings:', err);
      toast.error(err.message || 'Failed to save expressPay settings');
    } finally {
      setSavingExpresspayConfig(false);
    }
  };

  const fetchMoolreSettingsAndData = useCallback(async () => {
    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session?.access_token) return;
      const token = session.access_token;

      const res = await fetch('/api/admin/moolre-sms?action=get_settings', {
        headers: { 'Authorization': `Bearer ${token}` }
      });
      const data = await res.json();
      if (data.success && data.settings) {
        setRequirePhoneVerification(data.settings.require_phone_verification);
        setMoolreSenderId(data.settings.moolre_sender_id || 'Boostupgh');
        setMoolreVasKey(data.settings.moolre_vaskey || '');
      }

      // Fetch Hubtel settings
      const hubtelRes = await fetch('/api/admin/hubtel-sms?action=get_settings', {
        headers: { 'Authorization': `Bearer ${token}` }
      });
      const hubtelData = await hubtelRes.json();
      if (hubtelData.success && hubtelData.settings) {
        setHubtelClientId(hubtelData.settings.hubtel_client_id || '');
        setHubtelClientSecret(hubtelData.settings.hubtel_client_secret || '');
        setHubtelSenderId(hubtelData.settings.hubtel_sender_id || 'Boostupgh');
        setPrimarySmsProvider(hubtelData.settings.primary_sms_provider || 'moolre');
        setFallbackSmsProvider(hubtelData.settings.fallback_sms_provider || 'hubtel');
      }
    } catch (err) {
      console.warn('Failed to load SMS settings:', err);
    }
  }, []);

  useEffect(() => {
    if (!isLoading) {
      setPaymentMethodSettings(remotePaymentSettings);
      setMinDepositSettings(remoteMinDepositSettings);
      setManualDepositDetails(remoteManualDepositDetails);
      setWhatsappNumber(remoteWhatsappNumber);
      setSupportPhoneNumber(remoteSupportPhoneNumber);
      setTelegramAccount(remoteTelegramAccount || '');
      setRequireCaptcha(remoteRequireCaptcha);
      setRequireOtp(remoteRequireOtp);
      setRequirePhoneVerification(remoteRequirePhoneVerification);
      setMoolreSenderId(remoteMoolreSenderId || 'Boostupgh');
      if (remotePaymentOrder && remotePaymentOrder.length > 0) {
        setPaymentMethodsOrder(remotePaymentOrder);
      }
    }
    fetchMoolreSettingsAndData();
    fetchExpressPaySettings();
    fetchBachsSettings();
    fetchGlobalPostOrderVideoSettings();
    if (showSiteSettings) {
      fetchIconClickStats();
    }
  }, [remotePaymentSettings, remoteMinDepositSettings, remoteManualDepositDetails, remoteWhatsappNumber, remoteSupportPhoneNumber, remoteTelegramAccount, remoteRequireCaptcha, remoteRequireOtp, remoteRequirePhoneVerification, remoteMoolreSenderId, remotePaymentOrder, isLoading, fetchMoolreSettingsAndData, fetchExpressPaySettings, fetchBachsSettings, fetchGlobalPostOrderVideoSettings, showSiteSettings, fetchIconClickStats]);

  const handleSaveMoolreSettings = async () => {
    setSavingMoolreConfig(true);
    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session?.access_token) throw new Error('Not authenticated');
      const token = session.access_token;

      const moolreRes = await fetch('/api/admin/moolre-sms', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${token}`
        },
        body: JSON.stringify({
          action: 'save_settings',
          require_phone_verification: requirePhoneVerification,
          moolre_sender_id: moolreSenderId,
          moolre_vaskey: moolreVasKey
        })
      });

      const hubtelRes = await fetch('/api/admin/hubtel-sms', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${token}`
        },
        body: JSON.stringify({
          action: 'save_settings',
          hubtel_client_id: hubtelClientId,
          hubtel_client_secret: hubtelClientSecret,
          hubtel_sender_id: hubtelSenderId,
          primary_sms_provider: primarySmsProvider,
          fallback_sms_provider: fallbackSmsProvider,
          require_phone_verification: requirePhoneVerification
        })
      });

      const mData = await moolreRes.json();
      const hData = await hubtelRes.json();

      if (mData.success && hData.success) {
        toast.success('SMS Gateways & Failover Routing settings saved successfully!');
        broadcastPaymentSettingsChanged();
        queryClient.invalidateQueries({ queryKey: ['admin', 'payment-settings'] });
        queryClient.invalidateQueries({ queryKey: ['payment-settings'] });
        await invalidateBackendConfigCache();
      } else {
        toast.error('Failed to save some SMS settings.');
      }
    } catch (err) {
      toast.error(err.message || 'Error saving SMS configuration');
    } finally {
      setSavingMoolreConfig(false);
    }
  };

  const handleSendTestSmsHubtel = async () => {
    if (!testPhoneRecipient.trim()) {
      toast.error('Please enter a test recipient phone number');
      return;
    }
    setTestingHubtelSms(true);
    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session?.access_token) throw new Error('Not authenticated');

      const res = await fetch('/api/admin/hubtel-sms', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${session.access_token}`
        },
        body: JSON.stringify({
          action: 'send_test_sms',
          recipient: testPhoneRecipient,
          message: 'BoostUp GH Hubtel Test SMS Verification Code: 123456'
        })
      });
      const data = await res.json();
      if (res.ok && data.success) {
        toast.success(`Hubtel Test SMS sent to ${testPhoneRecipient}!`);
      } else {
        toast.error(data.error || 'Hubtel Test SMS failed.');
      }
    } catch (err) {
      toast.error(err.message || 'Error sending Hubtel test SMS');
    } finally {
      setTestingHubtelSms(false);
    }
  };

  const handleFetchSmsBalance = async () => {
    setLoadingSmsBalance(true);
    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session?.access_token) throw new Error('Not authenticated');

      const res = await fetch('/api/admin/moolre-sms', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${session.access_token}`
        },
        body: JSON.stringify({
          action: 'get_balance',
          vaskey: moolreVasKey
        })
      });

      const data = await res.json();
      if (data.status === 1 && data.data?.balance !== undefined) {
        setSmsBalance(data.data.balance);
        toast.success(`SMS Balance: ${data.data.balance} credits`);
      } else {
        toast.error(data.message || data.error || 'Failed to fetch SMS balance');
      }
    } catch (err) {
      toast.error(err.message || 'Failed to check SMS balance');
    } finally {
      setLoadingSmsBalance(false);
    }
  };

  const handleFetchSenderIds = async () => {
    setLoadingSenderIds(true);
    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session?.access_token) throw new Error('Not authenticated');

      const res = await fetch('/api/admin/moolre-sms', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${session.access_token}`
        },
        body: JSON.stringify({
          action: 'list_sender_ids',
          vaskey: moolreVasKey
        })
      });

      const data = await res.json();
      if (data.status === 1 && Array.isArray(data.data)) {
        setSenderIdsList(data.data);
        toast.success(`Loaded ${data.data.length} Sender IDs`);
      } else {
        toast.error(data.message || data.error || 'Failed to list Sender IDs');
      }
    } catch (err) {
      toast.error(err.message || 'Failed to list Sender IDs');
    } finally {
      setLoadingSenderIds(false);
    }
  };

  const handleCreateSenderId = async () => {
    if (!newSenderIdInput.trim() || newSenderIdInput.trim().length > 11) {
      toast.error('Sender ID is required and must be max 11 characters');
      return;
    }
    setCreatingSenderId(true);
    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session?.access_token) throw new Error('Not authenticated');

      const res = await fetch('/api/admin/moolre-sms', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${session.access_token}`
        },
        body: JSON.stringify({
          action: 'create_sender_id',
          senderid: newSenderIdInput.trim(),
          vaskey: moolreVasKey
        })
      });

      const data = await res.json();
      if (data.status === 1) {
        toast.success(data.message || 'Sender ID request submitted successfully!');
        setNewSenderIdInput('');
        handleFetchSenderIds();
      } else {
        toast.error(data.message || data.error || 'Failed to create Sender ID');
      }
    } catch (err) {
      toast.error(err.message || 'Failed to create Sender ID');
    } finally {
      setCreatingSenderId(false);
    }
  };

  const togglePaymentMethod = useMutation({
    mutationFn: async ({ method, enabled }) => {
      let settingKey, description, stateKey, displayName;

      if (method === 'paystack') {
        settingKey = 'payment_method_paystack_enabled';
        description = 'Enable/disable Paystack payment method';
        stateKey = 'paystack_enabled';
        displayName = 'Paystack';
      } else if (method === 'manual') {
        settingKey = 'payment_method_manual_enabled';
        description = 'Enable/disable Nigerian Payment method';
        stateKey = 'manual_enabled';
        displayName = 'Nigerian Payment';
      } else if (method === 'hubtel') {
        settingKey = 'payment_method_hubtel_enabled';
        description = 'Enable/disable Hubtel payment method';
        stateKey = 'hubtel_enabled';
        displayName = 'Hubtel';
      } else if (method === 'korapay') {
        settingKey = 'payment_method_korapay_enabled';
        description = 'Enable/disable Korapay payment method';
        stateKey = 'korapay_enabled';
        displayName = 'Korapay';
      } else if (method === 'korapay_ghs') {
        settingKey = 'payment_method_korapay_ghs_enabled';
        description = 'Enable/disable Korapay Ghana (GHS) payment method';
        stateKey = 'korapay_ghs_enabled';
        displayName = 'Korapay Ghana (GHS)';
      } else if (method === 'korapay_ngn') {
        settingKey = 'payment_method_korapay_ngn_enabled';
        description = 'Enable/disable Korapay Nigeria (NGN) payment method';
        stateKey = 'korapay_ngn_enabled';
        displayName = 'Korapay Nigeria (NGN)';
      } else if (method === 'moolre') {
        settingKey = 'payment_method_moolre_enabled';
        description = 'Enable/disable Moolre payment method';
        stateKey = 'moolre_enabled';
        displayName = 'Moolre';
      } else if (method === 'moolre_web') {
        settingKey = 'payment_method_moolre_web_enabled';
        description = 'Enable/disable Moolre Web payment method';
        stateKey = 'moolre_web_enabled';
        displayName = 'Moolre Web';
      } else if (method === 'expresspay') {
        settingKey = 'payment_method_expresspay_enabled';
        description = 'Enable/disable expressPay Ghana payment method';
        stateKey = 'expresspay_enabled';
        displayName = 'expressPay Ghana';
      } else if (method === 'bachs') {
        settingKey = 'payment_method_bachs_enabled';
        description = 'Enable/disable Bachs payment method';
        stateKey = 'bachs_enabled';
        displayName = 'Bachs';
      } else {
        throw new Error('Unknown payment method');
      }

      const { error } = await supabase
        .from('app_settings')
        .upsert({
          key: settingKey,
          value: enabled ? 'true' : 'false',
          description: description
        }, {
          onConflict: 'key'
        });

      if (error) throw error;
      return { stateKey, enabled, displayName };
    },
    onSuccess: async ({ stateKey, enabled, displayName }) => {
      setPaymentMethodSettings(prev => ({
        ...prev,
        [stateKey]: enabled
      }));
      queryClient.invalidateQueries({ queryKey: ['admin', 'payment-settings'] });
      queryClient.invalidateQueries({ queryKey: ['payment-settings'] });
      queryClient.invalidateQueries({ queryKey: ['admin', 'stats'] });

      await invalidateBackendConfigCache();

      // Broadcast update across tabs and realtime clients
      try {
        if (typeof window !== 'undefined' && 'BroadcastChannel' in window) {
          const bc = new BroadcastChannel('payment_settings_sync');
          bc.postMessage({ type: 'payment_settings_changed', timestamp: Date.now() });
          bc.close();
        }
        supabase.channel('payment-settings-realtime').send({
          type: 'broadcast',
          event: 'payment_settings_changed',
          payload: { timestamp: Date.now() }
        });
      } catch (e) {
        // Broadcast best effort
      }

      // Log settings change
      try {
        await logUserActivity({
          action_type: 'settings_changed',
          entity_type: 'settings',
          description: `${displayName} payment method ${enabled ? 'enabled' : 'disabled'}`,
          metadata: {
            setting_key: `payment_method_${displayName.toLowerCase().replace(' ', '_')}_enabled`,
            old_value: !enabled,
            new_value: enabled
          },
          severity: 'security'
        });
      } catch (error) {
        console.warn('Failed to log settings change:', error);
      }

      toast.success(`${displayName} payment method ${enabled ? 'enabled' : 'disabled'}`);
    },
    onError: (error) => {
      toast.error(error.message || 'Failed to update payment method setting');
    },
  });

  const updateMinDeposit = useMutation({
    mutationFn: async ({ method, minAmount }) => {
      const amount = parseFloat(minAmount);
      if (isNaN(amount) || amount <= 0) {
        throw new Error('Minimum deposit must be a positive number');
      }

      let settingKey, description, stateKey, displayName;

      if (method === 'paystack') {
        settingKey = 'payment_method_paystack_min_deposit';
        description = 'Minimum deposit amount for Paystack payment method';
        stateKey = 'paystack_min';
        displayName = 'Paystack';
      } else if (method === 'manual') {
        settingKey = 'payment_method_manual_min_deposit';
        description = 'Minimum deposit amount for Nigerian Payment method';
        stateKey = 'manual_min';
        displayName = 'Nigerian Payment';
      } else if (method === 'hubtel') {
        settingKey = 'payment_method_hubtel_min_deposit';
        description = 'Minimum deposit amount for Hubtel payment method';
        stateKey = 'hubtel_min';
        displayName = 'Hubtel';
      } else if (method === 'korapay') {
        settingKey = 'payment_method_korapay_min_deposit';
        description = 'Minimum deposit amount for Korapay payment method';
        stateKey = 'korapay_min';
        displayName = 'Korapay';
      } else if (method === 'korapay_ghs') {
        settingKey = 'payment_method_korapay_ghs_min_deposit';
        description = 'Minimum deposit amount for Korapay Ghana payment method';
        stateKey = 'korapay_ghs_min';
        displayName = 'Korapay Ghana (GHS)';
      } else if (method === 'korapay_ngn') {
        settingKey = 'payment_method_korapay_ngn_min_deposit';
        description = 'Minimum deposit amount for Korapay Nigeria payment method';
        stateKey = 'korapay_ngn_min';
        displayName = 'Korapay Nigeria (NGN)';
      } else if (method === 'moolre') {
        settingKey = 'payment_method_moolre_min_deposit';
        description = 'Minimum deposit amount for Moolre payment method';
        stateKey = 'moolre_min';
        displayName = 'Moolre';
      } else if (method === 'moolre_web') {
        settingKey = 'payment_method_moolre_web_min_deposit';
        description = 'Minimum deposit amount for Moolre Web payment method';
        stateKey = 'moolre_web_min';
        displayName = 'Moolre Web';
      } else if (method === 'expresspay') {
        settingKey = 'payment_method_expresspay_min_deposit';
        description = 'Minimum deposit amount for expressPay Ghana payment method';
        stateKey = 'expresspay_min';
        displayName = 'expressPay Ghana';
      } else if (method === 'bachs') {
        settingKey = 'payment_method_bachs_min_deposit';
        description = 'Minimum deposit amount for Bachs payment method';
        stateKey = 'bachs_min';
        displayName = 'Bachs';
      } else {
        throw new Error('Unknown payment method');
      }

      const { error } = await supabase
        .from('app_settings')
        .upsert({
          key: settingKey,
          value: amount.toString(),
          description: description
        }, {
          onConflict: 'key'
        });

      if (error) throw error;
      return { stateKey, amount, displayName };
    },
    onSuccess: async ({ stateKey, amount, displayName }) => {
      setMinDepositSettings(prev => ({
        ...prev,
        [stateKey]: amount
      }));
      queryClient.invalidateQueries({ queryKey: ['admin', 'payment-settings'] });
      queryClient.invalidateQueries({ queryKey: ['payment-settings'] });

      await invalidateBackendConfigCache();

      // Log settings change
      try {
        await logUserActivity({
          action_type: 'settings_changed',
          entity_type: 'settings',
          description: `${displayName} minimum deposit updated to ₵${amount}`,
          metadata: {
            setting_key: `payment_method_${displayName.toLowerCase().replace(' ', '_')}_min_deposit`,
            new_value: amount
          },
          severity: 'info'
        });
      } catch (error) {
        console.warn('Failed to log settings change:', error);
      }

      toast.success(`${displayName} minimum deposit updated to ₵${amount}`);
    },
    onError: (error) => {
      toast.error(error.message || 'Failed to update minimum deposit setting');
    },
  });

  const handleTogglePaymentMethod = useCallback((method, enabled) => {
    togglePaymentMethod.mutate({ method, enabled });
  }, [togglePaymentMethod]);

  const handleUpdateMinDeposit = useCallback((method, value) => {
    updateMinDeposit.mutate({ method, minAmount: value });
  }, [updateMinDeposit]);

  const updatePaymentOrderMutation = useMutation({
    mutationFn: async (newOrder) => {
      const { error } = await supabase
        .from('app_settings')
        .upsert({
          key: 'payment_methods_order',
          value: JSON.stringify(newOrder),
          description: 'Display order of payment methods on user dashboard'
        }, {
          onConflict: 'key'
        });

      if (error) throw error;
      return newOrder;
    },
    onSuccess: async (newOrder) => {
      queryClient.invalidateQueries({ queryKey: ['admin', 'payment-settings'] });
      queryClient.invalidateQueries({ queryKey: ['payment-settings'] });

      // Broadcast update across tabs and realtime clients
      try {
        if (typeof window !== 'undefined' && 'BroadcastChannel' in window) {
          const bc = new BroadcastChannel('payment_settings_sync');
          bc.postMessage({ type: 'payment_settings_changed', timestamp: Date.now() });
          bc.close();
        }
        supabase.channel('payment-settings-realtime').send({
          type: 'broadcast',
          event: 'payment_settings_changed',
          payload: { timestamp: Date.now() }
        });
      } catch (e) {
        // Broadcast best effort
      }

      // Log settings change
      try {
        await logUserActivity({
          action_type: 'settings_changed',
          entity_type: 'settings',
          description: 'Payment methods display order updated',
          metadata: {
            new_order: newOrder
          },
          severity: 'info'
        });
      } catch (error) {
        console.warn('Failed to log settings change:', error);
      }

      toast.success('Payment methods display order updated');
    },
    onError: (error) => {
      toast.error(error.message || 'Failed to update payment methods order');
    }
  });

  const handlePaymentOrderDragEnd = useCallback((event) => {
    const { active, over } = event;
    if (over && active.id !== over.id) {
      setPaymentMethodsOrder((prevOrder) => {
        const currentOrder = prevOrder && prevOrder.length > 0 ? prevOrder : DEFAULT_PAYMENT_ORDER;
        const oldIndex = currentOrder.indexOf(active.id);
        const newIndex = currentOrder.indexOf(over.id);
        if (oldIndex === -1 || newIndex === -1) return prevOrder;
        const newOrder = arrayMove(currentOrder, oldIndex, newIndex);
        updatePaymentOrderMutation.mutate(newOrder);
        return newOrder;
      });
    }
  }, [updatePaymentOrderMutation]);

  const updateManualDepositDetails = useMutation({
    mutationFn: async ({ phoneNumber, accountName, instructions }) => {
      if (!phoneNumber || !phoneNumber.trim()) {
        throw new Error('Phone number is required');
      }
      if (!accountName || !accountName.trim()) {
        throw new Error('Account name is required');
      }
      if (!instructions || !instructions.trim()) {
        throw new Error('Instructions are required');
      }

      const updates = [
        {
          key: 'manual_deposit_phone_number',
          value: phoneNumber.trim(),
          description: 'Phone number for manual deposit payments'
        },
        {
          key: 'manual_deposit_account_name',
          value: accountName.trim(),
          description: 'Account holder name for manual deposits'
        },
        {
          key: 'manual_deposit_instructions',
          value: instructions.trim(),
          description: 'Instructions text for manual deposit process'
        }
      ];

      const { error } = await supabase
        .from('app_settings')
        .upsert(updates, {
          onConflict: 'key'
        });

      if (error) throw error;
      return { phoneNumber: phoneNumber.trim(), accountName: accountName.trim(), instructions: instructions.trim() };
    },
    onSuccess: ({ phoneNumber, accountName, instructions }) => {
      setManualDepositDetails({
        phone_number: phoneNumber,
        account_name: accountName,
        instructions: instructions
      });
      queryClient.invalidateQueries({ queryKey: ['admin', 'payment-settings'] });
      queryClient.invalidateQueries({ queryKey: ['admin', 'manual-deposit-details'] });
      queryClient.invalidateQueries({ queryKey: ['payment-methods'] });
      queryClient.invalidateQueries({ queryKey: ['payment-settings'] });
      toast.success('Manual deposit details updated successfully');
    },
    onError: (error) => {
      toast.error(error.message || 'Failed to update manual deposit details');
    },
  });

  const handleSaveManualDepositDetails = useCallback(() => {
    updateManualDepositDetails.mutate({
      phoneNumber: manualDepositDetails.phone_number,
      accountName: manualDepositDetails.account_name,
      instructions: manualDepositDetails.instructions
    });
  }, [updateManualDepositDetails, manualDepositDetails]);

  const updateWhatsappNumber = useMutation({
    mutationFn: async (number) => {
      if (!number || !number.trim()) {
        throw new Error('WhatsApp number is required');
      }

      const { error } = await supabase
        .from('app_settings')
        .upsert({
          key: 'whatsapp_number',
          value: number.trim(),
          description: 'WhatsApp number for support and deposits'
        }, {
          onConflict: 'key'
        });

      if (error) throw error;
      return number.trim();
    },
    onSuccess: (number) => {
      setWhatsappNumber(number);
      queryClient.invalidateQueries({ queryKey: ['admin', 'payment-settings'] });
      queryClient.invalidateQueries({ queryKey: ['payment-methods'] });
      queryClient.invalidateQueries({ queryKey: ['payment-settings'] });
      toast.success('WhatsApp number updated successfully');
    },
    onError: (error) => {
      toast.error(error.message || 'Failed to update WhatsApp number');
    },
  });

  const handleSaveWhatsappNumber = useCallback(() => {
    updateWhatsappNumber.mutate(whatsappNumber);
  }, [updateWhatsappNumber, whatsappNumber]);

  const updateSupportPhoneNumber = useMutation({
    mutationFn: async (number) => {
      if (!number || !number.trim()) {
        throw new Error('Support phone number is required');
      }

      const { error } = await supabase
        .from('app_settings')
        .upsert({
          key: 'support_phone_number',
          value: number.trim(),
          description: 'Phone number for support voice calls'
        }, {
          onConflict: 'key'
        });

      if (error) throw error;
      return number.trim();
    },
    onSuccess: (number) => {
      setSupportPhoneNumber(number);
      queryClient.invalidateQueries({ queryKey: ['admin', 'payment-settings'] });
      queryClient.invalidateQueries({ queryKey: ['payment-methods'] });
      queryClient.invalidateQueries({ queryKey: ['payment-settings'] });
      toast.success('Support phone number updated successfully');
    },
    onError: (error) => {
      toast.error(error.message || 'Failed to update support phone number');
    },
  });

  const handleSaveSupportPhoneNumber = useCallback(() => {
    updateSupportPhoneNumber.mutate(supportPhoneNumber);
  }, [updateSupportPhoneNumber, supportPhoneNumber]);

  const updateTelegramAccount = useMutation({
    mutationFn: async (account) => {
      const trimmed = (account || '').trim();

      const { error } = await supabase
        .from('app_settings')
        .upsert({
          key: 'telegram_account',
          value: trimmed,
          description: 'Telegram username or link for floating support icon'
        }, {
          onConflict: 'key'
        });

      if (error) throw error;
      return trimmed;
    },
    onSuccess: (account) => {
      setTelegramAccount(account);
      try {
        if (typeof window !== 'undefined') {
          sessionStorage.removeItem('boostup_cached_payment_settings');
        }
      } catch {}
      queryClient.invalidateQueries({ queryKey: ['admin', 'payment-settings'] });
      queryClient.invalidateQueries({ queryKey: ['payment-methods'] });
      queryClient.invalidateQueries({ queryKey: ['payment-settings'] });
      toast.success(account ? 'Telegram account updated successfully' : 'Telegram account cleared (floating icon hidden)');
    },
    onError: (error) => {
      toast.error(error.message || 'Failed to update Telegram account');
    },
  });

  const handleSaveTelegramAccount = useCallback(() => {
    updateTelegramAccount.mutate(telegramAccount);
  }, [updateTelegramAccount, telegramAccount]);

  const broadcastPaymentSettingsChanged = useCallback(() => {
    try {
      if (typeof window !== 'undefined') {
        sessionStorage.removeItem('boostup_cached_payment_settings');
      }
      if (typeof window !== 'undefined' && 'BroadcastChannel' in window) {
        const bc = new BroadcastChannel('payment_settings_sync');
        bc.postMessage({ type: 'payment_settings_changed', timestamp: Date.now() });
        bc.close();
      }
      supabase.channel('payment-settings-realtime').send({
        type: 'broadcast',
        event: 'payment_settings_changed',
        payload: { timestamp: Date.now() }
      });
    } catch (e) {
      // Broadcast best effort
    }
  }, []);

  const updateRequireCaptcha = useMutation({
    mutationFn: async (enabled) => {
      const { error } = await supabase
        .from('app_settings')
        .upsert({
          key: 'require_captcha',
          value: enabled ? 'true' : 'false',
          description: 'Require CAPTCHA verification for registration and login'
        }, {
          onConflict: 'key'
        });

      if (error) throw error;
      return enabled;
    },
    onSuccess: async (enabled) => {
      setRequireCaptcha(enabled);
      broadcastPaymentSettingsChanged();
      queryClient.invalidateQueries({ queryKey: ['admin', 'payment-settings'] });
      queryClient.invalidateQueries({ queryKey: ['payment-settings'] });

      await invalidateBackendConfigCache();

      // Log settings change
      try {
        await logUserActivity({
          action_type: 'settings_changed',
          entity_type: 'settings',
          description: `CAPTCHA verification ${enabled ? 'enabled' : 'disabled'}`,
          metadata: {
            setting_key: 'require_captcha',
            old_value: !enabled,
            new_value: enabled
          },
          severity: 'security'
        });
      } catch (error) {
        console.warn('Failed to log settings change:', error);
      }

      toast.success(`CAPTCHA verification ${enabled ? 'enabled' : 'disabled'} successfully`);
    },
    onError: (error) => {
      toast.error(error.message || 'Failed to update CAPTCHA setting');
    },
  });

  const handleToggleRequireCaptcha = useCallback((checked) => {
    updateRequireCaptcha.mutate(checked);
  }, [updateRequireCaptcha]);

  const updateRequirePhoneVerification = useMutation({
    mutationFn: async (enabled) => {
      const { error } = await supabase
        .from('app_settings')
        .upsert({
          key: 'require_phone_verification',
          value: enabled ? 'true' : 'false',
          description: 'Require phone number verification via Moolre SMS during user signup'
        }, {
          onConflict: 'key'
        });

      if (error) throw error;
      return enabled;
    },
    onSuccess: async (enabled) => {
      setRequirePhoneVerification(enabled);
      broadcastPaymentSettingsChanged();
      queryClient.invalidateQueries({ queryKey: ['admin', 'payment-settings'] });
      queryClient.invalidateQueries({ queryKey: ['payment-settings'] });

      await invalidateBackendConfigCache();

      // Log settings change
      try {
        await logUserActivity({
          action_type: 'settings_changed',
          entity_type: 'settings',
          description: `Phone verification (Moolre SMS) ${enabled ? 'enabled' : 'disabled'}`,
          metadata: {
            setting_key: 'require_phone_verification',
            old_value: !enabled,
            new_value: enabled
          },
          severity: 'security'
        });
      } catch (error) {
        console.warn('Failed to log settings change:', error);
      }

      toast.success(`Phone verification ${enabled ? 'enabled' : 'disabled'} successfully`);
    },
    onError: (error) => {
      toast.error(error.message || 'Failed to update Phone Verification setting');
    },
  });

  const handleToggleRequirePhoneVerification = useCallback((checked) => {
    updateRequirePhoneVerification.mutate(checked);
  }, [updateRequirePhoneVerification]);

  const updateRequireOtp = useMutation({
    mutationFn: async (enabled) => {
      const { error } = await supabase
        .from('app_settings')
        .upsert({
          key: 'require_otp',
          value: enabled ? 'true' : 'false',
          description: 'Require OTP verification for registration and sensitive activities'
        }, {
          onConflict: 'key'
        });

      if (error) throw error;
      return enabled;
    },
    onSuccess: async (enabled) => {
      setRequireOtp(enabled);
      broadcastPaymentSettingsChanged();
      queryClient.invalidateQueries({ queryKey: ['admin', 'payment-settings'] });
      queryClient.invalidateQueries({ queryKey: ['payment-settings'] });

      await invalidateBackendConfigCache();

      // Log settings change
      try {
        await logUserActivity({
          action_type: 'settings_changed',
          entity_type: 'settings',
          description: `OTP verification ${enabled ? 'enabled' : 'disabled'}`,
          metadata: {
            setting_key: 'require_otp',
            old_value: !enabled,
            new_value: enabled
          },
          severity: 'security'
        });
      } catch (error) {
        console.warn('Failed to log settings change:', error);
      }

      toast.success(`OTP verification ${enabled ? 'enabled' : 'disabled'} successfully`);
    },
    onError: (error) => {
      toast.error(error.message || 'Failed to update OTP setting');
    },
  });

  const handleToggleRequireOtp = useCallback((checked) => {
    updateRequireOtp.mutate(checked);
  }, [updateRequireOtp]);

  if (isLoading) {
    return (
      <div className="space-y-6">
        <div className="flex items-center justify-between mb-6">
          <Skeleton className="h-8 w-64" />
          <Skeleton className="h-9 w-24" />
        </div>
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
          {[1, 2, 3, 4, 5, 6].map((i) => (
            <Skeleton key={i} className="h-48 w-full rounded-xl" />
          ))}
        </div>
      </div>
    );
  }

  const paymentMethods = useMemo(() => [
    {
      id: 'bachs',
      name: 'Bachs',
      description: 'Bachs Hosted Checkout (MoMo & Card)',
      icon: CreditCard,
      color: 'bg-indigo-100 text-indigo-600',
      enabled: paymentMethodSettings.bachs_enabled,
      min: minDepositSettings.bachs_min
    },
    {
      id: 'expresspay',
      name: 'expressPay Ghana',
      description: 'expressPay Ghana Mobile Money & Cards',
      icon: CreditCard,
      color: 'bg-emerald-100 text-emerald-600',
      enabled: paymentMethodSettings.expresspay_enabled,
      min: minDepositSettings.expresspay_min
    },
    {
      id: 'moolre_web',
      name: 'Moolre Web',
      description: 'Moolre Web Portal payment',
      icon: Globe,
      color: 'bg-indigo-100 text-indigo-600',
      enabled: paymentMethodSettings.moolre_web_enabled,
      min: minDepositSettings.moolre_web_min
    },
    {
      id: 'hubtel',
      name: 'Hubtel',
      description: 'Hubtel payment gateway',
      icon: CreditCard,
      color: 'bg-red-100 text-red-600',
      enabled: paymentMethodSettings.hubtel_enabled,
      min: minDepositSettings.hubtel_min
    },
    {
      id: 'paystack',
      name: 'Paystack',
      description: 'Online payment gateway',
      icon: CreditCard,
      color: 'bg-blue-100 text-blue-600',
      enabled: paymentMethodSettings.paystack_enabled,
      min: minDepositSettings.paystack_min
    },
    {
      id: 'manual',
      name: 'Nigerian Payment',
      description: 'Direct Nigerian bank or manual transfer',
      icon: Smartphone,
      color: 'bg-yellow-100 text-yellow-600',
      enabled: paymentMethodSettings.manual_enabled,
      min: minDepositSettings.manual_min
    },
    {
      id: 'korapay_ghs',
      name: 'Korapay 🇬🇭 (Ghana - GHS)',
      description: 'Korapay payment gateway for Ghana (Cards & Mobile Money / GHS)',
      icon: Globe,
      color: 'bg-indigo-100 text-indigo-600',
      enabled: paymentMethodSettings.korapay_ghs_enabled !== undefined ? paymentMethodSettings.korapay_ghs_enabled : paymentMethodSettings.korapay_enabled,
      min: minDepositSettings.korapay_ghs_min || minDepositSettings.korapay_min
    },
    {
      id: 'korapay_ngn',
      name: 'Korapay 🇳🇬 (Nigeria - NGN)',
      description: 'Korapay payment gateway for Nigeria (Bank Transfer & Cards / NGN)',
      icon: Globe,
      color: 'bg-green-100 text-green-600',
      enabled: paymentMethodSettings.korapay_ngn_enabled !== undefined ? paymentMethodSettings.korapay_ngn_enabled : paymentMethodSettings.korapay_enabled,
      min: minDepositSettings.korapay_ngn_min || minDepositSettings.korapay_min
    },
    {
      id: 'moolre',
      name: 'Moolre',
      description: 'Moolre Direct Mobile Money',
      icon: Banknote,
      color: 'bg-purple-100 text-purple-600',
      enabled: paymentMethodSettings.moolre_enabled,
      min: minDepositSettings.moolre_min
    }
  ], [paymentMethodSettings, minDepositSettings]);

  const sortedPaymentMethods = useMemo(() => {
    const order = (paymentMethodsOrder && paymentMethodsOrder.length > 0) ? paymentMethodsOrder : DEFAULT_PAYMENT_ORDER;
    const orderMap = new Map();
    order.forEach((id, index) => orderMap.set(id, index));
    return [...paymentMethods].sort((a, b) => {
      const indexA = orderMap.has(a.id) ? orderMap.get(a.id) : 999;
      const indexB = orderMap.has(b.id) ? orderMap.get(b.id) : 999;
      return indexA - indexB;
    });
  }, [paymentMethods, paymentMethodsOrder]);

  return (
    <div className="space-y-6">
      {showPaymentMethods && (
        <>
          <div className="admin-bento-card p-5 sm:p-6">
            <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 mb-5">
              <div>
                <h2 className="text-xl sm:text-2xl font-semibold tracking-tight text-slate-900">Payment Methods</h2>
                <p className="text-sm text-slate-500 mt-0.5">Configure active gateways, minimum deposits, and drag cards to reorder storefront priority.</p>
              </div>
              <Button
                onClick={() => refetch()}
                disabled={isLoading}
                variant="outline"
                size="sm"
                className="h-10 px-4 rounded-full border-slate-200/90 text-slate-700 hover:border-indigo-300 hover:text-indigo-700 gap-2"
              >
                <RefreshCw className={`w-4 h-4 ${isLoading ? 'animate-spin text-indigo-600' : ''}`} />
                Refresh Status
              </Button>
            </div>

            <DndContext
              sensors={paymentOrderSensors}
              collisionDetection={closestCenter}
              onDragEnd={handlePaymentOrderDragEnd}
            >
              <SortableContext
                items={sortedPaymentMethods.map((m) => m.id)}
                strategy={rectSortingStrategy}
              >
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                  {sortedPaymentMethods.map((method) => (
                    <SortablePaymentMethodCard
                      key={method.id}
                      method={method}
                      handleTogglePaymentMethod={handleTogglePaymentMethod}
                      isTogglePending={togglePaymentMethod.isPending}
                      handleUpdateMinDeposit={handleUpdateMinDeposit}
                    />
                  ))}
                </div>
              </SortableContext>
            </DndContext>
          </div>

          <div className="space-y-5">
            {/* Bachs Gateway Credentials */}
          <Card className="admin-bento-card border-0 overflow-hidden">
            <CardHeader className="bg-[#F6F8FC] border-b border-slate-100">
              <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
                <div className="flex items-center gap-3">
                  <div className="p-2 bg-indigo-100 text-indigo-700 rounded-lg">
                    <Key className="w-5 h-5" />
                  </div>
                  <div>
                    <CardTitle>Bachs Gateway Configuration</CardTitle>
                    <CardDescription>Configure Bachs API Secret Key, Webhook Signing Secret, and Mode.</CardDescription>
                  </div>
                </div>
                <Badge variant={bachsMode === 'live' ? 'default' : 'secondary'} className={bachsMode === 'live' ? 'bg-green-600' : 'bg-amber-500 text-white'}>
                  {bachsMode === 'live' ? 'Production Mode' : 'Sandbox / Test Mode'}
                </Badge>
              </div>
            </CardHeader>
            <CardContent className="space-y-6 pt-6">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                <div className="space-y-2">
                  <Label htmlFor="bachs-mode-select">Environment Mode</Label>
                  <select
                    id="bachs-mode-select"
                    value={bachsMode}
                    onChange={(e) => setBachsMode(e.target.value)}
                    className="w-full h-10 px-3 text-sm bg-white border border-gray-300 rounded-lg shadow-sm focus:outline-none focus:ring-2 focus:ring-indigo-500 font-medium"
                  >
                    <option value="live">Live / Production (api.bachs.io)</option>
                    <option value="sandbox">Sandbox / Testing (sandbox-api.bachs.io)</option>
                  </select>
                  <p className="text-xs text-muted-foreground">Switch to Live once production credentials are ready.</p>
                </div>
                <div className="space-y-2">
                  <Label htmlFor="bachs-secret-key">Secret Key</Label>
                  <Input
                    id="bachs-secret-key"
                    type="password"
                    value={bachsSecretKey}
                    onChange={(e) => setBachsSecretKey(e.target.value)}
                    placeholder="sk_live_... or sk_sandbox_..."
                    className="font-mono text-sm"
                  />
                  <p className="text-xs text-muted-foreground">Secret key from Bachs Developer Portal (sk_live_... / sk_sandbox_...).</p>
                </div>
              </div>
              <div className="space-y-2">
                <Label htmlFor="bachs-webhook-secret">Webhook Signing Secret</Label>
                <Input
                  id="bachs-webhook-secret"
                  type="password"
                  value={bachsWebhookSecret}
                  onChange={(e) => setBachsWebhookSecret(e.target.value)}
                  placeholder="whsec_..."
                  className="font-mono text-sm"
                />
                <p className="text-xs text-muted-foreground">Webhook endpoint secret used to verify incoming events (whsec_...).</p>
              </div>
              <div className="p-3 bg-indigo-50 border border-indigo-200 rounded-lg text-xs text-indigo-900 space-y-1">
                <p className="font-semibold">Webhook Destination URL:</p>
                <p className="font-mono select-all bg-white/70 p-1.5 rounded border border-indigo-200">
                  https://www.boostupgh.com/api/bachs-webhook
                </p>
                <p className="text-muted-foreground">Subscribe to <span className="font-semibold">collection.succeeded</span> in the Bachs Developer Portal.</p>
              </div>
            </CardContent>
            <CardFooter className="bg-gray-50/50 justify-end rounded-b-xl border-t p-4">
              <Button
                onClick={handleSaveBachsSettings}
                disabled={savingBachsConfig}
                className="bg-indigo-600 hover:bg-indigo-700 text-white shadow-sm"
              >
                <Save className="w-4 h-4 mr-2" />
                {savingBachsConfig ? 'Saving...' : 'Save Bachs Settings'}
              </Button>
            </CardFooter>
          </Card>

          {/* expressPay Ghana Gateway Credentials */}
          <Card className="admin-bento-card border-0 overflow-hidden">
            <CardHeader className="bg-[#F6F8FC] border-b border-slate-100">
              <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
                <div className="flex items-center gap-3">
                  <div className="p-2 bg-emerald-100 text-emerald-700 rounded-lg">
                    <Key className="w-5 h-5" />
                  </div>
                  <div>
                    <CardTitle>expressPay Ghana Gateway Configuration</CardTitle>
                    <CardDescription>Configure expressPay Merchant ID, API Key, and Sandbox/Live environment.</CardDescription>
                  </div>
                </div>
                <Badge variant={expresspayMode === 'live' ? 'default' : 'secondary'} className={expresspayMode === 'live' ? 'bg-green-600' : 'bg-amber-500 text-white'}>
                  {expresspayMode === 'live' ? 'Production Mode' : 'Sandbox / Test Mode'}
                </Badge>
              </div>
            </CardHeader>
            <CardContent className="space-y-6 pt-6">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                <div className="space-y-2">
                  <Label htmlFor="expresspay-merchant-id">Merchant ID</Label>
                  <Input
                    id="expresspay-merchant-id"
                    value={expresspayMerchantId}
                    onChange={(e) => setExpresspayMerchantId(e.target.value)}
                    placeholder="e.g. 332604139135"
                    className="font-mono text-sm"
                  />
                  <p className="text-xs text-muted-foreground">ID assigned to your merchant account by expressPay.</p>
                </div>
                <div className="space-y-2">
                  <Label htmlFor="expresspay-mode-select">Environment Mode</Label>
                  <select
                    id="expresspay-mode-select"
                    value={expresspayMode}
                    onChange={(e) => setExpresspayMode(e.target.value)}
                    className="w-full h-10 px-3 text-sm bg-white border border-gray-300 rounded-lg shadow-sm focus:outline-none focus:ring-2 focus:ring-emerald-500 font-medium"
                  >
                    <option value="sandbox">Sandbox (Testing)</option>
                    <option value="live">Live (Production)</option>
                  </select>
                  <p className="text-xs text-muted-foreground">Switch to Live once production credentials are ready.</p>
                </div>
              </div>
              <div className="space-y-2">
                <Label htmlFor="expresspay-api-key">Security API Key</Label>
                <Input
                  id="expresspay-api-key"
                  type="text"
                  value={expresspayApiKey}
                  onChange={(e) => setExpresspayApiKey(e.target.value)}
                  placeholder="Enter API key"
                  className="font-mono text-sm"
                />
                <p className="text-xs text-muted-foreground">Security API key to authenticate requests with expressPay.</p>
              </div>
              <div className="p-3 bg-amber-50 border border-amber-200 rounded-lg text-xs text-amber-800 space-y-1">
                <p className="font-semibold">⚠️ expressPay IP Whitelisting Notice:</p>
                <p>expressPay requires that server IP addresses making API requests be whitelisted. If you receive an &quot;Invalid API Credentials (status: 4)&quot; error, contact <span className="font-semibold">integration@expresspaygh.com</span> to authorize your hosting server&apos;s outbound IP.</p>
              </div>
            </CardContent>
            <CardFooter className="bg-gray-50/50 justify-end rounded-b-xl border-t p-4">
              <Button
                onClick={handleSaveExpressPaySettings}
                disabled={savingExpresspayConfig}
                className="bg-emerald-600 hover:bg-emerald-700 text-white shadow-sm"
              >
                <Save className="w-4 h-4 mr-2" />
                {savingExpresspayConfig ? 'Saving...' : 'Save expressPay Settings'}
              </Button>
            </CardFooter>
          </Card>

          <Card className="admin-bento-card border-0 overflow-hidden">
            <CardHeader className="bg-[#F6F8FC] border-b border-slate-100">
              <div className="flex items-center gap-3">
                <div className="p-2 bg-amber-100 text-amber-700 rounded-xl">
                  <SettingsIcon className="w-5 h-5" />
                </div>
                <div>
                  <CardTitle>Manual Deposit Settings</CardTitle>
                  <CardDescription>Configure the details shown to users for manual transfers.</CardDescription>
                </div>
              </div>
            </CardHeader>
            <CardContent className="space-y-6">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                <div className="space-y-2">
                  <Label htmlFor="manual-phone">Momo Number</Label>
                  <Input
                    id="manual-phone"
                    value={manualDepositDetails.phone_number}
                    onChange={(e) => setManualDepositDetails(prev => ({ ...prev, phone_number: e.target.value }))}
                    placeholder="0559272762"
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="manual-account">Account Name</Label>
                  <Input
                    id="manual-account"
                    value={manualDepositDetails.account_name}
                    onChange={(e) => setManualDepositDetails(prev => ({ ...prev, account_name: e.target.value }))}
                    placeholder="MTN - NAME"
                  />
                </div>
              </div>
              <div className="space-y-2">
                <Label htmlFor="manual-instructions">Instructions</Label>
                <Textarea
                  id="manual-instructions"
                  value={manualDepositDetails.instructions}
                  onChange={(e) => setManualDepositDetails(prev => ({ ...prev, instructions: e.target.value }))}
                  placeholder="Enter step-by-step instructions..."
                  className="min-h-[120px] resize-y font-mono text-sm"
                />
                <p className="text-xs text-muted-foreground">
                  Use newlines to separate steps.
                </p>
              </div>
            </CardContent>
            <CardFooter className="bg-gray-50/50 justify-end rounded-b-xl border-t p-4">
              <Button
                onClick={handleSaveManualDepositDetails}
                disabled={updateManualDepositDetails.isPending}
                className="bg-primary hover:bg-primary/90 transition-all shadow-sm"
              >
                <Save className="w-4 h-4 mr-2" />
                {updateManualDepositDetails.isPending ? 'Saving...' : 'Save Configuration'}
              </Button>
            </CardFooter>
          </Card>
          </div>
        </>
      )}

      {showPaymentMethods && showSiteSettings && <Separator className="my-8" />}

      {showSiteSettings && (
        <>
          {section === 'site-settings' && (
            <div className="admin-bento-card p-5 sm:p-6 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
              <div>
                <h2 className="text-xl sm:text-2xl font-semibold tracking-tight text-slate-900">Site Settings</h2>
                <p className="text-sm text-slate-500 mt-0.5">Manage support contacts, security verification, SMS gateway failover, and global post-order video settings.</p>
              </div>
              <Button
                onClick={() => refetch()}
                disabled={isLoading}
                variant="outline"
                size="sm"
                className="h-10 px-4 rounded-full border-slate-200/90 text-slate-700 hover:border-indigo-300 hover:text-indigo-700 gap-2"
              >
                <RefreshCw className={`w-4 h-4 ${isLoading ? 'animate-spin text-indigo-600' : ''}`} />
                Refresh Status
              </Button>
            </div>
          )}

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            <Card className="admin-bento-card border-0 overflow-hidden">
            <CardHeader>
              <div className="flex items-center gap-3">
                <div className="p-2 bg-green-100 text-green-700 rounded-lg">
                  <MessageCircle className="w-5 h-5" />
                </div>
                <div>
                  <CardTitle>Support Contacts</CardTitle>
                  <CardDescription>WhatsApp, phone, and Telegram support contacts.</CardDescription>
                </div>
              </div>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="space-y-2">
                <Label htmlFor="whatsapp-number">WhatsApp Number</Label>
                <div className="relative">
                  <span className="absolute left-3 top-2.5 text-gray-400 text-sm">Now</span>
                  <Input
                    id="whatsapp-number"
                    value={whatsappNumber}
                    onChange={(e) => setWhatsappNumber(e.target.value)}
                    placeholder="233xxxxxxxxx"
                    className="pl-12"
                  />
                </div>
                <p className="text-xs text-muted-foreground">
                  Format: 233... (No +)
                </p>
              </div>

              <div className="space-y-2">
                <Label htmlFor="support-phone-number">Support Phone Number</Label>
                <div className="relative">
                  <span className="absolute left-3 top-2.5 text-gray-400 text-sm">Now</span>
                  <Input
                    id="support-phone-number"
                    value={supportPhoneNumber}
                    onChange={(e) => setSupportPhoneNumber(e.target.value)}
                    placeholder="233xxxxxxxxx"
                    className="pl-12"
                  />
                </div>
                <p className="text-xs text-muted-foreground">
                  Format: 233... (No +)
                </p>
              </div>

              <div className="space-y-2">
                <Label htmlFor="telegram-account">Telegram Account</Label>
                <Input
                  id="telegram-account"
                  value={telegramAccount}
                  onChange={(e) => setTelegramAccount(e.target.value)}
                  placeholder="@username or https://t.me/username"
                />
                <p className="text-xs text-muted-foreground">
                  Enter a username (e.g. @boostupgh) or full t.me link. Leave blank to hide the floating Telegram icon.
                </p>
              </div>
            </CardContent>
            <CardFooter className="bg-green-50/50 flex flex-col gap-2 rounded-b-xl border-t p-4">
              <Button
                onClick={handleSaveWhatsappNumber}
                disabled={updateWhatsappNumber.isPending}
                variant="outline"
                className="w-full hover:bg-green-50 hover:text-green-700 border-green-200"
              >
                <Save className="w-4 h-4 mr-2" />
                {updateWhatsappNumber.isPending ? 'Updating WhatsApp...' : 'Update WhatsApp Number'}
              </Button>
              <Button
                onClick={handleSaveSupportPhoneNumber}
                disabled={updateSupportPhoneNumber.isPending}
                variant="outline"
                className="w-full hover:bg-green-50 hover:text-green-700 border-green-200"
              >
                <Save className="w-4 h-4 mr-2" />
                {updateSupportPhoneNumber.isPending ? 'Updating Phone...' : 'Update Phone Number'}
              </Button>
              <Button
                onClick={handleSaveTelegramAccount}
                disabled={updateTelegramAccount.isPending}
                variant="outline"
                className="w-full hover:bg-sky-50 hover:text-sky-700 border-sky-200"
              >
                <Save className="w-4 h-4 mr-2" />
                {updateTelegramAccount.isPending ? 'Updating Telegram...' : 'Update Telegram Account'}
              </Button>
            </CardFooter>
          </Card>

          <Card className="admin-bento-card border-0 overflow-hidden">
            <CardHeader>
              <div className="flex items-center gap-3">
                <div className="p-2 bg-indigo-100 text-indigo-700 rounded-xl">
                  <ShieldCheck className="w-5 h-5" />
                </div>
                <div>
                  <CardTitle>Security Settings</CardTitle>
                  <CardDescription>Configure spam and bot protection settings.</CardDescription>
                </div>
              </div>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="flex items-center justify-between p-3 bg-indigo-50/30 rounded-xl border border-indigo-50">
                <div className="space-y-0.5">
                  <Label htmlFor="captcha-protection" className="font-semibold text-gray-850">
                    CAPTCHA Protection
                  </Label>
                  <p className="text-xs text-muted-foreground max-w-[200px]">
                    Require Turnstile verification for login and sign up.
                  </p>
                </div>
                <Switch
                  id="captcha-protection"
                  checked={requireCaptcha}
                  onCheckedChange={handleToggleRequireCaptcha}
                  disabled={updateRequireCaptcha.isPending}
                />
              </div>

              <div className="flex items-center justify-between p-3 bg-purple-50/30 rounded-xl border border-purple-50">
                <div className="space-y-0.5">
                  <Label htmlFor="phone-verification" className="font-semibold text-gray-850">
                    Phone Verification (Moolre SMS)
                  </Label>
                  <p className="text-xs text-muted-foreground max-w-[200px]">
                    Require phone verification via Moolre SMS during user signup.
                  </p>
                </div>
                <Switch
                  id="phone-verification"
                  checked={requirePhoneVerification}
                  onCheckedChange={handleToggleRequirePhoneVerification}
                  disabled={updateRequirePhoneVerification.isPending}
                />
              </div>

              <div className="flex items-center justify-between p-3 bg-blue-50/30 rounded-xl border border-blue-50">
                <div className="space-y-0.5">
                  <Label htmlFor="otp-verification" className="font-semibold text-gray-850">
                    OTP Verification
                  </Label>
                  <p className="text-xs text-muted-foreground max-w-[200px]">
                    Require OTP verification during user onboarding and sign-up.
                  </p>
                </div>
                <Switch
                  id="otp-verification"
                  checked={requireOtp}
                  onCheckedChange={handleToggleRequireOtp}
                  disabled={updateRequireOtp.isPending}
                />
              </div>
            </CardContent>
          </Card>
      </div>

      {/* Floating Support Icon Click Stats */}
      <Card className="admin-bento-card border-0 overflow-hidden">
        <CardHeader className="bg-[#F6F8FC] border-b border-slate-100">
          <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
            <div className="flex items-center gap-3">
              <div className="p-2 bg-sky-100 text-sky-700 rounded-xl">
                <MessageCircle className="w-5 h-5" />
              </div>
              <div>
                <CardTitle>Floating Support Icon Clicks</CardTitle>
                <CardDescription>Click stats for the floating WhatsApp, Telegram, and Lifetime Reward Gift icons.</CardDescription>
              </div>
            </div>
            <Button
              type="button"
              onClick={fetchIconClickStats}
              disabled={loadingIconClickStats}
              variant="outline"
              size="sm"
              className="gap-2 rounded-full"
            >
              <RefreshCw className={`w-4 h-4 ${loadingIconClickStats ? 'animate-spin' : ''}`} />
              Refresh Stats
            </Button>
          </div>
        </CardHeader>
        <CardContent className="pt-6 space-y-6">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="rounded-xl border bg-gray-50/70 p-4">
              <p className="text-xs font-medium text-muted-foreground uppercase tracking-wider">Total Icon Clicks</p>
              <p className="text-3xl font-bold text-gray-900 mt-1">{iconClickStats.total.toLocaleString()}</p>
              <p className="text-xs text-muted-foreground mt-1">
                Today: {(iconClickStats.whatsappToday + iconClickStats.telegramToday + (iconClickStats.giftToday || 0)).toLocaleString()} · Last 7d: {(iconClickStats.whatsapp7d + iconClickStats.telegram7d + (iconClickStats.gift7d || 0)).toLocaleString()}
              </p>
            </div>

            <div className="rounded-xl border border-green-200 bg-green-50/50 p-4">
              <div className="flex items-center justify-between">
                <p className="text-xs font-semibold text-green-700 uppercase tracking-wider">WhatsApp Icon</p>
                <Badge variant="secondary" className="bg-green-100 text-green-800">
                  {iconClickStats.total > 0 ? Math.round((iconClickStats.whatsappTotal / iconClickStats.total) * 100) : 0}%
                </Badge>
              </div>
              <p className="text-3xl font-bold text-green-700 mt-1">{iconClickStats.whatsappTotal.toLocaleString()}</p>
              <p className="text-xs text-green-700/80 mt-1">
                Today: {iconClickStats.whatsappToday.toLocaleString()} · Last 7d: {iconClickStats.whatsapp7d.toLocaleString()}
              </p>
            </div>

            <div className="rounded-xl border border-sky-200 bg-sky-50/50 p-4">
              <div className="flex items-center justify-between">
                <p className="text-xs font-semibold text-sky-700 uppercase tracking-wider">Telegram Icon</p>
                <Badge variant="secondary" className="bg-sky-100 text-sky-800">
                  {iconClickStats.total > 0 ? Math.round((iconClickStats.telegramTotal / iconClickStats.total) * 100) : 0}%
                </Badge>
              </div>
              <p className="text-3xl font-bold text-sky-700 mt-1">{iconClickStats.telegramTotal.toLocaleString()}</p>
              <p className="text-xs text-sky-700/80 mt-1">
                Today: {iconClickStats.telegramToday.toLocaleString()} · Last 7d: {iconClickStats.telegram7d.toLocaleString()}
              </p>
            </div>

            <div className="rounded-xl border border-purple-200 bg-purple-50/50 p-4">
              <div className="flex items-center justify-between">
                <p className="text-xs font-semibold text-purple-700 uppercase tracking-wider">Reward Gift Icon</p>
                <Badge variant="secondary" className="bg-purple-100 text-purple-800">
                  {iconClickStats.total > 0 ? Math.round(((iconClickStats.giftTotal || 0) / iconClickStats.total) * 100) : 0}%
                </Badge>
              </div>
              <p className="text-3xl font-bold text-purple-700 mt-1">{(iconClickStats.giftTotal || 0).toLocaleString()}</p>
              <p className="text-xs text-purple-700/80 mt-1">
                Today: {(iconClickStats.giftToday || 0).toLocaleString()} · Last 7d: {(iconClickStats.gift7d || 0).toLocaleString()}
              </p>
            </div>
          </div>

          {iconClickStats.total > 0 && (
            <div className="space-y-1.5">
              <div className="flex flex-wrap justify-between gap-2 text-xs text-muted-foreground">
                <span>WhatsApp ({Math.round((iconClickStats.whatsappTotal / iconClickStats.total) * 100)}%)</span>
                <span>Telegram ({Math.round((iconClickStats.telegramTotal / iconClickStats.total) * 100)}%)</span>
                <span>Reward Gift ({Math.round(((iconClickStats.giftTotal || 0) / iconClickStats.total) * 100)}%)</span>
              </div>
              <div className="w-full h-2.5 rounded-full bg-gray-200 overflow-hidden flex">
                <div
                  className="bg-green-500 h-full transition-all duration-300"
                  style={{ width: `${(iconClickStats.whatsappTotal / iconClickStats.total) * 100}%` }}
                />
                <div
                  className="bg-[#229ED9] h-full transition-all duration-300"
                  style={{ width: `${(iconClickStats.telegramTotal / iconClickStats.total) * 100}%` }}
                />
                <div
                  className="bg-purple-600 h-full transition-all duration-300"
                  style={{ width: `${((iconClickStats.giftTotal || 0) / iconClickStats.total) * 100}%` }}
                />
              </div>
            </div>
          )}
        </CardContent>
      </Card>

      <Separator className="my-8" />

      {/* Unified SMS Gateway & Failover Control Center */}
      <Card className="admin-bento-card border-0 overflow-hidden">
        <CardHeader className="bg-[#F6F8FC] border-b border-slate-100">
          <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
            <div className="flex items-center gap-3">
              <div className="p-2.5 bg-indigo-600 text-white rounded-xl shadow-sm">
                <Send className="w-5 h-5" />
              </div>
              <div>
                <CardTitle className="text-lg font-semibold tracking-tight text-slate-900">Unified SMS Gateway & Failover Control Center</CardTitle>
                <CardDescription>Manage Moolre & Hubtel credentials, set Primary & Secondary SMS providers, and test live SMS delivery.</CardDescription>
              </div>
            </div>
            <Button
              onClick={handleSaveMoolreSettings}
              disabled={savingMoolreConfig}
              className="bg-indigo-600 hover:bg-indigo-700 text-white rounded-full px-5 shadow-sm"
            >
              <Save className="w-4 h-4 mr-2" />
              {savingMoolreConfig ? 'Saving...' : 'Save All SMS Settings'}
            </Button>
          </div>
        </CardHeader>
        <CardContent className="space-y-8 pt-6">
          {/* Provider Failover Routing Section */}
          <div className="p-4 bg-[#F4F6FB] rounded-2xl border border-slate-200/70 space-y-4">
            <div className="flex items-center gap-2">
              <RefreshCw className="w-4 h-4 text-indigo-600" />
              <h4 className="text-sm font-semibold text-slate-900">SMS Provider Failover Routing</h4>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
              <div className="space-y-2">
                <Label htmlFor="primary-provider" className="font-semibold text-xs text-gray-700">
                  Primary SMS Provider
                </Label>
                <select
                  id="primary-provider"
                  value={primarySmsProvider}
                  onChange={(e) => setPrimarySmsProvider(e.target.value)}
                  className="w-full h-10 px-3 text-sm bg-white border border-gray-300 rounded-lg shadow-sm focus:outline-none focus:ring-2 focus:ring-purple-500"
                >
                  <option value="moolre">Moolre SMS Gateway (Primary)</option>
                  <option value="hubtel">Hubtel SMS Gateway (Primary)</option>
                </select>
                <p className="text-xs text-muted-foreground">
                  The initial provider used for all OTP verification codes and SMS dispatches.
                </p>
              </div>

              <div className="space-y-2">
                <Label htmlFor="fallback-provider" className="font-semibold text-xs text-gray-700">
                  Secondary (Fallback) SMS Provider
                </Label>
                <select
                  id="fallback-provider"
                  value={fallbackSmsProvider}
                  onChange={(e) => setFallbackSmsProvider(e.target.value)}
                  className="w-full h-10 px-3 text-sm bg-white border border-gray-300 rounded-lg shadow-sm focus:outline-none focus:ring-2 focus:ring-purple-500"
                >
                  <option value="hubtel">Hubtel SMS Gateway (Fallback)</option>
                  <option value="moolre">Moolre SMS Gateway (Fallback)</option>
                  <option value="none">None (No automatic failover)</option>
                </select>
                <p className="text-xs text-muted-foreground">
                  If the primary provider fails or times out (or if user requests resend), SMS routes automatically via fallback.
                </p>
              </div>
            </div>
          </div>

          {/* Moolre & Hubtel Configuration Cards */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            {/* Moolre SMS Gateway Card */}
            <div className="p-5 bg-purple-50/30 rounded-2xl border border-purple-100 space-y-4">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <Badge className="bg-purple-600 text-white">Moolre API</Badge>
                  <h4 className="text-sm font-bold text-gray-900">Moolre SMS Gateway</h4>
                </div>
                {primarySmsProvider === 'moolre' && (
                  <Badge variant="outline" className="border-purple-600 text-purple-700 text-[10px]">ACTIVE PRIMARY</Badge>
                )}
              </div>

              <div className="space-y-3">
                <div className="space-y-1">
                  <Label htmlFor="moolre-vaskey" className="text-xs font-semibold">Moolre API VAS Key</Label>
                  <Input
                    id="moolre-vaskey"
                    type="password"
                    value={moolreVasKey}
                    onChange={(e) => setMoolreVasKey(e.target.value)}
                    placeholder="X-API-VASKEY"
                    className="h-9 text-xs bg-white"
                  />
                </div>

                <div className="space-y-1">
                  <Label htmlFor="moolre-senderid" className="text-xs font-semibold">Approved Moolre Sender ID</Label>
                  <Input
                    id="moolre-senderid"
                    maxLength={11}
                    value={moolreSenderId}
                    onChange={(e) => setMoolreSenderId(e.target.value)}
                    placeholder="e.g. Boostupgh"
                    className="h-9 text-xs bg-white"
                  />
                </div>
              </div>

              <div className="pt-2 flex items-center justify-between gap-3 border-t">
                <div className="text-xs font-semibold text-gray-700">
                  Balance: <span className="font-bold text-purple-700">{smsBalance !== null ? `${smsBalance} Credits` : '---'}</span>
                </div>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={handleFetchSmsBalance}
                  disabled={loadingSmsBalance}
                  className="h-8 text-xs border-purple-200 text-purple-700 hover:bg-purple-100"
                >
                  <RefreshCw className={`w-3 h-3 mr-1 ${loadingSmsBalance ? 'animate-spin' : ''}`} />
                  Check Balance
                </Button>
              </div>
            </div>

            {/* Hubtel SMS Gateway Card */}
            <div className="p-5 bg-blue-50/30 rounded-2xl border border-blue-100 space-y-4">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <Badge className="bg-blue-600 text-white">Hubtel API</Badge>
                  <h4 className="text-sm font-bold text-gray-900">Hubtel SMS Gateway</h4>
                </div>
                {primarySmsProvider === 'hubtel' && (
                  <Badge variant="outline" className="border-blue-600 text-blue-700 text-[10px]">ACTIVE PRIMARY</Badge>
                )}
              </div>

              <div className="space-y-3">
                <div className="space-y-1">
                  <Label htmlFor="hubtel-clientid" className="text-xs font-semibold">Hubtel Client ID</Label>
                  <Input
                    id="hubtel-clientid"
                    value={hubtelClientId}
                    onChange={(e) => setHubtelClientId(e.target.value)}
                    placeholder="e.g. xtyygvzc"
                    className="h-9 text-xs bg-white font-mono"
                  />
                </div>

                <div className="space-y-1">
                  <Label htmlFor="hubtel-secret" className="text-xs font-semibold">Hubtel Client Secret</Label>
                  <Input
                    id="hubtel-secret"
                    type="password"
                    value={hubtelClientSecret}
                    onChange={(e) => setHubtelClientSecret(e.target.value)}
                    placeholder="e.g. hujrpzzs"
                    className="h-9 text-xs bg-white font-mono"
                  />
                </div>

                <div className="space-y-1">
                  <Label htmlFor="hubtel-senderid" className="text-xs font-semibold">Approved Hubtel Sender ID</Label>
                  <Input
                    id="hubtel-senderid"
                    maxLength={11}
                    value={hubtelSenderId}
                    onChange={(e) => setHubtelSenderId(e.target.value)}
                    placeholder="e.g. Boostupgh"
                    className="h-9 text-xs bg-white"
                  />
                </div>
              </div>
            </div>
          </div>

          <Separator />

          {/* Test SMS Dispatcher Section */}
          <div className="p-4 bg-gray-50 rounded-2xl border space-y-3">
            <div className="flex items-center gap-2">
              <Send className="w-4 h-4 text-blue-600" />
              <h4 className="text-sm font-bold text-gray-900">Live SMS Dispatch Tester</h4>
            </div>

            <div className="flex flex-col sm:flex-row items-center gap-3">
              <Input
                placeholder="Recipient Phone Number (e.g. 0599342940)"
                value={testPhoneRecipient}
                onChange={(e) => setTestPhoneRecipient(e.target.value)}
                className="h-9 text-xs bg-white sm:max-w-xs"
              />
              <div className="flex items-center gap-2 w-full sm:w-auto">
                <Button
                  type="button"
                  size="sm"
                  onClick={handleSendTestSmsHubtel}
                  disabled={testingHubtelSms || !testPhoneRecipient.trim()}
                  className="h-9 text-xs bg-blue-600 hover:bg-blue-700 text-white flex-1 sm:flex-none"
                >
                  <Send className="w-3.5 h-3.5 mr-1" />
                  {testingHubtelSms ? 'Testing...' : 'Test Hubtel SMS'}
                </Button>
              </div>
            </div>
          </div>
        </CardContent>
      </Card>

      {/* Global Post-Order Mandatory Video Fallback */}
      <Card className="admin-bento-card border-0 overflow-hidden">
        <CardHeader>
          <CardTitle className="text-lg font-bold text-gray-900">
            Global Post-Order Mandatory Video (Fallback)
          </CardTitle>
          <CardDescription>
            Plays automatically after any order if the ordered Service or Promotion Package does not already have its own mandatory post-order video enabled. Customers cannot close the player until they watch 90% of the video.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <PostOrderVideoConfigCard
            enabled={globalPostOrderVideo.post_order_video_enabled}
            videoUrl={globalPostOrderVideo.post_order_video_url}
            videoTitle={globalPostOrderVideo.post_order_video_title}
            onChange={(next) => setGlobalPostOrderVideo((prev) => ({ ...prev, ...next }))}
            folder="post-order-videos/global"
            heading="Global Mandatory Post-Order Video"
            description="Fallback video shown after every order when no service/package video is set."
          />
          <div className="flex justify-end">
            <Button
              type="button"
              onClick={handleSaveGlobalPostOrderVideo}
              disabled={savingGlobalVideo}
              className="bg-amber-600 hover:bg-amber-700 text-white"
            >
              <Save className="w-4 h-4 mr-2" />
              {savingGlobalVideo ? 'Saving...' : 'Save Global Post-Order Video'}
            </Button>
          </div>
        </CardContent>
      </Card>
        </>
      )}
    </div>
  );
});

// Helper icon component
const SettingsIcon = (props) => (
  <svg
    {...props}
    xmlns="http://www.w3.org/2000/svg"
    width="24"
    height="24"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
  >
    <path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.09a2 2 0 0 1-1-1.74v-.51a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z" />
    <circle cx="12" cy="12" r="3" />
  </svg>
)

AdminSettings.displayName = 'AdminSettings';

export default AdminSettings;
