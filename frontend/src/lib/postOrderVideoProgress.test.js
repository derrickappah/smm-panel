import {
  MANDATORY_WATCH_THRESHOLD,
  advanceFurthestWatchedTime,
  computeWatchProgress,
  evaluateSeekTarget,
  formatVideoTime,
  hasMetWatchThreshold,
} from './postOrderVideoProgress';

describe('postOrderVideoProgress', () => {
  test('computes progress and enforces 90% threshold strictly', () => {
    expect(MANDATORY_WATCH_THRESHOLD).toBe(0.9);
    expect(computeWatchProgress(0, 100)).toBe(0);
    expect(computeWatchProgress(89.9, 100)).toBeCloseTo(0.899, 3);
    expect(hasMetWatchThreshold(89.9, 100)).toBe(false);
    expect(hasMetWatchThreshold(90, 100)).toBe(true);
    expect(hasMetWatchThreshold(120, 100)).toBe(true);
    expect(hasMetWatchThreshold(10, 0)).toBe(false);
  });

  test('advances furthestWatchedTime on natural playback but rejects large jumps and >1x speed', () => {
    // Natural 1s advance
    expect(
      advanceFurthestWatchedTime({
        currentTime: 11.2,
        lastTickTime: 10.0,
        furthestWatchedTime: 10.0,
        playbackRate: 1,
      })
    ).toBe(11.2);

    // Rewind within already-watched region keeps furthestWatchedTime intact
    expect(
      advanceFurthestWatchedTime({
        currentTime: 4.0,
        lastTickTime: 11.2,
        furthestWatchedTime: 11.2,
        playbackRate: 1,
      })
    ).toBe(11.2);

    // Sudden forward jump (scrubbing attempt) does not advance furthestWatchedTime
    expect(
      advanceFurthestWatchedTime({
        currentTime: 95.0,
        lastTickTime: 11.2,
        furthestWatchedTime: 11.2,
        playbackRate: 1,
      })
    ).toBe(11.2);

    // Speed-hack > 1x does not advance furthestWatchedTime
    expect(
      advanceFurthestWatchedTime({
        currentTime: 12.0,
        lastTickTime: 11.2,
        furthestWatchedTime: 11.2,
        playbackRate: 2.0,
      })
    ).toBe(11.2);
  });

  test('blocks forward seeking ahead of furthestWatchedTime while allowing rewinding', () => {
    expect(evaluateSeekTarget(5, 20)).toEqual({ allowed: true, clampedTime: 5 });
    expect(evaluateSeekTarget(20.3, 20)).toEqual({ allowed: true, clampedTime: 20.3 });
    expect(evaluateSeekTarget(60, 20)).toEqual({ allowed: false, clampedTime: 20 });
    expect(evaluateSeekTarget(-5, 20)).toEqual({ allowed: false, clampedTime: 20 });
  });

  test('formats video timestamps cleanly', () => {
    expect(formatVideoTime(0)).toBe('0:00');
    expect(formatVideoTime(65)).toBe('1:05');
    expect(formatVideoTime(3661)).toBe('1:01:01');
  });
});
