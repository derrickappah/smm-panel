import {
  formatWatchDuration,
  getWatchStatusMeta,
  getAutoCompleteCountdownMeta,
  getAdminProcessedMeta,
} from './mandatoryVideoOrders';

describe('mandatoryVideoOrders helpers', () => {
  test('formatWatchDuration formats seconds cleanly', () => {
    expect(formatWatchDuration(0)).toBe('0s');
    expect(formatWatchDuration(42.8)).toBe('42s');
    expect(formatWatchDuration(75)).toBe('1m 15s');
  });

  test('getWatchStatusMeta classifies completed, pending, dismissed, and missing records', () => {
    expect(getWatchStatusMeta(null).statusKey).toBe('none');

    const watched = getWatchStatusMeta({
      completed: true,
      max_progress: 0.93,
      source_type: 'service',
    });
    expect(watched.statusKey).toBe('watched');
    expect(watched.percent).toBe(93);
    expect(watched.sourceLabel).toBe('Service Video');

    const pending = getWatchStatusMeta({
      completed: false,
      dismissed_on_error: false,
      max_progress: 0.4,
      source_type: 'global',
    });
    expect(pending.statusKey).toBe('pending');
    expect(pending.sourceLabel).toBe('Global Fallback');

    const dismissed = getWatchStatusMeta({
      completed: false,
      dismissed_on_error: true,
      max_progress: 0,
      source_type: 'package',
    });
    expect(dismissed.statusKey).toBe('dismissed');
    expect(dismissed.sourceLabel).toBe('Package Video');
  });

  test('getAutoCompleteCountdownMeta computes remaining, due, and completed states', () => {
    const nowMs = Date.parse('2026-11-15T14:00:00.000Z');

    const active = getAutoCompleteCountdownMeta(
      { status: 'processing', auto_complete_at: '2026-11-15T14:00:45.000Z' },
      nowMs
    );
    expect(active.label).toBe('Auto-completes in 45s');
    expect(active.isOverdue).toBe(false);

    const overdue = getAutoCompleteCountdownMeta(
      { status: 'processing', auto_complete_at: '2026-11-15T13:59:50.000Z' },
      nowMs
    );
    expect(overdue.isOverdue).toBe(true);
    expect(overdue.label).toMatch(/Due now/);

    const completed = getAutoCompleteCountdownMeta(
      { status: 'completed', auto_complete_at: '2026-11-15T13:59:50.000Z' },
      nowMs
    );
    expect(completed.label).toBe('Auto-complete finished');
    expect(completed.isOverdue).toBe(false);
  });

  test('getAdminProcessedMeta distinguishes processed, needs processing, and excluded orders', () => {
    const processed = getAdminProcessedMeta({
      status: 'completed',
      admin_processed: true,
      admin_processed_by_name: 'Derrick',
      admin_processed_at: '2026-11-16T14:00:00Z',
    });
    expect(processed.isProcessed).toBe(true);
    expect(processed.key).toBe('processed');
    expect(processed.byName).toBe('Derrick');

    const pending = getAdminProcessedMeta({ status: 'completed', admin_processed: false });
    expect(pending.isProcessed).toBe(false);
    expect(pending.isExcluded).toBe(false);
    expect(pending.label).toBe('Needs Processing');

    const excluded = getAdminProcessedMeta({ status: 'refunded', admin_processed: false });
    expect(excluded.isExcluded).toBe(true);
    expect(excluded.key).toBe('excluded');
  });
});
