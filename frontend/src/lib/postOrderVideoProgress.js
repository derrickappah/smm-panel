export const MANDATORY_WATCH_THRESHOLD = 0.9;
export const SEEK_FORWARD_TOLERANCE_SECONDS = 0.5;
export const MAX_NATURAL_TICK_DELTA_SECONDS = 2.0;

/**
 * Computes clamped watch progress in [0, 1].
 */
export function computeWatchProgress(watchedSeconds, durationSeconds) {
  if (!Number.isFinite(durationSeconds) || durationSeconds <= 0) return 0;
  if (!Number.isFinite(watchedSeconds) || watchedSeconds <= 0) return 0;
  return Math.min(1, Math.max(0, watchedSeconds / durationSeconds));
}

/**
 * Returns true once the user has watched at least 90% of the video.
 */
export function hasMetWatchThreshold(watchedSeconds, durationSeconds, threshold = MANDATORY_WATCH_THRESHOLD) {
  return computeWatchProgress(watchedSeconds, durationSeconds) >= threshold;
}

/**
 * Advances the furthest naturally watched time only when playback progresses naturally
 * (rejecting forward jumps / scrubbed frames).
 */
export function advanceFurthestWatchedTime({
  currentTime,
  lastTickTime,
  furthestWatchedTime,
  playbackRate = 1,
}) {
  if (!Number.isFinite(currentTime) || currentTime < 0) {
    return Number.isFinite(furthestWatchedTime) ? furthestWatchedTime : 0;
  }
  const safeFurthest = Number.isFinite(furthestWatchedTime) ? Math.max(0, furthestWatchedTime) : 0;
  const safeLastTick = Number.isFinite(lastTickTime) ? Math.max(0, lastTickTime) : 0;

  if (playbackRate > 1.05) {
    return safeFurthest;
  }

  const delta = currentTime - safeLastTick;
  if (delta >= 0 && delta <= MAX_NATURAL_TICK_DELTA_SECONDS) {
    return Math.max(safeFurthest, currentTime);
  }

  return safeFurthest;
}

/**
 * Checks if a requested seek target is ahead of the user's furthest watched point.
 * Returns { allowed, clampedTime }.
 */
export function evaluateSeekTarget(targetTime, furthestWatchedTime, tolerance = SEEK_FORWARD_TOLERANCE_SECONDS) {
  const safeFurthest = Number.isFinite(furthestWatchedTime) ? Math.max(0, furthestWatchedTime) : 0;
  if (!Number.isFinite(targetTime) || targetTime < 0) {
    return { allowed: false, clampedTime: safeFurthest };
  }
  if (targetTime > safeFurthest + tolerance) {
    return { allowed: false, clampedTime: safeFurthest };
  }
  return { allowed: true, clampedTime: targetTime };
}

/**
 * Formats seconds as M:SS or H:MM:SS.
 */
export function formatVideoTime(seconds) {
  if (!Number.isFinite(seconds) || seconds <= 0) return '0:00';
  const total = Math.floor(seconds);
  const hrs = Math.floor(total / 3600);
  const mins = Math.floor((total % 3600) / 60);
  const secs = total % 60;
  if (hrs > 0) {
    return `${hrs}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${mins}:${String(secs).padStart(2, '0')}`;
}
