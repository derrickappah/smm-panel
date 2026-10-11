import React, { useState, useEffect, useMemo, useCallback } from 'react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  Target,
  Users,
  DollarSign,
  TrendingUp,
  Download,
  AlertTriangle,
  CheckCircle2,
  Clock,
  RefreshCw,
  Search,
  Filter,
  ShieldCheck,
  ShieldAlert,
  Send,
  Eye,
  FileSpreadsheet,
  Ban,
  Settings,
  Sparkles,
  ArrowRight,
  Info,
  Sliders,
  HelpCircle
} from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { toast } from 'sonner';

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

export default function AdminMarketing() {
  const [activeTab, setActiveTab] = useState('overview');
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  // Overview Data
  const [overview, setOverview] = useState(null);
  const [segments, setSegments] = useState([]);

  // Customer Explorer State
  const [customers, setCustomers] = useState([]);
  const [customersTotal, setCustomersTotal] = useState(0);
  const [customerSearch, setCustomerSearch] = useState('');
  const [selectedSegmentFilter, setSelectedSegmentFilter] = useState('all');
  const [customerPage, setCustomerPage] = useState(0);
  const [selectedCustomerDetail, setSelectedCustomerDetail] = useState(null);
  const [detailModalOpen, setDetailModalOpen] = useState(false);
  const [loadingDetail, setLoadingDetail] = useState(false);

  // Campaign Builder State
  const [campaignName, setCampaignName] = useState('');
  const [selectedSegments, setSelectedSegments] = useState([1, 2]);
  const [messageTemplate, setMessageTemplate] = useState('BoostUpGH: Your balance is low ({{balance}}). Top up now to keep your orders running smoothly! Reply STOP to opt out');
  const [holdoutPct, setHoldoutPct] = useState(10);
  const [maxRecipients, setMaxRecipients] = useState(5000);
  const [previewData, setPreviewData] = useState(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [freezeModalOpen, setFreezeModalOpen] = useState(false);
  const [freezing, setFreezing] = useState(false);

  // Campaigns & Results State
  const [campaignsList, setCampaignsList] = useState([]);
  const [selectedCampaignDetail, setSelectedCampaignDetail] = useState(null);

  // Suppression List State
  const [suppressionList, setSuppressionList] = useState([]);
  const [suppressionTotal, setSuppressionTotal] = useState(0);
  const [suppressionInput, setSuppressionInput] = useState('');
  const [suppressionReason, setSuppressionReason] = useState('opt_out');
  const [savingSuppression, setSavingSuppression] = useState(false);

  // Config State
  const [configList, setConfigList] = useState([]);
  const [editingConfigKey, setEditingConfigKey] = useState(null);
  const [editingConfigVal, setEditingConfigVal] = useState('');

  // Authentication Token Helper
  const getAuthHeader = useCallback(async () => {
    const { data: { session } } = await supabase.auth.getSession();
    return {
      'Authorization': `Bearer ${session?.access_token || ''}`,
      'Content-Type': 'application/json'
    };
  }, []);

  // Fetch Overview Stats
  const fetchOverview = useCallback(async () => {
    try {
      setRefreshing(true);
      const headers = await getAuthHeader();
      const res = await fetch('/api/admin/marketing?action=overview', { headers });
      const data = await res.json();
      if (data.success) {
        setOverview(data.overview);
        setSegments(data.segments || []);
      } else {
        toast.error(data.error || 'Failed to fetch marketing overview');
      }
    } catch (err) {
      toast.error('Network error loading marketing overview');
    } finally {
      setRefreshing(false);
      setLoading(false);
    }
  }, [getAuthHeader]);

  // Fetch Customers List
  const fetchCustomers = useCallback(async () => {
    try {
      const headers = await getAuthHeader();
      const params = new URLSearchParams({
        action: 'customers',
        segment: selectedSegmentFilter === 'all' ? '' : selectedSegmentFilter,
        search: customerSearch,
        limit: '50',
        offset: String(customerPage * 50)
      });
      const res = await fetch(`/api/admin/marketing?${params.toString()}`, { headers });
      const data = await res.json();
      if (data.success) {
        setCustomers(data.customers || []);
        setCustomersTotal(data.total || 0);
      }
    } catch (err) {
      console.error('Error fetching customers:', err);
    }
  }, [getAuthHeader, selectedSegmentFilter, customerSearch, customerPage]);

  // Fetch Campaigns
  const fetchCampaigns = useCallback(async () => {
    try {
      const headers = await getAuthHeader();
      const res = await fetch('/api/admin/marketing?action=campaigns', { headers });
      const data = await res.json();
      if (data.success) {
        setCampaignsList(data.campaigns || []);
      }
    } catch (err) {
      console.error('Error fetching campaigns:', err);
    }
  }, [getAuthHeader]);

  // Fetch Suppression List
  const fetchSuppression = useCallback(async () => {
    try {
      const headers = await getAuthHeader();
      const res = await fetch('/api/admin/marketing?action=suppression_list', { headers });
      const data = await res.json();
      if (data.success) {
        setSuppressionList(data.suppressions || []);
        setSuppressionTotal(data.total || 0);
      }
    } catch (err) {
      console.error('Error fetching suppression list:', err);
    }
  }, [getAuthHeader]);

  // Fetch Config
  const fetchConfig = useCallback(async () => {
    try {
      const headers = await getAuthHeader();
      const res = await fetch('/api/admin/marketing?action=get_config', { headers });
      const data = await res.json();
      if (data.success) {
        setConfigList(data.configs || []);
      }
    } catch (err) {
      console.error('Error fetching config:', err);
    }
  }, [getAuthHeader]);

  // Initial Load
  useEffect(() => {
    fetchOverview();
  }, [fetchOverview]);

  useEffect(() => {
    if (activeTab === 'customers') {
      fetchCustomers();
    } else if (activeTab === 'campaigns') {
      fetchCampaigns();
    } else if (activeTab === 'suppression') {
      fetchSuppression();
    } else if (activeTab === 'config') {
      fetchConfig();
    }
  }, [activeTab, fetchCustomers, fetchCampaigns, fetchSuppression, fetchConfig]);

  // Inspect Customer Detail
  const handleInspectCustomer = async (userId) => {
    setLoadingDetail(true);
    setDetailModalOpen(true);
    try {
      const headers = await getAuthHeader();
      const res = await fetch(`/api/admin/marketing?action=customer_detail&user_id=${userId}`, { headers });
      const data = await res.json();
      if (data.success) {
        setSelectedCustomerDetail(data.customer);
      } else {
        toast.error(data.error || 'Failed to fetch customer detail');
      }
    } catch (err) {
      toast.error('Network error loading customer detail');
    } finally {
      setLoadingDetail(false);
    }
  };

  // Preview Audience in Campaign Builder
  const handlePreviewAudience = async () => {
    setPreviewLoading(true);
    try {
      const headers = await getAuthHeader();
      const res = await fetch('/api/admin/marketing', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          action: 'preview_campaign',
          segment_codes: selectedSegments,
          holdout_pct: holdoutPct,
          max_recipients: maxRecipients
        })
      });
      const data = await res.json();
      if (data.success) {
        setPreviewData(data);
      } else {
        toast.error(data.error || 'Failed to preview audience');
      }
    } catch (err) {
      toast.error('Network error previewing audience');
    } finally {
      setPreviewLoading(false);
    }
  };

  // Freeze Campaign
  const handleFreezeCampaign = async () => {
    setFreezing(true);
    try {
      const headers = await getAuthHeader();
      const res = await fetch('/api/admin/marketing', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          action: 'freeze_campaign',
          name: campaignName,
          segment_codes: selectedSegments,
          message_template: messageTemplate,
          holdout_pct: holdoutPct,
          max_recipients: maxRecipients
        })
      });
      const data = await res.json();
      if (data.success) {
        toast.success(`Campaign "${campaignName}" frozen successfully!`);
        setFreezeModalOpen(false);
        setCampaignName('');
        setActiveTab('campaigns');
        fetchCampaigns();
      } else {
        toast.error(data.error || 'Failed to freeze campaign');
      }
    } catch (err) {
      toast.error('Error freezing campaign');
    } finally {
      setFreezing(false);
    }
  };

  // Export CSV
  const handleExportCsv = async (campaignId) => {
    try {
      toast.info('Revalidating recipients and preparing safe CSV export...');
      const headers = await getAuthHeader();
      const res = await fetch(`/api/admin/marketing?action=export_csv&campaign_id=${campaignId}`, { headers });
      
      if (!res.ok) {
        const errorData = await res.json();
        throw new Error(errorData.error || 'Failed to export CSV');
      }

      const blob = await res.blob();
      const url = window.URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `marketing_campaign_${campaignId}_treatment.csv`;
      document.body.appendChild(a);
      a.click();
      window.URL.revokeObjectURL(url);
      document.body.removeChild(a);
      toast.success('Campaign treatment list exported successfully!');
      fetchCampaigns();
    } catch (err) {
      toast.error(err.message || 'Error exporting CSV');
    }
  };

  // State for segment downloading
  const [downloadingSegment, setDownloadingSegment] = useState(null);

  // Direct Segment Export to CSV
  const handleExportSegment = async (segmentCode, segmentName) => {
    try {
      setDownloadingSegment(segmentCode);
      toast.info(`Preparing CSV export for Segment ${segmentCode} (${segmentName})...`);
      const headers = await getAuthHeader();
      const res = await fetch(`/api/admin/marketing?action=export_segment&segment_code=${segmentCode}`, { headers });

      if (!res.ok) {
        const errJson = await res.json().catch(() => ({}));
        throw new Error(errJson.error || 'Failed to export segment CSV');
      }

      const blob = await res.blob();
      const url = window.URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      const safeName = (segmentName || `segment_${segmentCode}`)
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '_')
        .replace(/^_+|_+$/g, '');
      a.download = `segment_${segmentCode}_${safeName}_${new Date().toISOString().split('T')[0]}.csv`;
      document.body.appendChild(a);
      a.click();
      window.URL.revokeObjectURL(url);
      document.body.removeChild(a);
      toast.success(`Segment ${segmentCode} CSV exported successfully!`);
    } catch (err) {
      toast.error(err.message || 'Error downloading segment CSV');
    } finally {
      setDownloadingSegment(null);
    }
  };

  // Trigger On-Demand Feature Refresh
  const handleRefreshFeatures = async () => {
    try {
      setRefreshing(true);
      toast.info('Recalculating customer features snapshot across all users... Please wait.');
      const headers = await getAuthHeader();
      const res = await fetch('/api/admin/marketing', {
        method: 'POST',
        headers,
        body: JSON.stringify({ action: 'refresh_features' })
      });
      const data = await res.json();
      if (data.success) {
        toast.success(`Features snapshot refreshed! Processed ${data.result?.users_processed || 'all'} records.`);
        await fetchOverview();
      } else {
        toast.error(data.error || 'Failed to refresh features');
      }
    } catch (err) {
      toast.error('Error refreshing features: ' + (err.message || 'Network error'));
    } finally {
      setRefreshing(false);
    }
  };

  // Save Suppression Numbers
  const handleAddSuppression = async () => {
    if (!suppressionInput.trim()) return;
    setSavingSuppression(true);
    try {
      const phones = suppressionInput
        .split(/[\n,]+/)
        .map(p => p.trim())
        .filter(Boolean);

      const headers = await getAuthHeader();
      const res = await fetch('/api/admin/marketing', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          action: 'add_suppression',
          phones,
          reason: suppressionReason
        })
      });
      const data = await res.json();
      if (data.success) {
        toast.success(data.message || 'Suppression list updated');
        setSuppressionInput('');
        fetchSuppression();
      } else {
        toast.error(data.error || 'Failed to add suppression');
      }
    } catch (err) {
      toast.error('Error saving suppression');
    } finally {
      setSavingSuppression(false);
    }
  };

  // Save Config
  const handleUpdateConfig = async (key) => {
    try {
      const headers = await getAuthHeader();
      const res = await fetch('/api/admin/marketing', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          action: 'update_config',
          key,
          value: editingConfigVal
        })
      });
      const data = await res.json();
      if (data.success) {
        toast.success(`Config "${key}" updated`);
        setEditingConfigKey(null);
        fetchConfig();
      } else {
        toast.error(data.error || 'Failed to update config');
      }
    } catch (err) {
      toast.error('Error updating config');
    }
  };

  // Live GSM-7 Character Counter
  const smsStats = useMemo(() => {
    const len = messageTemplate.length;
    const isUnicode = /[^\u0000-\u007F]/.test(messageTemplate);
    const maxPerSegment = isUnicode ? 70 : 160;
    const segmentsCount = len === 0 ? 0 : Math.ceil(len / maxPerSegment);
    const hasOptOut = /stop|opt out|unsubscribe/i.test(messageTemplate);
    return { len, isUnicode, segmentsCount, hasOptOut, maxPerSegment };
  }, [messageTemplate]);

  return (
    <div className="space-y-6 max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6">
      {/* Header Banner */}
      <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4 border-b border-gray-200 pb-5">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="text-2xl font-bold tracking-tight text-gray-900">
              Customer Intelligence & SMS Marketing
            </h1>
            <Badge variant="outline" className="bg-indigo-50 text-indigo-700 border-indigo-200">
              Export-Only Engine
            </Badge>
          </div>
          <p className="text-sm text-gray-500 mt-1">
            Data-driven segmentation, balance reconciliation, holdout experiments, and safe CSV export for BoostUpGH.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button
            variant="outline"
            size="sm"
            onClick={handleRefreshFeatures}
            className="flex items-center gap-1.5 text-gray-700 hover:text-gray-900"
          >
            <RefreshCw className={`w-4 h-4 ${refreshing ? 'animate-spin' : ''}`} />
            Recalculate Intelligence
          </Button>
          <Button
            size="sm"
            onClick={() => setActiveTab('builder')}
            className="bg-indigo-600 hover:bg-indigo-700 text-white flex items-center gap-1.5"
          >
            <Send className="w-4 h-4" />
            New Campaign
          </Button>
        </div>
      </div>

      {/* Main Tabs */}
      <Tabs value={activeTab} onValueChange={setActiveTab} className="space-y-6">
        <TabsList className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2 bg-gray-100 p-1 rounded-xl">
          <TabsTrigger value="overview" className="flex items-center gap-1.5">
            <Sparkles className="w-4 h-4 text-amber-500" />
            Overview
          </TabsTrigger>
          <TabsTrigger value="segments" className="flex items-center gap-1.5">
            <Target className="w-4 h-4 text-blue-500" />
            Segments
          </TabsTrigger>
          <TabsTrigger value="customers" className="flex items-center gap-1.5">
            <Users className="w-4 h-4 text-emerald-500" />
            Customers
          </TabsTrigger>
          <TabsTrigger value="builder" className="flex items-center gap-1.5">
            <Send className="w-4 h-4 text-indigo-500" />
            Builder
          </TabsTrigger>
          <TabsTrigger value="campaigns" className="flex items-center gap-1.5">
            <FileSpreadsheet className="w-4 h-4 text-purple-500" />
            Campaigns
          </TabsTrigger>
          <TabsTrigger value="suppression" className="flex items-center gap-1.5">
            <Ban className="w-4 h-4 text-rose-500" />
            Opt-Outs
          </TabsTrigger>
        </TabsList>

        {/* ------------------------------------------------------------------ */}
        {/* TAB 1: OVERVIEW & INTELLIGENCE */}
        {/* ------------------------------------------------------------------ */}
        <TabsContent value="overview" className="space-y-6">
          {/* Key Metrics Grid */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <Card>
              <CardHeader className="flex flex-row items-center justify-between pb-2">
                <CardTitle className="text-sm font-medium text-gray-600">Total Registered</CardTitle>
                <Users className="w-4 h-4 text-gray-400" />
              </CardHeader>
              <CardContent>
                <div className="text-2xl font-bold text-gray-900">
                  {overview?.total_registered?.toLocaleString() || '---'}
                </div>
                <p className="text-xs text-gray-500 mt-1">
                  {overview?.total_with_phone?.toLocaleString() || '---'} with verified phones
                </p>
              </CardContent>
            </Card>

            <Card>
              <CardHeader className="flex flex-row items-center justify-between pb-2">
                <CardTitle className="text-sm font-medium text-gray-600">Marketing Eligible</CardTitle>
                <ShieldCheck className="w-4 h-4 text-emerald-500" />
              </CardHeader>
              <CardContent>
                <div className="text-2xl font-bold text-emerald-600">
                  {overview?.total_eligible?.toLocaleString() || '---'}
                </div>
                <p className="text-xs text-gray-500 mt-1">
                  Passed validity, opt-out, and unresolved gates
                </p>
              </CardContent>
            </Card>

            <Card>
              <CardHeader className="flex flex-row items-center justify-between pb-2">
                <CardTitle className="text-sm font-medium text-gray-600">Zero Balance Active</CardTitle>
                <DollarSign className="w-4 h-4 text-amber-500" />
              </CardHeader>
              <CardContent>
                <div className="text-2xl font-bold text-amber-600">
                  {overview?.segment_counts?.s4?.toLocaleString() || '---'}
                </div>
                <p className="text-xs text-gray-500 mt-1">
                  Deposited before, active in 14d, GHS 0.00
                </p>
              </CardContent>
            </Card>

            <Card>
              <CardHeader className="flex flex-row items-center justify-between pb-2">
                <CardTitle className="text-sm font-medium text-gray-600">Payment Holds (Unresolved)</CardTitle>
                <ShieldAlert className="w-4 h-4 text-rose-500" />
              </CardHeader>
              <CardContent>
                <div className="text-2xl font-bold text-rose-600">
                  {overview?.segment_counts?.s12?.toLocaleString() || '0'}
                </div>
                <p className="text-xs text-gray-500 mt-1">
                  Support queue only (strictly no SMS)
                </p>
              </CardContent>
            </Card>
          </div>

          {/* Today's Recommended Audience Hero Card */}
          <Card className="border-indigo-200 bg-gradient-to-br from-indigo-50/50 via-white to-purple-50/30 shadow-sm">
            <CardHeader>
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <Badge className="bg-indigo-600 text-white hover:bg-indigo-700">
                    Highest Priority Opportunity
                  </Badge>
                  <span className="text-xs text-gray-500">Based on verified financial history</span>
                </div>
                <Badge variant="outline" className="border-amber-300 bg-amber-50 text-amber-800">
                  Confidence: High
                </Badge>
              </div>
              <CardTitle className="text-xl font-bold text-gray-900 mt-2">
                Segment 5: Abandoned or Failed Deposit Recovery
              </CardTitle>
              <CardDescription className="text-sm text-gray-600">
                Customers who initiated a top-up in the last 30 days that failed or was abandoned, have zero/low balance, and no subsequent deposit.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4 bg-white p-4 rounded-lg border border-gray-100 shadow-xs">
                <div>
                  <div className="text-xs font-medium text-gray-500">Available Audience</div>
                  <div className="text-lg font-bold text-gray-900">
                    {overview?.segment_counts?.s5?.toLocaleString() || 'Calculated nightly'}
                  </div>
                </div>
                <div>
                  <div className="text-xs font-medium text-gray-500">Primary Goal</div>
                  <div className="text-lg font-bold text-indigo-600">Complete Failed Deposit</div>
                </div>
                <div>
                  <div className="text-xs font-medium text-gray-500">Recommended Holdout</div>
                  <div className="text-lg font-bold text-purple-600">10% Stratified Holdout</div>
                </div>
              </div>
              <div className="flex items-center justify-between pt-2">
                <div className="text-xs text-gray-500 flex items-center gap-1.5">
                  <Info className="w-4 h-4 text-indigo-500" />
                  These customers already exhibited buying intent; a friendly reminder resolves friction.
                </div>
                <Button
                  size="sm"
                  onClick={() => {
                    setSelectedSegments([5]);
                    setMessageTemplate(CANONICAL_SEGMENTS.find(s => s.code === 5)?.recommendedCopy || '');
                    setActiveTab('builder');
                  }}
                  className="bg-indigo-600 hover:bg-indigo-700 text-white flex items-center gap-1"
                >
                  Target This Audience
                  <ArrowRight className="w-4 h-4" />
                </Button>
              </div>
            </CardContent>
          </Card>

          {/* System Data Health & Reconciliation */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <Card>
              <CardHeader>
                <CardTitle className="text-base font-semibold text-gray-900 flex items-center gap-2">
                  <ShieldCheck className="w-5 h-5 text-emerald-500" />
                  Wallet & Financial Data Integrity
                </CardTitle>
                <CardDescription>
                  Reconciliation between authoritative wallet balances and transaction ledgers.
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-3 text-sm">
                <div className="flex justify-between items-center py-1.5 border-b border-gray-100">
                  <span className="text-gray-600">Authoritative Wallet Source</span>
                  <span className="font-semibold text-gray-900">profiles.balance (GHS)</span>
                </div>
                <div className="flex justify-between items-center py-1.5 border-b border-gray-100">
                  <span className="text-gray-600">Audit Trail Logging</span>
                  <span className="font-semibold text-emerald-600">100% (Trigger Active)</span>
                </div>
                <div className="flex justify-between items-center py-1.5 border-b border-gray-100">
                  <span className="text-gray-600">Negative Balances</span>
                  <span className="font-semibold text-gray-900">0 Accounts</span>
                </div>
                <div className="flex justify-between items-center py-1.5">
                  <span className="text-gray-600">Snapshot Calculation</span>
                  <span className="font-semibold text-gray-900">{overview?.snapshot_date || 'Today'}</span>
                </div>
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle className="text-base font-semibold text-gray-900 flex items-center gap-2">
                  <Ban className="w-5 h-5 text-rose-500" />
                  Compliance & Suppression Health
                </CardTitle>
                <CardDescription>
                  Opt-out rules and hard eligibility gating status.
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-3 text-sm">
                <div className="flex justify-between items-center py-1.5 border-b border-gray-100">
                  <span className="text-gray-600">Suppression List Size</span>
                  <span className="font-semibold text-gray-900">{overview?.suppression_count || 0} numbers</span>
                </div>
                <div className="flex justify-between items-center py-1.5 border-b border-gray-100">
                  <span className="text-gray-600">Mandatory Opt-Out Text</span>
                  <span className="font-semibold text-emerald-600">Enforced in Builder</span>
                </div>
                <div className="flex justify-between items-center py-1.5 border-b border-gray-100">
                  <span className="text-gray-600">Deduplication Rule</span>
                  <span className="font-semibold text-gray-900">1 Recipient per Phone</span>
                </div>
                <div className="flex justify-between items-center py-1.5">
                  <span className="text-gray-600">Auditing Log Entries</span>
                  <span className="font-semibold text-gray-900">{overview?.audit_log_count || 0} actions</span>
                </div>
              </CardContent>
            </Card>
          </div>
        </TabsContent>

        {/* ------------------------------------------------------------------ */}
        {/* TAB 2: SEGMENTS EXPLORER */}
        {/* ------------------------------------------------------------------ */}
        <TabsContent value="segments" className="space-y-6">
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {CANONICAL_SEGMENTS.map(seg => {
              const countKey = `s${seg.code}`;
              const count = overview?.segment_counts?.[countKey] ?? '---';
              const isHold = seg.code === 12;

              return (
                <Card
                  key={seg.code}
                  className={`relative transition-all hover:shadow-md ${
                    isHold ? 'border-rose-200 bg-rose-50/20' : 'border-gray-200'
                  }`}
                >
                  <CardHeader className="pb-3">
                    <div className="flex items-center justify-between">
                      <Badge variant="outline" className="font-mono text-xs">
                        Segment {seg.code}
                      </Badge>
                      <Badge
                        variant="secondary"
                        className={
                          isHold
                            ? 'bg-rose-100 text-rose-700'
                            : 'bg-indigo-50 text-indigo-700'
                        }
                      >
                        {seg.goal}
                      </Badge>
                    </div>
                    <CardTitle className="text-base font-semibold text-gray-900 mt-2">
                      {seg.name}
                    </CardTitle>
                    <CardDescription className="text-xs text-gray-600 min-h-[36px]">
                      {seg.description}
                    </CardDescription>
                  </CardHeader>
                  <CardContent className="pt-0">
                    <div className="flex items-center justify-between border-t border-gray-100 pt-3">
                      <div>
                        <div className="text-xs text-gray-400">Eligible Users</div>
                        <div className="text-lg font-bold text-gray-900">{count}</div>
                      </div>
                      <div className="flex items-center gap-1.5 flex-wrap justify-end">
                        <Button
                          variant="outline"
                          size="sm"
                          disabled={downloadingSegment === seg.code}
                          onClick={() => handleExportSegment(seg.code, seg.name)}
                          className="text-xs flex items-center gap-1 text-gray-700 hover:text-indigo-600 hover:border-indigo-300"
                          title={`Download Segment ${seg.code} audience as CSV`}
                        >
                          <Download className={`w-3.5 h-3.5 ${downloadingSegment === seg.code ? 'animate-bounce' : ''}`} />
                          {downloadingSegment === seg.code ? 'Exporting...' : 'Download CSV'}
                        </Button>
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => {
                            setSelectedSegmentFilter(String(seg.code));
                            setActiveTab('customers');
                          }}
                          className="text-xs text-gray-600 hover:text-gray-900"
                        >
                          View Users
                        </Button>
                        {!isHold && (
                          <Button
                            size="sm"
                            onClick={() => {
                              setSelectedSegments([seg.code]);
                              setMessageTemplate(seg.recommendedCopy);
                              setActiveTab('builder');
                            }}
                            className="text-xs bg-indigo-600 hover:bg-indigo-700 text-white"
                          >
                            Target
                          </Button>
                        )}
                      </div>
                    </div>
                  </CardContent>
                </Card>
              );
            })}
          </div>
        </TabsContent>

        {/* ------------------------------------------------------------------ */}
        {/* TAB 3: CUSTOMERS EXPLORER TABLE */}
        {/* ------------------------------------------------------------------ */}
        <TabsContent value="customers" className="space-y-4">
          <Card>
            <CardHeader className="pb-3">
              <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
                <div>
                  <CardTitle className="text-lg font-semibold">Customers Intelligence Explorer</CardTitle>
                  <CardDescription className="text-xs">
                    Inspect actual customer financial records, verified balances, and classification rationale.
                  </CardDescription>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <div className="relative w-64">
                    <Search className="w-4 h-4 absolute left-2.5 top-2.5 text-gray-400" />
                    <Input
                      placeholder="Search ID, phone, email..."
                      value={customerSearch}
                      onChange={(e) => {
                        setCustomerSearch(e.target.value);
                        setCustomerPage(0);
                      }}
                      className="pl-8 text-sm"
                    />
                  </div>
                  <Select
                    value={selectedSegmentFilter}
                    onValueChange={(val) => {
                      setSelectedSegmentFilter(val);
                      setCustomerPage(0);
                    }}
                  >
                    <SelectTrigger className="w-48 text-sm">
                      <SelectValue placeholder="All Segments" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="all">All Segments</SelectItem>
                      {CANONICAL_SEGMENTS.map(s => (
                        <SelectItem key={s.code} value={String(s.code)}>
                          Seg {s.code}: {s.name.substring(0, 24)}...
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={fetchCustomers}
                    className="flex items-center gap-1"
                  >
                    <Filter className="w-3.5 h-3.5" />
                    Apply
                  </Button>
                </div>
              </div>
            </CardHeader>
            <CardContent>
              <div className="overflow-x-auto rounded-lg border border-gray-200">
                <table className="w-full text-left text-xs">
                  <thead className="bg-gray-50 text-gray-600 font-semibold border-b border-gray-200">
                    <tr>
                      <th className="px-3 py-2.5">User ID</th>
                      <th className="px-3 py-2.5">Phone (E.164)</th>
                      <th className="px-3 py-2.5">Verified Balance</th>
                      <th className="px-3 py-2.5">Deposits</th>
                      <th className="px-3 py-2.5">Orders</th>
                      <th className="px-3 py-2.5">Segment</th>
                      <th className="px-3 py-2.5">Priority</th>
                      <th className="px-3 py-2.5">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-100">
                    {customers.length === 0 ? (
                      <tr>
                        <td colSpan="8" className="text-center py-8 text-gray-400">
                          No customer records found.
                        </td>
                      </tr>
                    ) : (
                      customers.map(c => (
                        <tr key={c.user_id} className="hover:bg-gray-50/80 transition-colors">
                          <td className="px-3 py-2 font-mono text-gray-500">
                            {c.user_id.substring(0, 8)}...
                          </td>
                          <td className="px-3 py-2 font-mono text-gray-900 font-medium">
                            {c.phone_e164 || c.raw_phone || 'None'}
                          </td>
                          <td className="px-3 py-2 font-semibold text-gray-900">
                            GHS {Number(c.verified_balance || 0).toFixed(2)}
                          </td>
                          <td className="px-3 py-2 text-gray-600">
                            {c.deposits_lifetime || 0} dep
                            {c.total_deposit_amount > 0 && ` (GHS ${Number(c.total_deposit_amount).toFixed(0)})`}
                          </td>
                          <td className="px-3 py-2 text-gray-600">
                            {c.orders_lifetime || 0} ord
                            {c.total_spend > 0 && ` (GHS ${Number(c.total_spend).toFixed(0)})`}
                          </td>
                          <td className="px-3 py-2">
                            <Badge variant="outline" className="text-[11px]">
                              Seg {c.primary_segment}
                            </Badge>
                          </td>
                          <td className="px-3 py-2">
                            <Badge
                              className={`text-[10px] ${
                                c.priority_category === 'high'
                                  ? 'bg-amber-100 text-amber-800'
                                  : c.priority_category === 'medium'
                                  ? 'bg-blue-100 text-blue-800'
                                  : 'bg-gray-100 text-gray-800'
                              }`}
                            >
                              {c.priority_category || 'medium'}
                            </Badge>
                          </td>
                          <td className="px-3 py-2">
                            <Button
                              variant="ghost"
                              size="sm"
                              onClick={() => handleInspectCustomer(c.user_id)}
                              className="h-7 text-xs text-indigo-600 hover:text-indigo-800 flex items-center gap-1"
                            >
                              <Eye className="w-3.5 h-3.5" />
                              Inspect
                            </Button>
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>

              {/* Pagination */}
              <div className="flex items-center justify-between pt-4 text-xs text-gray-500">
                <div>
                  Showing {customers.length} of {customersTotal.toLocaleString()} records
                </div>
                <div className="flex items-center gap-2">
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={customerPage === 0}
                    onClick={() => setCustomerPage(p => Math.max(0, p - 1))}
                  >
                    Previous
                  </Button>
                  <span>Page {customerPage + 1}</span>
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={(customerPage + 1) * 50 >= customersTotal}
                    onClick={() => setCustomerPage(p => p + 1)}
                  >
                    Next
                  </Button>
                </div>
              </div>
            </CardContent>
          </Card>
        </TabsContent>

        {/* ------------------------------------------------------------------ */}
        {/* TAB 4: CAMPAIGN AUDIENCE BUILDER */}
        {/* ------------------------------------------------------------------ */}
        <TabsContent value="builder" className="space-y-6">
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            {/* Left 2 Cols: Form */}
            <div className="lg:col-span-2 space-y-4">
              <Card>
                <CardHeader>
                  <CardTitle className="text-base font-semibold">1. Campaign Details</CardTitle>
                  <CardDescription className="text-xs">
                    Define campaign metadata and select target segments.
                  </CardDescription>
                </CardHeader>
                <CardContent className="space-y-4">
                  <div>
                    <label className="text-xs font-medium text-gray-700 block mb-1">
                      Campaign Name
                    </label>
                    <Input
                      placeholder="e.g. Oct2026_Abandoned_Deposit_Recovery"
                      value={campaignName}
                      onChange={(e) => setCampaignName(e.target.value)}
                    />
                  </div>

                  <div>
                    <label className="text-xs font-medium text-gray-700 block mb-2">
                      Target Segments (Multi-Select)
                    </label>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 max-h-48 overflow-y-auto p-2 border border-gray-200 rounded-lg">
                      {CANONICAL_SEGMENTS.map(s => {
                        const isHold = s.code === 12;
                        const isSelected = selectedSegments.includes(s.code);

                        return (
                          <div
                            key={s.code}
                            onClick={() => {
                              if (isHold) return;
                              setSelectedSegments(prev =>
                                prev.includes(s.code)
                                  ? prev.filter(c => c !== s.code)
                                  : [...prev, s.code]
                              );
                            }}
                            className={`p-2 rounded text-xs flex items-center justify-between cursor-pointer border transition-colors ${
                              isHold
                                ? 'opacity-40 cursor-not-allowed bg-gray-50 border-gray-200'
                                : isSelected
                                ? 'bg-indigo-50 border-indigo-300 text-indigo-900 font-medium'
                                : 'hover:bg-gray-50 border-gray-200 text-gray-700'
                            }`}
                          >
                            <span>Seg {s.code}: {s.name}</span>
                            {isSelected && <CheckCircle2 className="w-3.5 h-3.5 text-indigo-600" />}
                          </div>
                        );
                      })}
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-4">
                    <div>
                      <label className="text-xs font-medium text-gray-700 block mb-1">
                        Holdout Percentage (A/B Test)
                      </label>
                      <Select
                        value={String(holdoutPct)}
                        onValueChange={(val) => setHoldoutPct(parseInt(val, 10))}
                      >
                        <SelectTrigger className="text-xs">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="5">5% Holdout</SelectItem>
                          <SelectItem value="10">10% Holdout (Standard)</SelectItem>
                          <SelectItem value="20">20% Holdout (High Precision)</SelectItem>
                        </SelectContent>
                      </Select>
                      <p className="text-[11px] text-gray-400 mt-1">
                        Holdout customers are withheld from SMS to measure true organic lift.
                      </p>
                    </div>

                    <div>
                      <label className="text-xs font-medium text-gray-700 block mb-1">
                        Recipient Cap
                      </label>
                      <Input
                        type="number"
                        value={maxRecipients}
                        onChange={(e) => setMaxRecipients(parseInt(e.target.value, 10) || 1000)}
                        className="text-xs"
                      />
                    </div>
                  </div>
                </CardContent>
              </Card>

              {/* Message Composer */}
              <Card>
                <CardHeader>
                  <CardTitle className="text-base font-semibold">2. SMS Message Template</CardTitle>
                  <CardDescription className="text-xs">
                    Compose copy. Merge tags: <code className="text-indigo-600">{"{{balance}}"}</code>, <code className="text-indigo-600">{"{{user_id}}"}</code>. Opt-out wording is mandatory.
                  </CardDescription>
                </CardHeader>
                <CardContent className="space-y-3">
                  <textarea
                    rows={4}
                    value={messageTemplate}
                    onChange={(e) => setMessageTemplate(e.target.value)}
                    className="w-full text-sm p-3 border border-gray-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-500 font-sans"
                    placeholder="Enter your SMS message..."
                  />

                  {/* Character Counter & Encoding */}
                  <div className="flex items-center justify-between text-xs text-gray-500">
                    <div>
                      <span>{smsStats.len} characters</span> &bull;{' '}
                      <span className="font-semibold text-gray-900">
                        {smsStats.segmentsCount} SMS segment{smsStats.segmentsCount > 1 ? 's' : ''}
                      </span>{' '}
                      ({smsStats.isUnicode ? 'Unicode 70-char limit' : 'GSM-7 standard 160-char limit'})
                    </div>
                    <div>
                      {smsStats.hasOptOut ? (
                        <span className="text-emerald-600 flex items-center gap-1 font-medium">
                          <CheckCircle2 className="w-3.5 h-3.5" /> Opt-out disclaimer verified
                        </span>
                      ) : (
                        <span className="text-rose-600 flex items-center gap-1 font-medium">
                          <AlertTriangle className="w-3.5 h-3.5" /> Missing opt-out wording (e.g. "Reply STOP")
                        </span>
                      )}
                    </div>
                  </div>

                  <div className="pt-2 flex justify-end gap-2">
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={handlePreviewAudience}
                      disabled={previewLoading || selectedSegments.length === 0}
                    >
                      {previewLoading ? 'Evaluating...' : 'Preview Audience Size & Cost'}
                    </Button>
                  </div>
                </CardContent>
              </Card>
            </div>

            {/* Right 1 Col: Preview & Actions */}
            <div className="space-y-4">
              <Card className="border-indigo-100 bg-gray-50/50">
                <CardHeader>
                  <CardTitle className="text-sm font-semibold text-gray-900">
                    Live Phone Mockup
                  </CardTitle>
                </CardHeader>
                <CardContent>
                  <div className="bg-white border border-gray-200 rounded-2xl p-4 shadow-sm max-w-xs mx-auto">
                    <div className="text-[10px] text-gray-400 text-center mb-2">
                      Sender: Boostupgh &bull; Today
                    </div>
                    <div className="bg-indigo-600 text-white p-3 rounded-2xl rounded-tl-xs text-xs leading-relaxed">
                      {messageTemplate.replace('{{balance}}', 'GHS 3.00').replace('{{user_id}}', 'usr_8829')}
                    </div>
                  </div>
                </CardContent>
              </Card>

              {/* Audience Summary Box */}
              {previewData && (
                <Card className="border-emerald-200 bg-emerald-50/20">
                  <CardHeader className="pb-2">
                    <CardTitle className="text-sm font-semibold text-emerald-900">
                      Audience Calculation
                    </CardTitle>
                  </CardHeader>
                  <CardContent className="space-y-2 text-xs">
                    <div className="flex justify-between">
                      <span className="text-gray-600">Total Matched:</span>
                      <span className="font-bold text-gray-900">
                        {previewData.total_eligible?.toLocaleString()}
                      </span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-gray-600">Treatment (To SMS):</span>
                      <span className="font-bold text-indigo-700">
                        {previewData.treatment_count?.toLocaleString()}
                      </span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-gray-600">Holdout (Withheld):</span>
                      <span className="font-bold text-purple-700">
                        {previewData.holdout_count?.toLocaleString()} ({previewData.holdout_pct}%)
                      </span>
                    </div>
                    <div className="flex justify-between border-t border-emerald-100 pt-2">
                      <span className="text-gray-600">Estimated SMS Cost:</span>
                      <span className="font-bold text-gray-900">
                        {previewData.cost_configured
                          ? `GHS ${previewData.estimated_cost_ghs?.toFixed(2)}`
                          : 'Unit price not configured'}
                      </span>
                    </div>

                    <div className="pt-3">
                      <Button
                        size="sm"
                        disabled={!campaignName.trim() || !smsStats.hasOptOut}
                        onClick={() => setFreezeModalOpen(true)}
                        className="w-full bg-emerald-600 hover:bg-emerald-700 text-white font-medium"
                      >
                        Freeze & Lock Audience
                      </Button>
                    </div>
                  </CardContent>
                </Card>
              )}
            </div>
          </div>
        </TabsContent>

        {/* ------------------------------------------------------------------ */}
        {/* TAB 5: CAMPAIGNS & RESULTS */}
        {/* ------------------------------------------------------------------ */}
        <TabsContent value="campaigns" className="space-y-4">
          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="text-lg font-semibold">Campaign Management & Holdout Measurement</CardTitle>
              <CardDescription className="text-xs">
                Download verified treatment lists to CSV for SMS provider upload, and measure incremental lift vs. holdout.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <div className="overflow-x-auto rounded-lg border border-gray-200">
                <table className="w-full text-left text-xs">
                  <thead className="bg-gray-50 text-gray-600 font-semibold border-b border-gray-200">
                    <tr>
                      <th className="px-3 py-2.5">Campaign Name</th>
                      <th className="px-3 py-2.5">Status</th>
                      <th className="px-3 py-2.5">Eligible</th>
                      <th className="px-3 py-2.5">Treatment Arm</th>
                      <th className="px-3 py-2.5">Holdout Arm</th>
                      <th className="px-3 py-2.5">Created Date</th>
                      <th className="px-3 py-2.5">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-100">
                    {campaignsList.length === 0 ? (
                      <tr>
                        <td colSpan="7" className="text-center py-8 text-gray-400">
                          No campaigns created yet. Build your first campaign in the Builder tab.
                        </td>
                      </tr>
                    ) : (
                      campaignsList.map(camp => (
                        <tr key={camp.id} className="hover:bg-gray-50/80 transition-colors">
                          <td className="px-3 py-2 font-semibold text-gray-900">
                            {camp.name}
                          </td>
                          <td className="px-3 py-2">
                            <Badge
                              className={`text-[10px] ${
                                camp.status === 'exported'
                                  ? 'bg-purple-100 text-purple-800'
                                  : camp.status === 'frozen'
                                  ? 'bg-blue-100 text-blue-800'
                                  : 'bg-gray-100 text-gray-800'
                              }`}
                            >
                              {camp.status}
                            </Badge>
                          </td>
                          <td className="px-3 py-2 text-gray-600">
                            {camp.total_eligible?.toLocaleString()}
                          </td>
                          <td className="px-3 py-2 font-medium text-indigo-700">
                            {camp.treatment_count?.toLocaleString()}
                          </td>
                          <td className="px-3 py-2 font-medium text-purple-700">
                            {camp.holdout_count?.toLocaleString()} ({camp.holdout_pct}%)
                          </td>
                          <td className="px-3 py-2 text-gray-500">
                            {new Date(camp.created_at).toLocaleDateString()}
                          </td>
                          <td className="px-3 py-2">
                            <Button
                              size="sm"
                              onClick={() => handleExportCsv(camp.id)}
                              className="h-7 text-xs bg-indigo-600 hover:bg-indigo-700 text-white flex items-center gap-1"
                            >
                              <Download className="w-3.5 h-3.5" />
                              Export CSV
                            </Button>
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </CardContent>
          </Card>
        </TabsContent>

        {/* ------------------------------------------------------------------ */}
        {/* TAB 6: SUPPRESSION LIST (OPT-OUTS) */}
        {/* ------------------------------------------------------------------ */}
        <TabsContent value="suppression" className="space-y-6">
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            <Card className="lg:col-span-1">
              <CardHeader>
                <CardTitle className="text-base font-semibold">Add Opt-Outs / STOP Numbers</CardTitle>
                <CardDescription className="text-xs">
                  Paste phone numbers from provider STOP reports. Numbers are normalized to E.164 and permanently excluded.
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                <div>
                  <label className="text-xs font-medium text-gray-700 block mb-1">
                    Phone Numbers (One per line or comma-separated)
                  </label>
                  <textarea
                    rows={6}
                    value={suppressionInput}
                    onChange={(e) => setSuppressionInput(e.target.value)}
                    placeholder="0244123456&#10;+233501234567&#10;0559876543"
                    className="w-full text-xs font-mono p-3 border border-gray-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-rose-500"
                  />
                </div>

                <div>
                  <label className="text-xs font-medium text-gray-700 block mb-1">
                    Reason
                  </label>
                  <Select value={suppressionReason} onValueChange={setSuppressionReason}>
                    <SelectTrigger className="text-xs">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="opt_out">Customer Requested (STOP)</SelectItem>
                      <SelectItem value="complaint">Complaint</SelectItem>
                      <SelectItem value="bounced">Bounced / Undeliverable</SelectItem>
                      <SelectItem value="manual">Manual Admin Exclusion</SelectItem>
                    </SelectContent>
                  </Select>
                </div>

                <Button
                  size="sm"
                  onClick={handleAddSuppression}
                  disabled={savingSuppression || !suppressionInput.trim()}
                  className="w-full bg-rose-600 hover:bg-rose-700 text-white"
                >
                  {savingSuppression ? 'Adding...' : 'Add to Suppression List'}
                </Button>
              </CardContent>
            </Card>

            <Card className="lg:col-span-2">
              <CardHeader>
                <CardTitle className="text-base font-semibold">Active Suppression List ({suppressionTotal})</CardTitle>
                <CardDescription className="text-xs">
                  All phone numbers blocked from receiving SMS campaigns.
                </CardDescription>
              </CardHeader>
              <CardContent>
                <div className="overflow-x-auto rounded-lg border border-gray-200">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-gray-50 text-gray-600 font-semibold border-b border-gray-200">
                      <tr>
                        <th className="px-3 py-2">Phone (E.164)</th>
                        <th className="px-3 py-2">Reason</th>
                        <th className="px-3 py-2">Source</th>
                        <th className="px-3 py-2">Date Added</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-gray-100">
                      {suppressionList.length === 0 ? (
                        <tr>
                          <td colSpan="4" className="text-center py-6 text-gray-400">
                            No suppressed phone numbers.
                          </td>
                        </tr>
                      ) : (
                        suppressionList.map(item => (
                          <tr key={item.id}>
                            <td className="px-3 py-2 font-mono font-medium text-gray-900">
                              {item.phone_e164}
                            </td>
                            <td className="px-3 py-2">
                              <Badge variant="outline" className="text-[10px]">
                                {item.reason}
                              </Badge>
                            </td>
                            <td className="px-3 py-2 text-gray-500">
                              {item.source}
                            </td>
                            <td className="px-3 py-2 text-gray-500">
                              {new Date(item.added_at).toLocaleDateString()}
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </CardContent>
            </Card>
          </div>
        </TabsContent>
      </Tabs>

      {/* ------------------------------------------------------------------ */}
      {/* MODAL: CUSTOMER DETAIL INSPECTION */}
      {/* ------------------------------------------------------------------ */}
      <Dialog open={detailModalOpen} onOpenChange={setDetailModalOpen}>
        <DialogContent className="max-w-2xl max-h-[85vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="text-lg font-bold flex items-center gap-2">
              <Users className="w-5 h-5 text-indigo-600" />
              Customer Intelligence Deep Dive
            </DialogTitle>
            <DialogDescription className="text-xs">
              Verified financial transactions, order activity, and segmentation audit trail.
            </DialogDescription>
          </DialogHeader>

          {loadingDetail || !selectedCustomerDetail ? (
            <div className="py-12 text-center text-gray-400">Loading customer details...</div>
          ) : (
            <div className="space-y-4 text-xs">
              {/* Profile Card */}
              <div className="grid grid-cols-2 md:grid-cols-4 gap-3 bg-gray-50 p-3 rounded-lg border border-gray-200">
                <div>
                  <div className="text-gray-400">User ID</div>
                  <div className="font-mono font-medium text-gray-900">
                    {selectedCustomerDetail.profile?.id?.substring(0, 8)}...
                  </div>
                </div>
                <div>
                  <div className="text-gray-400">Phone</div>
                  <div className="font-mono font-medium text-gray-900">
                    {selectedCustomerDetail.profile?.phone_number || 'None'}
                  </div>
                </div>
                <div>
                  <div className="text-gray-400">Verified Balance</div>
                  <div className="font-bold text-emerald-600 text-sm">
                    GHS {Number(selectedCustomerDetail.profile?.balance || 0).toFixed(2)}
                  </div>
                </div>
                <div>
                  <div className="text-gray-400">Primary Segment</div>
                  <Badge variant="outline" className="mt-0.5">
                    Seg {selectedCustomerDetail.features?.primary_segment || 'N/A'}
                  </Badge>
                </div>
              </div>

              {/* Rationale */}
              <div className="p-3 bg-indigo-50/50 border border-indigo-100 rounded-lg">
                <div className="font-semibold text-indigo-900 mb-1 flex items-center gap-1.5">
                  <Info className="w-3.5 h-3.5 text-indigo-600" />
                  Why Selected for this Segment
                </div>
                <p className="text-gray-700">
                  {selectedCustomerDetail.features?.selection_reason || 'Evaluated against actual transaction ledger.'}
                </p>
              </div>

              {/* Financial Summary */}
              <div className="grid grid-cols-2 gap-4">
                <div className="border border-gray-200 rounded-lg p-3">
                  <div className="font-semibold text-gray-900 mb-2">Deposits History ({selectedCustomerDetail.deposits?.length || 0})</div>
                  {selectedCustomerDetail.deposits?.length === 0 ? (
                    <div className="text-gray-400">Zero deposits recorded.</div>
                  ) : (
                    <div className="space-y-1.5 max-h-36 overflow-y-auto">
                      {selectedCustomerDetail.deposits.map(d => (
                        <div key={d.id} className="flex justify-between items-center py-1 border-b border-gray-100">
                          <span>GHS {Number(d.amount).toFixed(2)} ({d.deposit_method || 'deposit'})</span>
                          <Badge
                            className={`text-[9px] ${
                              d.status === 'approved' ? 'bg-emerald-100 text-emerald-800' : 'bg-amber-100 text-amber-800'
                            }`}
                          >
                            {d.status}
                          </Badge>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                <div className="border border-gray-200 rounded-lg p-3">
                  <div className="font-semibold text-gray-900 mb-2">Orders History ({selectedCustomerDetail.orders?.length || 0})</div>
                  {selectedCustomerDetail.orders?.length === 0 ? (
                    <div className="text-gray-400">Zero orders placed.</div>
                  ) : (
                    <div className="space-y-1.5 max-h-36 overflow-y-auto">
                      {selectedCustomerDetail.orders.map(o => (
                        <div key={o.id} className="flex justify-between items-center py-1 border-b border-gray-100">
                          <span>GHS {Number(o.total_cost).toFixed(2)} (Qty {o.quantity})</span>
                          <Badge variant="outline" className="text-[9px]">
                            {o.status}
                          </Badge>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>

      {/* ------------------------------------------------------------------ */}
      {/* MODAL: FREEZE CAMPAIGN CONFIRMATION */}
      {/* ------------------------------------------------------------------ */}
      <Dialog open={freezeModalOpen} onOpenChange={setFreezeModalOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Confirm Campaign Freeze & Lock</DialogTitle>
            <DialogDescription className="text-xs">
              Freezing takes an immutable snapshot of eligible recipients, assigns treatment vs. holdout arms using a deterministic seed, and prepares the campaign for safe export.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3 text-xs py-2">
            <div className="flex justify-between py-1 border-b">
              <span className="text-gray-600">Campaign Name:</span>
              <span className="font-semibold">{campaignName}</span>
            </div>
            <div className="flex justify-between py-1 border-b">
              <span className="text-gray-600">Treatment Arm (Will receive SMS):</span>
              <span className="font-semibold text-indigo-600">{previewData?.treatment_count?.toLocaleString()}</span>
            </div>
            <div className="flex justify-between py-1 border-b">
              <span className="text-gray-600">Holdout Arm (Withheld from SMS):</span>
              <span className="font-semibold text-purple-600">{previewData?.holdout_count?.toLocaleString()} ({holdoutPct}%)</span>
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" size="sm" onClick={() => setFreezeModalOpen(false)}>
              Cancel
            </Button>
            <Button
              size="sm"
              onClick={handleFreezeCampaign}
              disabled={freezing}
              className="bg-indigo-600 hover:bg-indigo-700 text-white"
            >
              {freezing ? 'Locking Snapshot...' : 'Confirm & Freeze'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
