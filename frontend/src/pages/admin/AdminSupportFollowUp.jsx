import React, { useState, useEffect, useMemo, useCallback } from 'react';
import {
  Copy,
  Send,
  CheckCircle2,
  XCircle,
  RefreshCw,
  FolderPlus,
  SlidersHorizontal,
  Clock,
  AlertTriangle,
  Eye,
  EyeOff,
  Loader2,
  Layers,
} from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from '@/components/ui/dialog';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { formatDistanceToNow } from 'date-fns';

const DEFAULT_TABS = [
  { key: 'speed_up', label: 'Speed Up' },
  { key: 'cancel', label: 'Cancel' },
  { key: 'refill', label: 'Refill' },
  { key: 'needs_review', label: 'Needs Review' },
];

const SPECIAL_VIEWS = [
  { key: '__deposits__', label: 'Deposits' },
  { key: '__no_order__', label: 'No-Order / Review' },
  { key: '__history__', label: 'Completed History' },
];

export default function AdminSupportFollowUp() {
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [providers, setProviders] = useState([]);
  const [followups, setFollowups] = useState([]);
  const [customTabs, setCustomTabs] = useState([]);
  const [services, setServices] = useState([]);

  const [selectedView, setSelectedView] = useState(null); // provider slug or special view key
  const [activeTab, setActiveTab] = useState('speed_up'); // default tab key or custom tab id
  const [selectedIds, setSelectedIds] = useState(new Set());

  // Modals
  const [rejectItem, setRejectItem] = useState(null);
  const [rejectReason, setRejectReason] = useState('');
  const [tabsModalOpen, setTabsModalOpen] = useState(false);
  const [newTabName, setNewTabName] = useState('');
  const [refillModalOpen, setRefillModalOpen] = useState(false);
  const [serviceSearch, setServiceSearch] = useState('');

  const apiCall = useCallback(async (method = 'GET', body = null) => {
    const { data: { session } } = await supabase.auth.getSession();
    const res = await fetch('/api/admin/support-followups', {
      method,
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${session?.access_token || ''}`,
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Request failed');
    return data;
  }, []);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const data = await apiCall('GET');
      setProviders(data.providers || []);
      setFollowups(data.followups || []);
      setCustomTabs(data.customTabs || []);
      setServices(data.services || []);
      setSelectedView((prev) => {
        if (prev) return prev;
        const withPending = (data.providers || []).find((p) => p.pendingCount > 0);
        return withPending?.slug || data.providers?.[0]?.slug || '__deposits__';
      });
    } catch (err) {
      toast.error(err.message || 'Failed to load follow-ups');
    } finally {
      setLoading(false);
    }
  }, [apiCall]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  // Clear selection when switching view/tab
  useEffect(() => {
    setSelectedIds(new Set());
  }, [selectedView, activeTab]);

  const visibleCustomTabs = useMemo(
    () => customTabs.filter((t) => !t.is_hidden),
    [customTabs]
  );

  const depositsPendingCount = useMemo(
    () => followups.filter((f) => f.complaint_type === 'deposit' && f.status === 'Pending').length,
    [followups]
  );

  const noOrderPendingCount = useMemo(
    () => followups.filter((f) => !f.provider_slug && f.complaint_type !== 'deposit' && f.status === 'Pending').length,
    [followups]
  );

  // Filter rows for current view + tab
  const visibleRows = useMemo(() => {
    if (selectedView === '__history__') {
      return followups.filter((f) => ['Completed', 'Cancelled', 'Rejected'].includes(f.status));
    }
    if (selectedView === '__deposits__') {
      return followups.filter((f) => f.complaint_type === 'deposit' && ['Pending', 'Sent'].includes(f.status));
    }
    if (selectedView === '__no_order__') {
      return followups.filter(
        (f) => !f.provider_slug && f.complaint_type !== 'deposit' && ['Pending', 'Sent'].includes(f.status)
      );
    }

    // Provider view
    const providerRows = followups.filter(
      (f) => f.provider_slug === selectedView && ['Pending', 'Sent'].includes(f.status)
    );

    const isCustomTab = customTabs.some((t) => t.id === activeTab);
    if (isCustomTab) {
      return providerRows.filter((f) => f.custom_tab_id === activeTab);
    }
    return providerRows.filter((f) => !f.custom_tab_id && f.complaint_type === activeTab);
  }, [followups, selectedView, activeTab, customTabs]);

  const getTabCount = (tabKey) => {
    const providerRows = followups.filter(
      (f) => f.provider_slug === selectedView && f.status === 'Pending'
    );
    const isCustom = customTabs.some((t) => t.id === tabKey);
    if (isCustom) return providerRows.filter((f) => f.custom_tab_id === tabKey).length;
    return providerRows.filter((f) => !f.custom_tab_id && f.complaint_type === tabKey).length;
  };

  const toggleSelect = (id) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const toggleSelectAll = () => {
    if (selectedIds.size === visibleRows.length && visibleRows.length > 0) {
      setSelectedIds(new Set());
    } else {
      setSelectedIds(new Set(visibleRows.map((r) => r.id)));
    }
  };

  const handleCopySelectedIds = () => {
    const chosen = visibleRows.filter((r) => selectedIds.has(r.id));
    const ids = chosen.map((r) => r.provider_order_id || r.order_id).filter(Boolean);
    if (ids.length === 0) {
      toast.error('Select at least one order with an ID');
      return;
    }
    navigator.clipboard.writeText(ids.join(', '));
    toast.success(`Copied ${ids.length} order ID(s) separated by comma`);
  };

  const runAction = async (payload, successMsg) => {
    setBusy(true);
    try {
      await apiCall('POST', payload);
      toast.success(successMsg);
      setSelectedIds(new Set());
      await loadData();
    } catch (err) {
      toast.error(err.message || 'Action failed');
    } finally {
      setBusy(false);
    }
  };

  const getAgeBadge = (createdAt, status) => {
    if (!['Pending', 'Sent'].includes(status)) return null;
    const hours = (Date.now() - new Date(createdAt).getTime()) / (1000 * 60 * 60);
    if (hours >= 24) {
      return (
        <Badge className="bg-red-100 text-red-700 border-red-200 text-[10px] gap-1">
          <AlertTriangle className="h-3 w-3" /> {Math.floor(hours)}h old
        </Badge>
      );
    }
    if (hours >= 6) {
      return (
        <Badge className="bg-amber-100 text-amber-800 border-amber-200 text-[10px] gap-1">
          <Clock className="h-3 w-3" /> {Math.floor(hours)}h old
        </Badge>
      );
    }
    return null;
  };

  const filteredServices = useMemo(() => {
    const q = serviceSearch.trim().toLowerCase();
    if (!q) return services.slice(0, 40);
    return services.filter((s) => (s.name || '').toLowerCase().includes(q)).slice(0, 40);
  }, [services, serviceSearch]);

  const isProviderView = !SPECIAL_VIEWS.some((v) => v.key === selectedView);

  return (
    <div className="space-y-4">
      {/* Top Toolbar */}
      <div className="admin-bento-card bg-white p-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold text-slate-900">Support Follow-Up Queue</h2>
          <p className="text-xs text-slate-500">
            Orders grouped strictly by provider. Copy comma-separated IDs and mark sent to auto-notify users.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button variant="outline" size="sm" onClick={() => setRefillModalOpen(true)} className="gap-1.5">
            <SlidersHorizontal className="h-4 w-4" />
            Refill Overrides
          </Button>
          <Button variant="outline" size="sm" onClick={() => setTabsModalOpen(true)} className="gap-1.5">
            <FolderPlus className="h-4 w-4" />
            Manage Tabs
          </Button>
          <Button variant="outline" size="sm" onClick={loadData} disabled={loading} className="gap-1.5">
            <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </Button>
        </div>
      </div>

      {/* Main Layout: Provider List + Queue Table */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        {/* Left: Providers & Special Lists */}
        <div className="lg:col-span-3 admin-bento-card bg-white p-3 space-y-1.5 h-fit">
          <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400 px-2 pt-1">
            Active Providers
          </p>
          {providers.map((p) => (
            <button
              key={p.slug}
              type="button"
              onClick={() => setSelectedView(p.slug)}
              className={`w-full flex items-center justify-between px-3 py-2 rounded-lg text-sm transition-colors ${
                selectedView === p.slug
                  ? 'bg-indigo-50 text-indigo-700 font-semibold'
                  : 'text-slate-700 hover:bg-slate-50'
              }`}
            >
              <span className="truncate">{p.label}</span>
              {p.pendingCount > 0 && (
                <Badge className="bg-indigo-600 text-white text-[11px] h-5 px-2">{p.pendingCount}</Badge>
              )}
            </button>
          ))}

          <div className="border-t border-slate-100 my-2 pt-2 space-y-1">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400 px-2">
              Other Queues
            </p>
            <button
              type="button"
              onClick={() => setSelectedView('__deposits__')}
              className={`w-full flex items-center justify-between px-3 py-2 rounded-lg text-sm ${
                selectedView === '__deposits__'
                  ? 'bg-indigo-50 text-indigo-700 font-semibold'
                  : 'text-slate-700 hover:bg-slate-50'
              }`}
            >
              <span>Deposits</span>
              {depositsPendingCount > 0 && (
                <Badge className="bg-amber-500 text-white text-[11px] h-5 px-2">{depositsPendingCount}</Badge>
              )}
            </button>
            <button
              type="button"
              onClick={() => setSelectedView('__no_order__')}
              className={`w-full flex items-center justify-between px-3 py-2 rounded-lg text-sm ${
                selectedView === '__no_order__'
                  ? 'bg-indigo-50 text-indigo-700 font-semibold'
                  : 'text-slate-700 hover:bg-slate-50'
              }`}
            >
              <span>No-Order / Review</span>
              {noOrderPendingCount > 0 && (
                <Badge className="bg-red-500 text-white text-[11px] h-5 px-2">{noOrderPendingCount}</Badge>
              )}
            </button>
            <button
              type="button"
              onClick={() => setSelectedView('__history__')}
              className={`w-full flex items-center justify-between px-3 py-2 rounded-lg text-sm ${
                selectedView === '__history__'
                  ? 'bg-indigo-50 text-indigo-700 font-semibold'
                  : 'text-slate-700 hover:bg-slate-50'
              }`}
            >
              <span>Completed History</span>
            </button>
          </div>
        </div>

        {/* Right: Tabs + Bulk Actions + Rows */}
        <div className="lg:col-span-9 admin-bento-card bg-white p-4 space-y-4">
          {/* Tabs (for Provider views) */}
          {isProviderView && (
            <div className="flex flex-wrap items-center gap-2 border-b border-slate-100 pb-3">
              {DEFAULT_TABS.map((t) => {
                const count = getTabCount(t.key);
                return (
                  <button
                    key={t.key}
                    type="button"
                    onClick={() => setActiveTab(t.key)}
                    className={`px-3 py-1.5 rounded-lg text-xs font-medium flex items-center gap-1.5 transition-colors ${
                      activeTab === t.key
                        ? 'bg-indigo-600 text-white'
                        : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                    }`}
                  >
                    <span>{t.label}</span>
                    {count > 0 && (
                      <span
                        className={`px-1.5 py-0.2 rounded-full text-[10px] ${
                          activeTab === t.key ? 'bg-white/20 text-white' : 'bg-indigo-100 text-indigo-700'
                        }`}
                      >
                        {count}
                      </span>
                    )}
                  </button>
                );
              })}
              {visibleCustomTabs.map((ct) => {
                const count = getTabCount(ct.id);
                return (
                  <button
                    key={ct.id}
                    type="button"
                    onClick={() => setActiveTab(ct.id)}
                    className={`px-3 py-1.5 rounded-lg text-xs font-medium flex items-center gap-1.5 transition-colors ${
                      activeTab === ct.id
                        ? 'bg-purple-600 text-white'
                        : 'bg-purple-50 text-purple-700 hover:bg-purple-100'
                    }`}
                  >
                    <Layers className="h-3 w-3" />
                    <span>{ct.name}</span>
                    {count > 0 && (
                      <span className="px-1.5 rounded-full text-[10px] bg-white/20">{count}</span>
                    )}
                  </button>
                );
              })}
            </div>
          )}

          {/* Bulk Action Bar */}
          {selectedView !== '__history__' && visibleRows.length > 0 && (
            <div className="flex flex-wrap items-center justify-between gap-2 bg-slate-50 rounded-lg p-2.5 border border-slate-100">
              <div className="flex items-center gap-2 text-xs text-slate-600">
                <input
                  type="checkbox"
                  checked={selectedIds.size === visibleRows.length && visibleRows.length > 0}
                  onChange={toggleSelectAll}
                  className="h-4 w-4 rounded border-slate-300"
                />
                <span className="font-medium">
                  {selectedIds.size} of {visibleRows.length} selected
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  size="sm"
                  variant="outline"
                  disabled={selectedIds.size === 0 || busy}
                  onClick={handleCopySelectedIds}
                  className="h-8 text-xs gap-1.5"
                >
                  <Copy className="h-3.5 w-3.5" />
                  Copy IDs (comma)
                </Button>
                <Button
                  size="sm"
                  disabled={selectedIds.size === 0 || busy}
                  onClick={() =>
                    runAction({ action: 'mark_sent', ids: Array.from(selectedIds) }, 'Marked selected as Sent & notified users')
                  }
                  className="h-8 text-xs gap-1.5 bg-indigo-600 hover:bg-indigo-700"
                >
                  <Send className="h-3.5 w-3.5" />
                  Mark Sent
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={selectedIds.size === 0 || busy}
                  onClick={() =>
                    runAction(
                      { action: 'mark_completed', ids: Array.from(selectedIds) },
                      'Marked selected as Completed & notified users'
                    )
                  }
                  className="h-8 text-xs gap-1.5 border-green-200 text-green-700 hover:bg-green-50"
                >
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  Mark Completed
                </Button>
                {visibleCustomTabs.length > 0 && selectedIds.size > 0 && (
                  <Select
                    onValueChange={(tabId) =>
                      runAction(
                        { action: 'move_tab', ids: Array.from(selectedIds), custom_tab_id: tabId === '__none__' ? null : tabId },
                        'Moved selected items'
                      )
                    }
                  >
                    <SelectTrigger className="h-8 w-36 text-xs">
                      <SelectValue placeholder="Move to tab..." />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="__none__">Default Tab</SelectItem>
                      {visibleCustomTabs.map((ct) => (
                        <SelectItem key={ct.id} value={ct.id}>{ct.name}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                )}
              </div>
            </div>
          )}

          {/* Rows */}
          {loading ? (
            <div className="flex items-center justify-center py-12 text-slate-500">
              <Loader2 className="h-5 w-5 animate-spin mr-2" />
              Loading queue...
            </div>
          ) : visibleRows.length === 0 ? (
            <div className="text-center py-12 text-slate-400 text-sm">
              No items in this view.
            </div>
          ) : (
            <div className="space-y-2.5">
              {visibleRows.map((item) => {
                const isOld =
                  ['Pending', 'Sent'].includes(item.status) &&
                  Date.now() - new Date(item.created_at).getTime() > 24 * 60 * 60 * 1000;
                return (
                  <div
                    key={item.id}
                    className={`rounded-lg border p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
                      isOld ? 'border-red-200 bg-red-50/30' : 'border-slate-200 bg-white'
                    }`}
                  >
                    <div className="flex items-start gap-3 min-w-0 flex-1">
                      {selectedView !== '__history__' && (
                        <input
                          type="checkbox"
                          checked={selectedIds.has(item.id)}
                          onChange={() => toggleSelect(item.id)}
                          className="h-4 w-4 mt-1 rounded border-slate-300"
                        />
                      )}
                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-mono text-sm font-bold text-slate-900">
                            {item.provider_order_id || item.order_id || 'No Order ID'}
                          </span>
                          <Badge
                            variant="outline"
                            className={`text-[10px] ${
                              item.status === 'Pending'
                                ? 'bg-amber-50 text-amber-700 border-amber-200'
                                : item.status === 'Sent'
                                ? 'bg-blue-50 text-blue-700 border-blue-200'
                                : item.status === 'Completed'
                                ? 'bg-green-50 text-green-700 border-green-200'
                                : 'bg-red-50 text-red-700 border-red-200'
                            }`}
                          >
                            {item.status}
                          </Badge>
                          <Badge variant="secondary" className="text-[10px] capitalize">
                            {item.complaint_type.replace('_', ' ')}
                          </Badge>
                          {getAgeBadge(item.created_at, item.status)}
                        </div>
                        <p className="text-xs text-slate-600 truncate">
                          <span className="font-medium">{item.user?.name || item.user?.email || 'User'}</span>
                          {item.service_name ? ` • ${item.service_name}` : ''}
                        </p>
                        <p className="text-xs text-slate-500 italic line-clamp-2">"{item.user_message}"</p>
                        {item.rejection_reason && (
                          <p className="text-xs text-red-600">Rejected: {item.rejection_reason}</p>
                        )}
                        <p className="text-[11px] text-slate-400">
                          {formatDistanceToNow(new Date(item.created_at), { addSuffix: true })}
                        </p>
                      </div>
                    </div>

                    {/* Row Quick Actions */}
                    {selectedView !== '__history__' && (
                      <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                        <Select
                          value={item.complaint_type}
                          onValueChange={(val) =>
                            runAction({ action: 'change_type', id: item.id, complaint_type: val }, 'Updated complaint type')
                          }
                        >
                          <SelectTrigger className="h-8 w-28 text-xs">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value="speed_up">Speed Up</SelectItem>
                            <SelectItem value="cancel">Cancel</SelectItem>
                            <SelectItem value="refill">Refill</SelectItem>
                            <SelectItem value="deposit">Deposit</SelectItem>
                            <SelectItem value="needs_review">Needs Review</SelectItem>
                          </SelectContent>
                        </Select>
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={busy}
                          onClick={() =>
                            runAction({ action: 'mark_completed', ids: [item.id] }, 'Marked Completed & notified user')
                          }
                          className="h-8 px-2 text-xs text-green-700 border-green-200 hover:bg-green-50"
                          title="Mark Completed"
                        >
                          <CheckCircle2 className="h-3.5 w-3.5" />
                        </Button>
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={busy}
                          onClick={() => {
                            setRejectItem(item);
                            setRejectReason('');
                          }}
                          className="h-8 px-2 text-xs text-red-600 border-red-200 hover:bg-red-50"
                          title="Reject with reason"
                        >
                          <XCircle className="h-3.5 w-3.5" />
                        </Button>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* Reject Modal */}
      <Dialog open={Boolean(rejectItem)} onOpenChange={(o) => !o && setRejectItem(null)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Reject Request</DialogTitle>
            <DialogDescription>
              This reason will be sent to the user in their live chat.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3 py-2">
            <Input
              placeholder="e.g., Account is private / Wrong link / No refill guarantee"
              value={rejectReason}
              onChange={(e) => setRejectReason(e.target.value)}
            />
            <div className="flex justify-end gap-2">
              <Button variant="ghost" onClick={() => setRejectItem(null)}>Cancel</Button>
              <Button
                variant="destructive"
                disabled={!rejectReason.trim() || busy}
                onClick={async () => {
                  await runAction(
                    { action: 'reject', id: rejectItem.id, reason: rejectReason.trim() },
                    'Request rejected & user notified'
                  );
                  setRejectItem(null);
                }}
              >
                Reject & Notify User
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      {/* Manage Custom Tabs Modal */}
      <Dialog open={tabsModalOpen} onOpenChange={setTabsModalOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Manage Custom Tabs</DialogTitle>
            <DialogDescription>
              Add, rename, or hide custom follow-up tabs without any code.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4 py-2">
            <div className="flex gap-2">
              <Input
                placeholder="New tab name (e.g. VIP Urgent)"
                value={newTabName}
                onChange={(e) => setNewTabName(e.target.value)}
              />
              <Button
                disabled={!newTabName.trim() || busy}
                onClick={async () => {
                  await runAction({ action: 'create_tab', name: newTabName.trim() }, 'Custom tab created');
                  setNewTabName('');
                }}
              >
                Add
              </Button>
            </div>
            <div className="space-y-2 max-h-60 overflow-y-auto">
              {customTabs.map((ct) => (
                <div key={ct.id} className="flex items-center justify-between gap-2 border rounded-lg p-2">
                  <Input
                    defaultValue={ct.name}
                    className="h-8 text-xs"
                    onBlur={(e) => {
                      const val = e.target.value.trim();
                      if (val && val !== ct.name) {
                        runAction({ action: 'rename_tab', id: ct.id, name: val }, 'Tab renamed');
                      }
                    }}
                  />
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() =>
                      runAction(
                        { action: 'toggle_tab_hidden', id: ct.id, is_hidden: !ct.is_hidden },
                        ct.is_hidden ? 'Tab shown' : 'Tab hidden'
                      )
                    }
                    title={ct.is_hidden ? 'Unhide tab' : 'Hide tab'}
                  >
                    {ct.is_hidden ? <EyeOff className="h-4 w-4 text-slate-400" /> : <Eye className="h-4 w-4 text-indigo-600" />}
                  </Button>
                </div>
              ))}
              {customTabs.length === 0 && (
                <p className="text-xs text-slate-400 text-center py-4">No custom tabs yet.</p>
              )}
            </div>
          </div>
        </DialogContent>
      </Dialog>

      {/* Service Refill Override Modal */}
      <Dialog open={refillModalOpen} onOpenChange={setRefillModalOpen}>
        <DialogContent className="sm:max-w-lg max-h-[80vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Service Refill Overrides</DialogTitle>
            <DialogDescription>
              Auto detects "Permanent / No Drop / Non-Drop" from the service name. Override any service to Force Yes or Force No.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3 py-2">
            <Input
              placeholder="Search services..."
              value={serviceSearch}
              onChange={(e) => setServiceSearch(e.target.value)}
            />
            <div className="space-y-2 max-h-80 overflow-y-auto">
              {filteredServices.map((s) => (
                <div key={s.id} className="flex items-center justify-between gap-2 border rounded-lg p-2.5">
                  <span className="text-xs font-medium text-slate-800 truncate flex-1">{s.name}</span>
                  <Select
                    value={s.ai_refill_override === true ? 'yes' : s.ai_refill_override === false ? 'no' : 'auto'}
                    onValueChange={(val) =>
                      runAction(
                        {
                          action: 'set_service_refill_override',
                          service_id: s.id,
                          override: val === 'yes' ? true : val === 'no' ? false : null,
                        },
                        'Updated service refill override'
                      )
                    }
                  >
                    <SelectTrigger className="h-7 w-28 text-xs">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="auto">Auto</SelectItem>
                      <SelectItem value="yes">Force Yes</SelectItem>
                      <SelectItem value="no">Force No</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              ))}
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
