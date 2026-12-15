/**
 * Advanced Admin User Export Server Action Endpoint
 *
 * Path: /api/admin/export-users
 * Description: Server action for filtering and exporting all users to CSV, JSON, or Excel
 * using keyset-paginated Postgres RPCs (admin_export_users_count / admin_export_users_page).
 */

import { verifyAdmin, getServiceRoleClient } from '../utils/auth.js';
import zlib from 'zlib';

const DEFAULT_COLUMNS = [
  'name',
  'email',
  'phone_number',
  'role',
  'balance',
  'total_spend',
  'total_orders',
  'created_at',
  'last_seen_at'
];

const COLUMN_LABELS = {
  id: 'User ID',
  name: 'Full Name',
  email: 'Email Address',
  phone_number: 'Phone Number',
  role: 'Role',
  balance: 'Balance (GHS ₵)',
  referral_code: 'Referral Code',
  referred_by: 'Referred By',
  total_spend: 'Total Spent (GHS ₵)',
  total_orders: 'Total Orders',
  total_deposits: 'Total Deposited (GHS ₵)',
  created_at: 'Date Joined',
  last_seen_at: 'Last Active Date'
};

// CSV Formula / DDE Sanitizer against injection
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

function formatJsonRow(u, effectiveCols) {
  const obj = {};
  effectiveCols.forEach((col) => {
    const label = COLUMN_LABELS[col] || col;
    if (col === 'total_spend') obj[label] = Math.round(Number(u.total_spend || 0) * 100) / 100;
    else if (col === 'total_orders') obj[label] = Number(u.total_orders || 0);
    else if (col === 'total_deposits') obj[label] = Math.round(Number(u.total_deposits || 0) * 100) / 100;
    else if (col === 'balance') obj[label] = Math.round(Number(u.balance || 0) * 100) / 100;
    else if (col === 'created_at') obj[label] = u.created_at ? new Date(u.created_at).toISOString() : null;
    else if (col === 'last_seen_at') obj[label] = u.last_seen_at ? new Date(u.last_seen_at).toISOString() : null;
    else obj[label] = u[col] ?? '';
  });
  return obj;
}

function formatDelimitedRows(rows, effectiveCols, exportFormat, includeHeader) {
  const delimiter = exportFormat === 'excel' ? '\t' : ',';
  const lines = [];

  if (includeHeader) {
    const headers = effectiveCols.map((c) => {
      const label = COLUMN_LABELS[c] || c;
      if (delimiter === ',') {
        return `"${String(label).replace(/"/g, '""')}"`;
      }
      return String(label).replace(/[\t\r\n]/g, ' ');
    });
    lines.push(headers.join(delimiter));
  }

  for (const u of rows) {
    const row = effectiveCols.map((col) => {
      let cellVal = '';
      if (col === 'total_spend') cellVal = (Math.round(Number(u.total_spend || 0) * 100) / 100).toFixed(2);
      else if (col === 'total_orders') cellVal = String(Number(u.total_orders || 0));
      else if (col === 'total_deposits') cellVal = (Math.round(Number(u.total_deposits || 0) * 100) / 100).toFixed(2);
      else if (col === 'balance') cellVal = (Math.round(Number(u.balance || 0) * 100) / 100).toFixed(2);
      else if (col === 'created_at') cellVal = u.created_at ? new Date(u.created_at).toISOString() : '';
      else if (col === 'last_seen_at') cellVal = u.last_seen_at ? new Date(u.last_seen_at).toISOString() : 'Never';
      else cellVal = u[col] ?? '';

      const sanitized = sanitizeCell(cellVal);
      if (delimiter === ',') {
        return `"${String(sanitized).replace(/"/g, '""')}"`;
      }
      return String(sanitized).replace(/[\t\r\n]/g, ' ');
    });
    lines.push(row.join(delimiter));
  }

  return lines.join('\n');
}

export default async function handler(req, res) {
  // CORS Headers
  const origin = req.headers.origin;
  const allowedOrigins = [
    'https://boostupgh.com',
    'https://www.boostupgh.com',
    'http://localhost:3000'
  ];

  if (allowedOrigins.includes(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
  } else {
    res.setHeader('Access-Control-Allow-Origin', 'https://boostupgh.com');
  }
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  res.setHeader('Access-Control-Allow-Credentials', 'true');

  if (req.method === 'OPTIONS') return res.status(200).end();
  if (req.method !== 'GET' && req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  try {
    // 1. Verify caller is an admin
    let authResult;
    try {
      authResult = await verifyAdmin(req);
    } catch (authError) {
      return res.status(401).json({
        error: 'Unauthorized',
        message: authError.message
      });
    }

    const body = req.method === 'POST' ? (req.body || {}) : (req.query || {});
    const {
      startDate,
      endDate,
      dateField = 'created_at', // 'created_at' | 'last_seen_at'
      roleFilter = 'all',
      balanceFilter = 'all', // 'all' | 'positive' | 'zero'
      banFilter = 'all', // 'all' | 'active' | 'banned'
      activityFilter = 'all', // 'all' | 'active_30d' | 'inactive_30d'
      depositFilter = 'all', // 'all' | 'has_deposited' | 'no_deposits'
      exportFormat = 'csv', // 'csv' | 'json' | 'excel'
      selectedColumns = DEFAULT_COLUMNS,
      previewCountOnly = false,
      mode = 'legacy', // 'ranges' | 'range' | 'page' | 'legacy'
      chunkSize = 15000,
      range = null,
      cursorCreatedAt = null,
      cursorId = null,
      pageSize = 5000,
      includeHeader = false,
      exportLimit = 10000
    } = body;

    let parsedStartDate = null;
    let parsedEndDate = null;
    try {
      parsedStartDate = parseDateParam(startDate, false);
      parsedEndDate = parseDateParam(endDate, true);
    } catch (dateErr) {
      return res.status(400).json({ error: dateErr.message });
    }

    const safeDateField = dateField === 'last_seen_at' ? 'last_seen_at' : 'created_at';

    let supabase;
    try {
      supabase = getServiceRoleClient();
    } catch (e) {
      supabase = authResult.supabase;
    }

    const baseFilterParams = {
      p_start_date: parsedStartDate,
      p_end_date: parsedEndDate,
      p_date_field: safeDateField,
      p_role_filter: roleFilter || 'all',
      p_balance_filter: balanceFilter || 'all',
      p_ban_filter: banFilter || 'all',
      p_activity_filter: activityFilter || 'all',
      p_deposit_filter: depositFilter || 'all'
    };

    // 2. Preview count mode (accurate across all filters including banFilter & depositFilter)
    if (previewCountOnly) {
      const { data: countData, error: countErr } = await supabase.rpc(
        'admin_export_users_count',
        baseFilterParams
      );
      if (countErr) {
        console.error('Count RPC error:', countErr);
        return res.status(500).json({ error: 'Failed to count matching users' });
      }
      return res.status(200).json({
        success: true,
        count: Number(countData || 0)
      });
    }

    const activeCols = Array.isArray(selectedColumns) && selectedColumns.length > 0
      ? selectedColumns.filter((c) => Object.prototype.hasOwnProperty.call(COLUMN_LABELS, c))
      : DEFAULT_COLUMNS;
    const effectiveCols = activeCols.length > 0 ? activeCols : DEFAULT_COLUMNS;

    const needsStats =
      effectiveCols.includes('total_spend') ||
      effectiveCols.includes('total_orders') ||
      effectiveCols.includes('total_deposits');

    // 2b. Fast parallel range discovery mode
    if (mode === 'ranges') {
      const safeChunkSize = Math.min(Math.max(Number(chunkSize) || 15000, 1000), 25000);
      const { data: rangeData, error: rangeErr } = await supabase.rpc('admin_export_users_ranges', {
        ...baseFilterParams,
        p_chunk_size: safeChunkSize
      });

      if (rangeErr) {
        console.error('Export ranges RPC error:', rangeErr);
        return res.status(500).json({ error: 'Failed to plan export ranges', message: rangeErr.message });
      }

      const headerLine =
        exportFormat === 'json'
          ? ''
          : formatDelimitedRows([], effectiveCols, exportFormat, true);

      return res.status(200).json({
        success: true,
        total: Number(rangeData?.total || 0),
        ranges: Array.isArray(rangeData?.ranges) ? rangeData.ranges : [],
        headerLine
      });
    }

    // 2c. Ultra-fast parallel range text mode (gzipped directly from Postgres text output)
    if (mode === 'range') {
      if (!range || !range.upper_created_at || !range.upper_id || !range.lower_created_at || !range.lower_id) {
        return res.status(400).json({ error: 'Missing range bounds' });
      }

      const { data: chunkText, error: chunkErr } = await supabase.rpc('admin_export_users_range_text', {
        p_upper_created_at: range.upper_created_at,
        p_upper_id: range.upper_id,
        p_lower_created_at: range.lower_created_at,
        p_lower_id: range.lower_id,
        p_columns: effectiveCols,
        p_format: exportFormat,
        ...baseFilterParams,
        p_include_stats: needsStats
      });

      if (chunkErr) {
        console.error('Export range text RPC error:', chunkErr);
        return res.status(500).json({ error: 'Failed to export user range', message: chunkErr.message });
      }

      const gzipped = zlib.gzipSync(Buffer.from(String(chunkText || ''), 'utf-8'));
      res.setHeader('Content-Encoding', 'gzip');
      res.setHeader('Content-Type', 'text/plain; charset=utf-8');
      return res.status(200).send(gzipped);
    }

    // 3. Keyset-paginated chunk mode (scales to 100k+ users without timeout/OOM/payload/PostgREST limits)
    if (mode === 'page') {
      const safePageSize = Math.min(Math.max(Number(pageSize) || 5000, 1), 5000);

      const { data: batch, error: pageErr } = await supabase.rpc('admin_export_users_batch', {
        ...baseFilterParams,
        p_include_stats: needsStats,
        p_cursor_created_at: cursorCreatedAt || null,
        p_cursor_id: cursorId || null,
        p_page_size: safePageSize
      });

      if (pageErr) {
        console.error('Export batch RPC error:', pageErr);
        return res.status(500).json({
          error: 'Failed to fetch user export page',
          message: pageErr.message
        });
      }

      const pageRows = Array.isArray(batch?.rows) ? batch.rows : [];
      const hasMore = Boolean(batch?.has_more);
      const nextCursor = batch?.next_cursor || null;

      if (exportFormat === 'json') {
        const formattedRows = pageRows.map((u) => formatJsonRow(u, effectiveCols));
        return res.status(200).json({
          success: true,
          format: 'json',
          rows: formattedRows,
          count: pageRows.length,
          hasMore,
          nextCursor
        });
      }

      const chunk = formatDelimitedRows(pageRows, effectiveCols, exportFormat, Boolean(includeHeader));
      return res.status(200).json({
        success: true,
        format: exportFormat,
        chunk,
        count: pageRows.length,
        hasMore,
        nextCursor
      });
    }

    // 4. Legacy single-request mode (for small exports / backwards compatibility)
    const maxLegacyRows = Math.min(Math.max(Number(exportLimit) || 10000, 1), 20000);
    const allRows = [];
    let curCreatedAt = null;
    let curId = null;

    while (allRows.length < maxLegacyRows) {
      const remaining = maxLegacyRows - allRows.length;
      const batchLimit = Math.min(5000, remaining);
      const { data: batch, error: pageErr } = await supabase.rpc('admin_export_users_batch', {
        ...baseFilterParams,
        p_include_stats: needsStats,
        p_cursor_created_at: curCreatedAt,
        p_cursor_id: curId,
        p_page_size: batchLimit
      });

      if (pageErr) {
        console.error('Legacy export batch RPC error:', pageErr);
        return res.status(500).json({ error: 'Failed to fetch users for export' });
      }

      const rows = Array.isArray(batch?.rows) ? batch.rows : [];
      if (rows.length === 0) break;
      allRows.push(...rows);

      if (!batch?.has_more || !batch?.next_cursor) break;
      curCreatedAt = batch.next_cursor.created_at;
      curId = batch.next_cursor.id;
    }

    if (exportFormat === 'json') {
      const formattedJson = allRows.map((u) => formatJsonRow(u, effectiveCols));
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename=users_export_${new Date().toISOString().split('T')[0]}.json`);
      return res.status(200).json(formattedJson);
    }

    const fileContent = formatDelimitedRows(allRows, effectiveCols, exportFormat, true);
    const gzipped = zlib.gzipSync(Buffer.from(fileContent, 'utf-8'));

    const fileExt = exportFormat === 'excel' ? 'xls' : 'csv';
    const mimeType = exportFormat === 'excel' ? 'application/vnd.ms-excel' : 'text/csv; charset=utf-8';

    res.setHeader('Content-Encoding', 'gzip');
    res.setHeader('Content-Type', mimeType);
    res.setHeader('Content-Disposition', `attachment; filename=users_export_${new Date().toISOString().split('T')[0]}.${fileExt}`);

    return res.status(200).send(gzipped);
  } catch (err) {
    console.error('Advanced user export endpoint error:', err);
    return res.status(500).json({
      error: 'Internal server error during user export'
    });
  }
}
