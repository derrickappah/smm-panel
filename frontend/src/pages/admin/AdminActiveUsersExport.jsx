import React, { useState, useEffect, useCallback, useRef } from 'react';
import { supabase } from '@/lib/supabase';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  Download,
  Calendar,
  Activity,
  Users,
  CheckSquare,
  Square,
  RefreshCw,
  FileSpreadsheet,
  Code,
  X,
  LogIn,
  ShoppingCart,
  Receipt,
  Clock,
  ShieldCheck,
} from 'lucide-react';
import { toast } from 'sonner';

const ALL_COLUMNS = [
  { id: 'user_id', label: 'User ID' },
  { id: 'email', label: 'Email Address' },
  { id: 'name', label: 'Full Name' },
  { id: 'phone_number', label: 'Phone Number' },
  { id: 'role', label: 'Role' },
  { id: 'balance', label: 'Balance (GHS)' },
  { id: 'created_at', label: 'Date Joined' },
  { id: 'last_sign_in_at', label: 'Last Sign In' },
  { id: 'last_seen_at', label: 'Last Seen' },
];

const ACTIVITY_SIGNALS = [
  { key: 'includeSessions', summaryKey: 'active_session_users', label: 'Active Sessions', icon: ShieldCheck },
  { key: 'includeSignIns', summaryKey: 'signed_in_users', label: 'Sign-Ins', icon: LogIn },
  { key: 'includeActivityLogs', summaryKey: 'activity_log_users', label: 'Activity Logs', icon: Clock },
  { key: 'includeTransactions', summaryKey: 'transaction_users', label: 'Transactions', icon: Receipt },
  { key: 'includeOrders', summaryKey: 'order_users', label: 'Placed Orders', icon: ShoppingCart },
];

function formatDateInput(date) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function getInitialDateRange() {
  const now = new Date();
  const monthStart = new Date(now.getFullYear(), now.getMonth(), 1);
  return {
    start: formatDateInput(monthStart),
    end: formatDateInput(now),
  };
}

const AdminActiveUsersExport = () => {
  const initialRange = getInitialDateRange();
  const [startDate, setStartDate] = useState(initialRange.start);
  const [endDate, setEndDate] = useState(initialRange.end);
  const [activePreset, setActivePreset] = useState('thisMonth');

  const [signals, setSignals] = useState({
    includeSessions: true,
    includeSignIns: true,
    includeActivityLogs: true,
    includeTransactions: true,
    includeOrders: true,
  });

  const [exportFormat, setExportFormat] = useState('csv');
  const [selectedColumns, setSelectedColumns] = useState(ALL_COLUMNS.map((c) => c.id));

  const [summary, setSummary] = useState(null);
  const [summaryLoading, setSummaryLoading] = useState(false);
  const [summaryError, setSummaryError] = useState(null);

  const [exporting, setExporting] = useState(false);
  const [exportProgress, setExportProgress] = useState({ fetched: 0, total: 0 });
  const abortControllerRef = useRef(null);

  const applyDatePreset = (preset) => {
    const now = new Date();
    let start = new Date(now);
    let end = new Date(now);

    if (preset === 'today') {
      start = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    } else if (preset === '7days') {
      start.setDate(now.getDate() - 6);
    } else if (preset === '30days') {
      start.setDate(now.getDate() - 29);
    } else if (preset === 'thisMonth') {
      start = new Date(now.getFullYear(), now.getMonth(), 1);
    } else if (preset === 'lastMonth') {
      start = new Date(now.getFullYear(), now.getMonth() - 1, 1);
      end = new Date(now.getFullYear(), now.getMonth(), 0);
    }

    setActivePreset(preset);
    setStartDate(formatDateInput(start));
    setEndDate(formatDateInput(end));
  };

  const toggleSignal = (key) => {
    setSignals((prev) => {
      const next = { ...prev, [key]: !prev[key] };
      if (!Object.values(next).some(Boolean)) {
        toast.error('At least one activity signal must be selected.');
        return prev;
      }
      return next;
    });
  };

  const toggleColumn = (colId) => {
    setSelectedColumns((prev) => {
      if (prev.includes(colId)) {
        if (prev.length === 1) {
          toast.error('At least one column must be selected.');
          return prev;
        }
        return prev.filter((c) => c !== colId);
      }
      return [...prev, colId];
    });
  };

  const fetchSummary = useCallback(async () => {
    if (!startDate || !endDate) return;
    if (startDate > endDate) {
      setSummaryError('Start date must be before or equal to end date.');
      setSummary(null);
      return;
    }

    setSummaryLoading(true);
    setSummaryError(null);
    try {
      const { data: sessionData } = await supabase.auth.getSession();
      const token = sessionData?.session?.access_token;

      const res = await fetch('/api/admin/export-active-users', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          mode: 'summary',
          startDate,
          endDate,
          ...signals,
        }),
      });

      const rawText = await res.text();
      let data;
      try {
        data = JSON.parse(rawText);
      } catch {
        throw new Error(`Server returned ${res.status} (non-JSON response). Please try again or narrow the date range.`);
      }
      if (!res.ok || !data.success) {
        throw new Error(data.error || 'Failed to load active users summary');
      }

      setSummary(data.summary);
    } catch (err) {
      setSummaryError(err.message || 'Failed to load active users summary');
      setSummary(null);
    } finally {
      setSummaryLoading(false);
    }
  }, [startDate, endDate, signals]);

  useEffect(() => {
    const timer = setTimeout(() => {
      fetchSummary();
    }, 250);
    return () => clearTimeout(timer);
  }, [fetchSummary]);

  const cancelExport = () => {
    if (abortControllerRef.current) {
      abortControllerRef.current.abort();
      abortControllerRef.current = null;
    }
    setExporting(false);
    toast.info('Export cancelled.');
  };

  const handleExport = async () => {
    if (!startDate || !endDate) {
      toast.error('Please select a start date and end date.');
      return;
    }
    if (startDate > endDate) {
      toast.error('Start date must be before or equal to end date.');
      return;
    }

    const totalExpected = summary?.total_unique_active_users || 0;
    if (summary && totalExpected === 0) {
      toast.info('No active users found for this date range.');
      return;
    }

    const controller = new AbortController();
    abortControllerRef.current = controller;
    setExporting(true);
    setExportProgress({ fetched: 0, total: totalExpected });

    try {
      const { data: sessionData } = await supabase.auth.getSession();
      const token = sessionData?.session?.access_token;

      const csvChunks = [];
      const jsonRows = [];
      let cursorId = null;
      let hasMore = true;
      let fetched = 0;
      let isFirstPage = true;

      while (hasMore) {
        const res = await fetch('/api/admin/export-active-users', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          signal: controller.signal,
          body: JSON.stringify({
            mode: 'page',
            startDate,
            endDate,
            ...signals,
            exportFormat,
            selectedColumns,
            cursorId,
            pageSize: 5000,
            includeHeader: isFirstPage,
          }),
        });

        const rawText = await res.text();
        let data;
        try {
          data = JSON.parse(rawText);
        } catch {
          throw new Error(`Server returned ${res.status} (non-JSON response). Please try again or narrow the date range.`);
        }
        if (!res.ok || !data.success) {
          throw new Error(data.error || 'Failed to export active users');
        }

        if (exportFormat === 'json') {
          if (Array.isArray(data.rows)) jsonRows.push(...data.rows);
        } else if (data.chunk) {
          csvChunks.push(data.chunk);
        }

        fetched += Number(data.count || 0);
        setExportProgress({ fetched, total: Math.max(totalExpected, fetched) });

        hasMore = Boolean(data.hasMore) && Boolean(data.nextCursorId);
        cursorId = data.nextCursorId;
        isFirstPage = false;
      }

      const fileContent =
        exportFormat === 'json'
          ? JSON.stringify(jsonRows, null, 2)
          : csvChunks.join('\n') + '\n';

      const mimeType = exportFormat === 'json' ? 'application/json;charset=utf-8;' : 'text/csv;charset=utf-8;';
      const ext = exportFormat === 'json' ? 'json' : 'csv';
      const filename = `active_users_${startDate}_to_${endDate}.${ext}`;

      const blob = new Blob([fileContent], { type: mimeType });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);

      toast.success(`Exported ${fetched.toLocaleString()} active users to ${filename}`);
    } catch (err) {
      if (err.name !== 'AbortError') {
        console.error('Active users export error:', err);
        toast.error(err.message || 'Export failed');
      }
    } finally {
      abortControllerRef.current = null;
      setExporting(false);
    }
  };

  const progressPercent =
    exportProgress.total > 0
      ? Math.min(100, Math.round((exportProgress.fetched / exportProgress.total) * 100))
      : 0;

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 bg-white border border-slate-200 rounded-xl p-5 shadow-sm">
        <div>
          <div className="flex items-center gap-2">
            <Activity className="w-5 h-5 text-emerald-600" />
            <h2 className="text-lg font-semibold text-slate-900">Active Users Export</h2>
          </div>
          <p className="text-sm text-slate-500 mt-1">
            Export deduplicated active users for any date range across sessions, sign-ins, orders, transactions, and activity logs.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button
            variant="outline"
            size="sm"
            onClick={fetchSummary}
            disabled={summaryLoading || exporting}
          >
            <RefreshCw className={`w-4 h-4 mr-1.5 ${summaryLoading ? 'animate-spin' : ''}`} />
            Refresh Count
          </Button>
          {exporting ? (
            <Button variant="destructive" size="sm" onClick={cancelExport}>
              <X className="w-4 h-4 mr-1.5" />
              Cancel
            </Button>
          ) : (
            <Button
              size="sm"
              onClick={handleExport}
              disabled={summaryLoading || Boolean(summaryError) || !startDate || !endDate}
              className="bg-emerald-600 hover:bg-emerald-700 text-white"
            >
              <Download className="w-4 h-4 mr-1.5" />
              Export {exportFormat.toUpperCase()}
              {summary ? ` (${summary.total_unique_active_users.toLocaleString()})` : ''}
            </Button>
          )}
        </div>
      </div>

      {/* Export Progress Bar */}
      {exporting && (
        <div className="bg-emerald-50 border border-emerald-200 rounded-xl p-4 space-y-2">
          <div className="flex items-center justify-between text-sm font-medium text-emerald-900">
            <span>Exporting active users...</span>
            <span>
              {exportProgress.fetched.toLocaleString()} / {exportProgress.total.toLocaleString()} ({progressPercent}%)
            </span>
          </div>
          <div className="w-full h-2 bg-emerald-100 rounded-full overflow-hidden">
            <div
              className="h-full bg-emerald-600 transition-all duration-300"
              style={{ width: `${progressPercent}%` }}
            />
          </div>
        </div>
      )}

      {/* Date Range & Presets */}
      <div className="bg-white border border-slate-200 rounded-xl p-5 shadow-sm space-y-4">
        <div className="flex items-center gap-2 text-sm font-semibold text-slate-800">
          <Calendar className="w-4 h-4 text-indigo-600" />
          Date Range (UTC)
        </div>

        <div className="flex flex-wrap gap-2">
          {[
            { id: 'today', label: 'Today' },
            { id: '7days', label: 'Last 7 Days' },
            { id: '30days', label: 'Last 30 Days' },
            { id: 'thisMonth', label: 'This Month' },
            { id: 'lastMonth', label: 'Last Month' },
          ].map((preset) => (
            <Button
              key={preset.id}
              type="button"
              variant={activePreset === preset.id ? 'default' : 'outline'}
              size="sm"
              onClick={() => applyDatePreset(preset.id)}
              disabled={exporting}
            >
              {preset.label}
            </Button>
          ))}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-1">
          <div>
            <label className="block text-xs font-medium text-slate-600 mb-1">Start Date</label>
            <Input
              type="date"
              value={startDate}
              onChange={(e) => {
                setStartDate(e.target.value);
                setActivePreset('custom');
              }}
              disabled={exporting}
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-600 mb-1">End Date</label>
            <Input
              type="date"
              value={endDate}
              onChange={(e) => {
                setEndDate(e.target.value);
                setActivePreset('custom');
              }}
              disabled={exporting}
            />
          </div>
        </div>
      </div>

      {/* Live Summary KPI Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
        <div className="bg-emerald-50 border border-emerald-200 rounded-xl p-4">
          <div className="flex items-center gap-1.5 text-xs font-medium text-emerald-700">
            <Users className="w-3.5 h-3.5" />
            Total Unique Active
          </div>
          <div className="text-2xl font-bold text-emerald-950 mt-2 tabular-nums">
            {summaryLoading ? '...' : (summary?.total_unique_active_users ?? 0).toLocaleString()}
          </div>
        </div>

        {ACTIVITY_SIGNALS.map(({ key, summaryKey, label, icon: Icon }) => {
          const enabled = signals[key];
          return (
            <button
              key={key}
              type="button"
              onClick={() => toggleSignal(key)}
              disabled={exporting}
              className={`text-left rounded-xl p-4 border transition-colors ${
                enabled
                  ? 'bg-white border-slate-200 hover:border-indigo-300'
                  : 'bg-slate-50 border-slate-200 opacity-55 hover:opacity-80'
              }`}
            >
              <div className="flex items-center justify-between gap-1 text-xs font-medium text-slate-600">
                <span className="inline-flex items-center gap-1 truncate">
                  <Icon className="w-3.5 h-3.5 shrink-0" />
                  {label}
                </span>
                {enabled ? (
                  <CheckSquare className="w-3.5 h-3.5 text-indigo-600 shrink-0" />
                ) : (
                  <Square className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                )}
              </div>
              <div className="text-xl font-semibold text-slate-900 mt-2 tabular-nums">
                {summaryLoading ? '...' : enabled ? (summary?.[summaryKey] ?? 0).toLocaleString() : 'Off'}
              </div>
            </button>
          );
        })}
      </div>

      {summaryError && (
        <div className="bg-red-50 border border-red-200 text-red-700 text-sm rounded-xl px-4 py-3">
          {summaryError}
        </div>
      )}

      {/* Format & Columns */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Format */}
        <div className="bg-white border border-slate-200 rounded-xl p-5 shadow-sm space-y-3">
          <h3 className="text-sm font-semibold text-slate-800">Export Format</h3>
          <div className="grid grid-cols-2 gap-3">
            <button
              type="button"
              onClick={() => setExportFormat('csv')}
              disabled={exporting}
              className={`flex items-center gap-2 p-3 rounded-lg border text-sm font-medium transition-colors ${
                exportFormat === 'csv'
                  ? 'border-emerald-600 bg-emerald-50 text-emerald-900'
                  : 'border-slate-200 text-slate-700 hover:bg-slate-50'
              }`}
            >
              <FileSpreadsheet className="w-4 h-4" />
              CSV
            </button>
            <button
              type="button"
              onClick={() => setExportFormat('json')}
              disabled={exporting}
              className={`flex items-center gap-2 p-3 rounded-lg border text-sm font-medium transition-colors ${
                exportFormat === 'json'
                  ? 'border-emerald-600 bg-emerald-50 text-emerald-900'
                  : 'border-slate-200 text-slate-700 hover:bg-slate-50'
              }`}
            >
              <Code className="w-4 h-4" />
              JSON
            </button>
          </div>
        </div>

        {/* Columns */}
        <div className="lg:col-span-2 bg-white border border-slate-200 rounded-xl p-5 shadow-sm space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold text-slate-800">Columns to Include</h3>
            <div className="flex items-center gap-2 text-xs">
              <button
                type="button"
                className="text-indigo-600 hover:underline"
                onClick={() => setSelectedColumns(ALL_COLUMNS.map((c) => c.id))}
                disabled={exporting}
              >
                Select All
              </button>
              <span className="text-slate-300">|</span>
              <button
                type="button"
                className="text-slate-500 hover:underline"
                onClick={() => setSelectedColumns(['user_id', 'email', 'name', 'phone_number'])}
                disabled={exporting}
              >
                Contacts Only
              </button>
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
            {ALL_COLUMNS.map((col) => {
              const checked = selectedColumns.includes(col.id);
              return (
                <button
                  key={col.id}
                  type="button"
                  onClick={() => toggleColumn(col.id)}
                  disabled={exporting}
                  className={`flex items-center gap-2 px-3 py-2 rounded-lg border text-xs font-medium transition-colors ${
                    checked
                      ? 'border-indigo-200 bg-indigo-50/60 text-indigo-900'
                      : 'border-slate-200 text-slate-600 hover:bg-slate-50'
                  }`}
                >
                  {checked ? (
                    <CheckSquare className="w-3.5 h-3.5 text-indigo-600 shrink-0" />
                  ) : (
                    <Square className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                  )}
                  <span className="truncate">{col.label}</span>
                </button>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
};

export default AdminActiveUsersExport;
