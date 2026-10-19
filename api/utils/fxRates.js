/**
 * Centralized Live FX Rate Service for GHS -> NGN conversions
 * Caches live interbank rates with a 15-minute TTL and applies a 2% buffer.
 */

let cachedRate = null;
let lastFetchTime = 0;
const CACHE_TTL_MS = 15 * 60 * 1000; // 15 minutes
const DEFAULT_FALLBACK_RATE = 115.0; // Realistic emergency fallback rate
const BUFFER_PERCENT = 0.02; // +2% safety & fee buffer

export async function getGhsToNgnRate() {
  const now = Date.now();
  if (cachedRate && (now - lastFetchTime) < CACHE_TTL_MS) {
    return cachedRate;
  }

  try {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 4000);

    const res = await fetch('https://open.er-api.com/v6/latest/GHS', {
      signal: controller.signal
    });
    clearTimeout(timeoutId);

    if (res.ok) {
      const data = await res.json();
      if (data && data.rates && typeof data.rates.NGN === 'number' && data.rates.NGN > 0) {
        const rawRate = data.rates.NGN;
        const rateWithBuffer = parseFloat((rawRate * (1 + BUFFER_PERCENT)).toFixed(2));
        
        cachedRate = {
          rawRate,
          rateWithBuffer,
          bufferPercent: BUFFER_PERCENT,
          updatedAt: new Date(now).toISOString()
        };
        lastFetchTime = now;
        return cachedRate;
      }
    }
  } catch (err) {
    console.warn('[FX Rates] Error fetching live GHS to NGN rate, using fallback/cached rate:', err.message);
  }

  // Fallback if network call fails or timed out
  if (cachedRate) {
    return cachedRate;
  }

  return {
    rawRate: DEFAULT_FALLBACK_RATE,
    rateWithBuffer: parseFloat((DEFAULT_FALLBACK_RATE * (1 + BUFFER_PERCENT)).toFixed(2)),
    bufferPercent: BUFFER_PERCENT,
    isFallback: true,
    updatedAt: new Date(now).toISOString()
  };
}
