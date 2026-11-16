export function formatWatchDuration(seconds) {
  const num = Number(seconds);
  if (!Number.isFinite(num) || num <= 0) return '0s';
  const total = Math.floor(num);
  const mins = Math.floor(total / 60);
  const secs = total % 60;
  if (mins === 0) return `${secs}s`;
  return `${mins}m ${String(secs).padStart(2, '0')}s`;
}

export function getWatchStatusMeta(videoWatch) {
  if (!videoWatch) {
    return {
      statusKey: 'none',
      label: 'No Watch Record',
      badgeClass: 'bg-slate-100 text-slate-700 border-slate-200',
      barClass: 'bg-slate-400',
      percent: 0,
      sourceLabel: 'Service Video',
    };
  }

  const rawProgress = Number(videoWatch.max_progress);
  const clamped = Number.isFinite(rawProgress) ? Math.min(Math.max(rawProgress, 0), 1) : 0;
  const percent = Math.round(clamped * 100);

  const sourceMap = {
    service: 'Service Video',
    package: 'Package Video',
    global: 'Global Fallback',
  };
  const sourceLabel = sourceMap[videoWatch.source_type] || 'Video';

  if (videoWatch.dismissed_on_error) {
    return {
      statusKey: 'dismissed',
      label: 'Dismissed (Load Error)',
      badgeClass: 'bg-gray-100 text-gray-700 border-gray-300',
      barClass: 'bg-gray-400',
      percent,
      sourceLabel,
    };
  }

  if (videoWatch.completed || clamped >= 0.9) {
    return {
      statusKey: 'watched',
      label: `Watched (${percent}%)`,
      badgeClass: 'bg-emerald-100 text-emerald-800 border-emerald-300',
      barClass: 'bg-emerald-500',
      percent,
      sourceLabel,
    };
  }

  return {
    statusKey: 'pending',
    label: `Pending Watch (${percent}%)`,
    badgeClass: 'bg-amber-100 text-amber-800 border-amber-300',
    barClass: 'bg-amber-500',
    percent,
    sourceLabel,
  };
}

export function getAutoCompleteCountdownMeta(order, nowMs = Date.now()) {
  if (!order?.auto_complete_at) return null;
  const dueMs = new Date(order.auto_complete_at).getTime();
  if (Number.isNaN(dueMs)) return null;

  const status = String(order.status || '').toLowerCase();
  const isFinalized = ['completed', 'canceled', 'cancelled', 'refunded', 'partial'].includes(status);

  if (status === 'completed') {
    return {
      label: 'Auto-complete finished',
      tone: 'text-emerald-700 bg-emerald-50 border-emerald-200',
      isOverdue: false,
      remainingMs: 0,
    };
  }

  if (isFinalized) {
    return {
      label: `Stopped (${order.status})`,
      tone: 'text-gray-600 bg-gray-50 border-gray-200',
      isOverdue: false,
      remainingMs: 0,
    };
  }

  const remainingMs = dueMs - nowMs;
  if (remainingMs <= 0) {
    return {
      label: 'Due now — ready to complete',
      tone: 'text-indigo-700 bg-indigo-50 border-indigo-200',
      isOverdue: true,
      remainingMs: 0,
    };
  }

  const totalSec = Math.ceil(remainingMs / 1000);
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  const formatted = mins > 0 ? `${mins}m ${String(secs).padStart(2, '0')}s` : `${secs}s`;

  return {
    label: `Auto-completes in ${formatted}`,
    tone: 'text-blue-700 bg-blue-50 border-blue-200',
    isOverdue: false,
    remainingMs,
  };
}

export function getAdminProcessedMeta(order) {
  const status = String(order?.status || '').toLowerCase();
  const isExcluded =
    ['canceled', 'cancelled', 'refunded', 'submission_failed'].includes(status) ||
    order?.refund_status === 'succeeded';

  if (order?.admin_processed) {
    return {
      isProcessed: true,
      isExcluded: false,
      key: 'processed',
      label: 'Processed',
      badgeClass: 'bg-emerald-100 text-emerald-800 border-emerald-300',
      byName: order.admin_processed_by_name || null,
      processedAt: order.admin_processed_at || null,
    };
  }

  if (isExcluded) {
    return {
      isProcessed: false,
      isExcluded: true,
      key: 'excluded',
      label: 'Closed (Canceled/Refunded)',
      badgeClass: 'bg-gray-100 text-gray-600 border-gray-200',
      byName: null,
      processedAt: null,
    };
  }

  return {
    isProcessed: false,
    isExcluded: false,
    key: 'pending',
    label: 'Needs Processing',
    badgeClass: 'bg-amber-100 text-amber-800 border-amber-300',
    byName: null,
    processedAt: null,
  };
}

/**
 * Pure helper to apply an optimistic admin_processed state change across a list of orders
 * without reloading the whole table, also computing exact summary count deltas.
 */
export function applyOptimisticAdminProcessed(
  orders = [],
  {
    orderIds = [],
    processed = true,
    adminName = 'You',
    processedAt = new Date().toISOString(),
    adminProcessedFilter = 'all',
  } = {}
) {
  const idSet = new Set((Array.isArray(orderIds) ? orderIds : [orderIds]).map((id) => String(id)));
  const nextProcessed = Boolean(processed);

  let processedDelta = 0;
  let needsDelta = 0;
  let visibleRemovedCount = 0;

  const updatedList = [];
  for (const order of orders) {
    if (!idSet.has(String(order.id))) {
      updatedList.push(order);
      continue;
    }

    const prevMeta = getAdminProcessedMeta(order);
    if (prevMeta.isProcessed !== nextProcessed) {
      processedDelta += nextProcessed ? 1 : -1;
      if (!prevMeta.isExcluded) {
        needsDelta += nextProcessed ? -1 : 1;
      }
    }

    const updatedOrder = nextProcessed
      ? {
          ...order,
          admin_processed: true,
          admin_processed_at: processedAt,
          admin_processed_by_name: adminName || order.admin_processed_by_name || 'Admin',
        }
      : {
          ...order,
          admin_processed: false,
          admin_processed_at: null,
          admin_processed_by: null,
          admin_processed_by_name: null,
        };

    const matchesActiveFilter =
      adminProcessedFilter === 'all' ||
      (adminProcessedFilter === 'processed' && nextProcessed) ||
      (adminProcessedFilter === 'unprocessed' && !nextProcessed);

    if (matchesActiveFilter) {
      updatedList.push(updatedOrder);
    } else {
      visibleRemovedCount += 1;
    }
  }

  return {
    orders: updatedList,
    processedDelta,
    needsDelta,
    visibleRemovedCount,
  };
}
