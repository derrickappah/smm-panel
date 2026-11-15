import { lazy } from 'react';

const CHUNK_RELOAD_TS_KEY = 'boostup_chunk_reload_ts';
const CHUNK_RELOAD_COOLDOWN_MS = 15000;

/**
 * Returns true if the given error represents a failed dynamic chunk/module fetch,
 * typically caused by a stale index.html/service worker after a new deployment.
 */
export function isChunkLoadError(error) {
  if (!error) return false;
  const name = String(error.name || '');
  const message = String(error.message || '');
  return (
    name === 'ChunkLoadError' ||
    message.includes('ChunkLoadError') ||
    message.includes('Loading chunk') ||
    message.includes('Loading CSS chunk') ||
    message.includes('Failed to fetch dynamically imported module') ||
    message.includes('Importing a module script failed')
  );
}

/**
 * Deletes Cache Storage entries and nudges any waiting service worker so a reload
 * fetches fresh HTML and asset manifests from the network.
 */
export async function clearRuntimeCaches() {
  try {
    if (typeof window !== 'undefined' && 'caches' in window) {
      const cacheNames = await window.caches.keys();
      await Promise.all(cacheNames.map((name) => window.caches.delete(name)));
    }
  } catch {
    // Ignore cache storage errors (e.g. private browsing restrictions)
  }

  try {
    if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
      const registrations = await navigator.serviceWorker.getRegistrations();
      await Promise.all(
        registrations.map(async (reg) => {
          try {
            if (reg.waiting) {
              reg.waiting.postMessage({ type: 'SKIP_WAITING' });
            }
            await reg.unregister();
          } catch {
            // Ignore SW unregister errors
          }
        })
      );
    }
  } catch {
    // Ignore SW enumeration errors
  }
}

/**
 * Attempts to recover from a ChunkLoadError by clearing caches and reloading the page,
 * guarded by a short cooldown so repeated failures fall back to the error UI instead of looping.
 * Returns true if a reload was triggered, false if the cooldown is still active.
 */
export function attemptChunkReload() {
  if (typeof window === 'undefined') return false;

  try {
    const lastAttempt = Number(window.sessionStorage.getItem(CHUNK_RELOAD_TS_KEY) || '0');
    const now = Date.now();
    if (lastAttempt && now - lastAttempt < CHUNK_RELOAD_COOLDOWN_MS) {
      return false;
    }
    window.sessionStorage.setItem(CHUNK_RELOAD_TS_KEY, String(now));
  } catch {
    // Proceed even if sessionStorage is unavailable
  }

  // Bound cache clearing so a hung Cache API never blocks recovery reload.
  Promise.race([
    clearRuntimeCaches(),
    new Promise((resolve) => setTimeout(resolve, 600)),
  ]).finally(() => {
    window.location.reload();
  });

  return true;
}

/**
 * React.lazy wrapper that retries a failed dynamic import once and triggers
 * a cache-clearing reload when a deployment invalidates old chunk hashes.
 */
export function lazyWithRetry(importFn) {
  return lazy(async () => {
    try {
      return await importFn();
    } catch (firstError) {
      if (!isChunkLoadError(firstError)) {
        throw firstError;
      }

      await clearRuntimeCaches();

      try {
        return await importFn();
      } catch (retryError) {
        if (isChunkLoadError(retryError) && attemptChunkReload()) {
          // Keep Suspense pending while the browser reloads to avoid flashing ErrorBoundary.
          return new Promise(() => {});
        }
        throw retryError;
      }
    }
  });
}
