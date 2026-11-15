import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');

let passed = 0;
let total = 0;

async function test(name, fn) {
  total++;
  try {
    await fn();
    console.log(`  [PASS] ${name}`);
    passed++;
  } catch (err) {
    console.error(`  [FAIL] ${name}`);
    console.error(err);
    process.exitCode = 1;
  }
}

console.log('--- Running Chunk Recovery & CSP Regression Suite ---');

await test('vercel.json is valid JSON and allows required CSP origins without stale HTML caching', () => {
  const vercelPath = path.join(rootDir, 'vercel.json');
  const vercel = JSON.parse(fs.readFileSync(vercelPath, 'utf8'));

  const indexHeaderRule = vercel.headers.find((h) => h.source === '/(|index\\\\.html)' || h.source === '/(|index\\.html)');
  assert.ok(indexHeaderRule, 'Expected /(|index\\.html) header rule in vercel.json');

  const cacheHeader = indexHeaderRule.headers.find((h) => h.key === 'Cache-Control');
  assert.ok(cacheHeader, 'Expected Cache-Control header on index.html rule');
  assert.equal(cacheHeader.value, 'public, max-age=0, must-revalidate');
  assert.equal(cacheHeader.value.includes('stale-while-revalidate'), false);

  const cspRules = vercel.headers
    .map((rule) => rule.headers.find((h) => h.key === 'Content-Security-Policy')?.value)
    .filter(Boolean);

  assert.equal(cspRules.length, 2, 'Expected CSP headers on both index.html and catch-all rules');
  for (const csp of cspRules) {
    assert.ok(csp.includes('https://static.cloudflareinsights.com'), 'script-src must allow Cloudflare Insights');
    assert.ok(csp.includes('https://paystack.com'), 'style-src must allow Paystack stylesheet');
    assert.ok(csp.includes('https://checkout.paystack.com'), 'frame-src/connect-src must allow Paystack checkout');
    assert.ok(csp.includes('https://ipapi.co'), 'connect-src must allow ipapi.co');
    assert.ok(csp.includes('https://www.google.com'), 'connect-src must allow www.google.com for GA4');
  }
});

await test('sw.js bypasses HTTP cache for navigation documents and blocks caching non-JS/CSS error pages', () => {
  const swPath = path.join(rootDir, 'frontend/public/sw.js');
  const sw = fs.readFileSync(swPath, 'utf8');

  assert.ok(sw.includes("cache: 'no-store'"), 'sw.js should fetch documents with cache: no-store');
  assert.ok(sw.includes("contentType.includes('text/plain')"), 'sw.js should never cache text/plain responses for JS/CSS chunks');
  assert.ok(sw.includes("SKIP_WAITING"), 'sw.js should handle SKIP_WAITING message');
});

await test('App.js eagerly loads AuthPage and uses lazyWithRetry for secondary route chunks', () => {
  const appPath = path.join(rootDir, 'frontend/src/App.js');
  const ebPath = path.join(rootDir, 'frontend/src/components/ErrorBoundary.jsx');
  const app = fs.readFileSync(appPath, 'utf8');
  const eb = fs.readFileSync(ebPath, 'utf8');

  assert.ok(app.includes('import AuthPage from "@/pages/AuthPage"'), 'AuthPage must be eagerly imported so logout never fails on a stale chunk');
  assert.ok(app.includes('lazyWithRetry(() => import("@/pages/Dashboard"))'), 'Secondary routes must use lazyWithRetry');
  assert.equal(app.includes('= lazy('), false, 'App.js should not use bare React.lazy without retry');
  assert.ok(eb.includes('attemptChunkReload'), 'ErrorBoundary must use attemptChunkReload');
  assert.ok(eb.includes('clearRuntimeCaches'), 'ErrorBoundary must clear runtime caches on reset');
});

await test('UserPresenceTracker checks authenticated session before calling geolocation API', () => {
  const trackerPath = path.join(rootDir, 'frontend/src/components/UserPresenceTracker.jsx');
  const tracker = fs.readFileSync(trackerPath, 'utf8');

  const sessionIdx = tracker.indexOf('await supabase.auth.getSession()');
  const geoIdx = tracker.indexOf('await getUserLocation()');
  assert.ok(sessionIdx !== -1 && geoIdx !== -1, 'Expected both getSession and getUserLocation calls');
  assert.ok(sessionIdx < geoIdx, 'getSession must be checked before calling getUserLocation');
});

await test('chunkRecovery.js detects chunk errors and enforces reload cooldown cleanly', () => {
  const crPath = path.join(rootDir, 'frontend/src/lib/chunkRecovery.js');
  const cr = fs.readFileSync(crPath, 'utf8');

  assert.ok(cr.includes('ChunkLoadError'), 'Must check ChunkLoadError');
  assert.ok(cr.includes('Loading chunk'), 'Must check Loading chunk');
  assert.ok(cr.includes('Failed to fetch dynamically imported module'), 'Must check Vite/browser dynamic import errors');
  assert.ok(cr.includes('CHUNK_RELOAD_COOLDOWN_MS'), 'Must use time-bounded cooldown instead of permanent session lock');
});

console.log(`\nPassed ${passed}/${total} checks.`);
