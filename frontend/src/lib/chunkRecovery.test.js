import {
  isChunkLoadError,
  attemptChunkReload,
  clearRuntimeCaches,
} from './chunkRecovery';

describe('chunkRecovery', () => {
  beforeEach(() => {
    sessionStorage.clear();
    jest.restoreAllMocks();
  });

  test('isChunkLoadError identifies chunk and module loading failures', () => {
    expect(isChunkLoadError({ name: 'ChunkLoadError', message: 'Loading chunk 9923 failed.' })).toBe(true);
    expect(isChunkLoadError(new Error('Loading CSS chunk 123 failed.'))).toBe(true);
    expect(isChunkLoadError(new Error('Failed to fetch dynamically imported module'))).toBe(true);
    expect(isChunkLoadError(new Error('Importing a module script failed.'))).toBe(true);
    expect(isChunkLoadError(new Error('Network request failed'))).toBe(false);
    expect(isChunkLoadError(null)).toBe(false);
  });

  test('attemptChunkReload respects cooldown window and recovers after cooldown expires', async () => {
    const reloadMock = jest.fn();
    Object.defineProperty(window, 'location', {
      configurable: true,
      value: { ...window.location, reload: reloadMock },
    });

    const first = attemptChunkReload();
    expect(first).toBe(true);

    // Within 15s cooldown: should not trigger another reload loop
    const second = attemptChunkReload();
    expect(second).toBe(false);

    // After 15s cooldown has elapsed: should allow reload again
    sessionStorage.setItem('boostup_chunk_reload_ts', String(Date.now() - 20000));
    const third = attemptChunkReload();
    expect(third).toBe(true);

    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(reloadMock).toHaveBeenCalledTimes(2);
  });

  test('clearRuntimeCaches deletes Cache Storage entries when available', async () => {
    const deleteMock = jest.fn().mockResolvedValue(true);
    const keysMock = jest.fn().mockResolvedValue(['boostup-gh-v4', 'boostup-gh-runtime-v4']);
    Object.defineProperty(window, 'caches', {
      configurable: true,
      value: { keys: keysMock, delete: deleteMock },
    });

    await clearRuntimeCaches();
    expect(keysMock).toHaveBeenCalledTimes(1);
    expect(deleteMock).toHaveBeenCalledWith('boostup-gh-v4');
    expect(deleteMock).toHaveBeenCalledWith('boostup-gh-runtime-v4');
  });
});
