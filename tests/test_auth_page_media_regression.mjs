import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

console.log('--- Starting AuthPage iOS Safari WebKit Regression Test Suite ---');

let passedTests = 0;
let totalTests = 0;

function test(name, fn) {
  totalTests++;
  try {
    fn();
    console.log(`  [PASS] ${name}`);
    passedTests++;
  } catch (err) {
    console.error(`  [FAIL] ${name}`);
    console.error(err);
    throw err;
  }
}

const authPagePath = path.resolve(__dirname, '../frontend/src/pages/AuthPage.jsx');
assert.ok(fs.existsSync(authPagePath), 'AuthPage.jsx must exist');
const authPageContent = fs.readFileSync(authPagePath, 'utf8');

// Test 1: Verify no media elements or autoplaying iframes on AuthPage
test('AuthPage must not embed active iframes or autoplaying media that trigger WebKit media controls', () => {
  assert.equal(
    authPageContent.includes('<iframe'),
    false,
    'AuthPage must not contain <iframe> embeds that trigger iOS Safari WebKit ModernMediaControls'
  );
  assert.equal(
    authPageContent.includes('<video'),
    false,
    'AuthPage must not contain native <video> elements on initial render'
  );
  assert.equal(
    authPageContent.includes('autoplay=1'),
    false,
    'AuthPage must not contain autoplaying video parameters'
  );
});

// Test 2: Verify safe static YouTube preview link exists
test('AuthPage must use static YouTube image preview with external navigation', () => {
  assert.ok(
    authPageContent.includes('https://img.youtube.com/vi/QopnbFUUvdM/'),
    'AuthPage must render a static YouTube video thumbnail image'
  );
  assert.ok(
    authPageContent.includes('https://youtu.be/QopnbFUUvdM'),
    'AuthPage must retain the anchor link to the demo video'
  );
  assert.ok(
    authPageContent.includes('target="_blank"'),
    'YouTube video link must open in a new tab'
  );
});

// Test 3: Verify no EmptyRanges or arbitrary global polyfills exist in frontend codebase
test('Frontend codebase must not contain arbitrary EmptyRanges global definitions or references', () => {
  const indexJsPath = path.resolve(__dirname, '../frontend/src/index.js');
  const indexContent = fs.readFileSync(indexJsPath, 'utf8');
  assert.equal(
    indexContent.includes('window.EmptyRanges'),
    false,
    'Must not inject arbitrary global EmptyRanges on window'
  );
  assert.equal(
    authPageContent.includes('EmptyRanges'),
    false,
    'AuthPage must not reference EmptyRanges'
  );
});

// Test 4: Verify authentication forms and logic remain intact
test('AuthPage retains all critical authentication functions and imports', () => {
  assert.ok(authPageContent.includes('supabase.auth.signInWithPassword'), 'signInWithPassword must be present');
  assert.ok(authPageContent.includes('supabase.auth.signUp'), 'signUp must be present');
  assert.ok(authPageContent.includes('login-phone'), 'phone login must be present');
  assert.ok(authPageContent.includes('verify-otp'), 'verify-otp must be present');
  assert.ok(authPageContent.includes('send-otp'), 'send-otp must be present');
  assert.ok(authPageContent.includes('InputOTP'), 'InputOTP component must be present');
  assert.ok(authPageContent.includes('Turnstile'), 'Turnstile CAPTCHA must be present');
});

console.log(`\nAll ${passedTests}/${totalTests} regression tests passed successfully!`);
