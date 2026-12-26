/**
 * Admin Active Users Export Endpoint
 *
 * Path: /api/admin/export-active-users
 * Description: Summarizes and keyset-paginates unique active users for any date range
 * across auth sign-ins, sessions, orders, transactions, and activity logs.
 */

import { verifyAdmin, getServiceRoleClient } from '../utils/auth.js';

const DEFAULT_COLUMNS = [
  'user_id',
  'email',
  'name',
  'phone_number',
  'role',
  'balance',
  'created_at',
  'last_sign_in_at',
  'last_seen_at',
];

const COLUMN_LABELS = {
  user_id: 'User ID',
  email: 'Email Address',
  name: 'Full Name',
  phone_number: 'Phone Number',
  role: 'Role',
  balance: 'Balance (GHS)',
  created_at: 'Date Joined',
  last_sign_in_at: 'Last Sign In',
  last_seen_at: 'Last Seen',
};

function sanitizeCell(val) {
  const str = String(val ?? '');
  if (/^[=+\-@\t\r]/.test(str)) {
    return `'${str}`;
  }
  return str;
}

function parseDateParam(value, endOfDay = false) {
  if (!value || typeof value !== 'string' || !value.trim()) return null;
  const trimmed = value.trim();
  const isoCandidate = /^\d{4}-\d{2}-\d{2}$/.test(trimmed)
    ? `${trimmed}${endOfDay ? 'T23:59:59.999Z' : 'T00:00:00.000Z'}`
    : trimmed;
  const d = new Date(isoCandidate);
  if (Number.isNaN(d.getTime())) {
    throw new Error(`Invalid date value: ${value}`);
  }
  return d.toISOString();
}

function formatDelimitedRows(rows, effectiveCols, includeHeader) {
  const lines = [];

  if (includeHeader) {
    const headers = effectiveCols.map((c) => {
      const label = COLUMN_LABELS[c] || c;
      return `"${String(label).replace(/"/g, '""')}"`;
    });
    lines.push(headers.join(','));
  }

  for (const u of rows) {
    const row = effectiveCols.map((col) => {
      let cellVal = '';
      if (col === 'balance') {
        cellVal = u.balance != null ? (Math.round(Number(u.balance) * 100) / 100).toFixed(2) : '0.00';
      } else if (col === 'created_at' || col === 'last_sign_in_at' || col === 'last_seen_at') {
        cellVal = u[col] ? new Date(u[col]).toISOString() : '';
      } else {
        cellVal = u[col] ?? '';
      }
      const sanitized = sanitizeCell(cellVal);
      return `"${String(sanitized).replace(/"/g, '""')}"`;
    });
    lines.push(row.join(','));
  }

  return lines.join('\n');
}

function formatJsonRow(u, effectiveCols) {
  const obj = {};
  for (const col of effectiveCols) {
    const label = COLUMN_LABELS[col] || col;
    if (col === 'balance') {
      obj[label] = u.balance != null ? Math.round(Number(u.balance) * 100) / 100 : 0;
    } else if (col === 'created_at' || col === 'last_sign_in_at' || col === 'last_seen_at') {
      obj[label] = u[col] ? new Date(u[col]).toISOString() : null;
    } else {
      obj[label] = u[col] ?? '';
    }
  }
  return obj;
}

export default async function handler(req, res) {
  const origin = req.headers.origin;
  const allowedOrigins = [
    'https://boostupgh.com',
    'https://www.boostupgh.com',
    'http://localhost:3000',
  ];

  res.setHeader(
    'Access-Control-Allow-Origin',
    allowedOrigins.includes(origin) ? origin : 'https://boostupgh.com'
  );
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  res.setHeader('Access-Control-Allow-Credentials', 'true');

  if (req.method === 'OPTIONS') return res.status(200).end();
  if (req.method !== 'GET' && req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  try {
    let authResult;
    try {
      authResult = await verifyAdmin(req);
    } catch (authError) {
      return res.status(401).json({ error: 'Unauthorized', message: authError.message });
    }

    const body = req.method === 'POST' ? (req.body || {}) : (req.query || {});
    const {
      startDate,
      endDate,
      includeSignIns = true,
      includeSessions = true,
      includeOrders = true,
      includeTransactions = true,
      includeActivityLogs = true,
      exportFormat = 'csv',
      selectedColumns = DEFAULT_COLUMNS,
      mode = 'summary', // 'summary' | 'page'
      cursorId = null,
      pageSize = 5000,
      includeHeader = false,
    } = body;

    if (!startDate || !endDate) {
      return res.status(400).json({ error: 'Both startDate and endDate are required.' });
    }

    let parsedStartDate;
    let parsedEndDate;
    try {
      parsedStartDate = parseDateParam(startDate, false);
      parsedEndDate = parseDateParam(endDate, true);
    } catch (dateErr) {
      return res.status(400).json({ error: dateErr.message });
    }

    if (new Date(parsedStartDate) > new Date(parsedEndDate)) {
      return res.status(400).json({ error: 'startDate must be before or equal to endDate.' });
    }

    const anySignalEnabled =
      Boolean(includeSignIns) ||
      Boolean(includeSessions) ||
      Boolean(includeOrders) ||
      Boolean(includeTransactions) ||
      Boolean(includeActivityLogs);

    if (!anySignalEnabled) {
      return res.status(400).json({ error: 'Select at least one activity signal.' });
    }

    let supabase;
    try {
      supabase = getServiceRoleClient();
    } catch {
      supabase = authResult.supabase;
    }

    const rpcBaseParams = {
      p_start_date: parsedStartDate,
      p_end_date: parsedEndDate,
      p_include_sign_ins: Boolean(includeSignIns),
      p_include_sessions: Boolean(includeSessions),
      p_include_orders: Boolean(includeOrders),
      p_include_transactions: Boolean(includeTransactions),
      p_include_activity_logs: Boolean(includeActivityLogs),
    };

    if (mode === 'summary') {
      const { data, error } = await supabase.rpc('admin_active_users_summary', rpcBaseParams);
      if (error) {
        console.error('admin_active_users_summary error:', error);
        return res.status(500).json({ error: error.message || 'Failed to calculate active users summary' });
      }
      const row = Array.isArray(data) ? data[0] : data;
      return res.status(200).json({
        success: true,
        startDate: parsedStartDate,
        endDate: parsedEndDate,
        summary: {
          total_unique_active_users: Number(row?.total_unique_active_users || 0),
          signed_in_users: Number(row?.signed_in_users || 0),
          active_session_users: Number(row?.active_session_users || 0),
          order_users: Number(row?.order_users || 0),
          transaction_users: Number(row?.transaction_users || 0),
          activity_log_users: Number(row?.activity_log_users || 0),
        },
      });
    }

    const effectiveCols = (Array.isArray(selectedColumns) && selectedColumns.length > 0
      ? selectedColumns
      : DEFAULT_COLUMNS
    ).filter((c) => Object.prototype.hasOwnProperty.call(COLUMN_LABELS, c));

    const safePageSize = Math.min(Math.max(Number(pageSize) || 5000, 100), 10000);

    const { data: rows, error } = await supabase.rpc('admin_active_users_export_page', {
      ...rpcBaseParams,
      p_cursor_id: cursorId || null,
      p_limit: safePageSize,
    });

    if (error) {
      console.error('admin_active_users_export_page error:', error);
      return res.status(500).json({ error: error.message || 'Failed to fetch active users page' });
    }

    const safeRows = Array.isArray(rows) ? rows : [];
    const lastRow = safeRows.length > 0 ? safeRows[safeRows.length - 1] : null;
    const nextCursorId = lastRow ? lastRow.user_id : null;
    const hasMore = safeRows.length === safePageSize;

    if (exportFormat === 'json') {
      return res.status(200).json({
        success: true,
        count: safeRows.length,
        hasMore,
        nextCursorId,
        rows: safeRows.map((u) => formatJsonRow(u, effectiveCols)),
      });
    }

    const chunk = formatDelimitedRows(safeRows, effectiveCols, Boolean(includeHeader));
    return res.status(200).json({
      success: true,
      count: safeRows.length,
      hasMore,
      nextCursorId,
      chunk,
    });
  } catch (err) {
    console.error('export-active-users unexpected error:', err);
    return res.status(500).json({ error: err.message || 'Internal server error' });
  }
}
