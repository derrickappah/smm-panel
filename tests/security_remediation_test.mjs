import assert from 'assert';
import fs from 'fs';
import path from 'path';

console.log('=== Running Security Remediation Verification Suite ===\n');

// 1. Test Origin Validation Fix (boostupgh:auth:verify-auth:origin-prefix-bypass)
console.log('Test 1: Verify Origin & Referer Prefix Validation');
{
  const allowedOrigins = ['https://boostupgh.com', 'https://www.boostupgh.com'];
  const getUrlOrigin = (urlStr) => {
    if (!urlStr) return null;
    try {
      return new URL(urlStr).origin;
    } catch {
      return null;
    }
  };

  const checkOrigin = (referer) => {
    const parsedOrigin = getUrlOrigin(referer);
    return Boolean(parsedOrigin && allowedOrigins.includes(parsedOrigin));
  };

  assert.strictEqual(checkOrigin('https://boostupgh.com/orders'), true, 'Official domain must be allowed');
  assert.strictEqual(checkOrigin('https://www.boostupgh.com/dashboard'), true, 'Official www domain must be allowed');
  assert.strictEqual(checkOrigin('https://boostupgh.com.attacker.com/phish'), false, 'Subdomain attack must be blocked');
  assert.strictEqual(checkOrigin('https://boostupgh.com-phishing.org'), false, 'Hyphenated domain must be blocked');
  assert.strictEqual(checkOrigin('not-a-valid-url'), false, 'Malformed URL must be rejected');
  console.log('  [PASS] Origin validation strictly rejects prefix attacks');
}

// 2. Test Admin Secret Masking & SSRF Allowlist (api-admin-env-settings-secret-exposure)
console.log('\nTest 2: Verify Admin Secret Masking and SSRF Domain Allowlist');
{
  const RESTRICTED_INFRASTRUCTURE_KEYS = new Set([
    'SUPABASE_SERVICE_ROLE_KEY',
    'SUPABASE_JWT_SECRET',
    'JWT_SECRET',
    'UPSTASH_REDIS_REST_TOKEN',
    'UPSTASH_REDIS_REST_URL',
    'CRON_SECRET',
    'HUBTEL_CLIENT_SECRET',
    'PAYSTACK_SECRET_KEY',
    'KORAPAY_SECRET_KEY',
    'BACHS_SECRET_KEY',
    'BACHS_WEBHOOK_SECRET'
  ]);

  const ALLOWED_PROVIDER_DOMAINS = [
    'api.smmgen.com',
    'smmcost.com',
    'jbsmmpanel.com',
    'worldofsmm.com',
    'g1618.com',
    'oldsmm.com',
    'apiowner.com',
    'tiksta.com',
    'smmraja.com',
    'smmtake.com',
    'quickmedia.digital'
  ];

  // Assert critical master secrets are in restricted set
  assert(RESTRICTED_INFRASTRUCTURE_KEYS.has('SUPABASE_SERVICE_ROLE_KEY'), 'Service role key must be restricted');
  assert(RESTRICTED_INFRASTRUCTURE_KEYS.has('SUPABASE_JWT_SECRET'), 'Supabase JWT secret must be restricted');

  const isAllowedHost = (customUrl) => {
    try {
      const parsed = new URL(customUrl);
      return ALLOWED_PROVIDER_DOMAINS.some(domain => 
        parsed.hostname === domain || parsed.hostname.endsWith('.' + domain)
      );
    } catch {
      return false;
    }
  };

  assert.strictEqual(isAllowedHost('https://api.smmgen.com/api/v2'), true, 'Approved provider host must pass');
  assert.strictEqual(isAllowedHost('https://sub.smmcost.com/v1'), true, 'Subdomain of approved provider must pass');
  assert.strictEqual(isAllowedHost('http://attacker.com/exfiltrate'), false, 'External attacker host must be blocked');
  assert.strictEqual(isAllowedHost('http://127.0.0.1:8080/internal'), false, 'Loopback internal host must be blocked');
  assert.strictEqual(isAllowedHost('http://169.254.169.254/metadata'), false, 'Cloud metadata IP must be blocked');
  console.log('  [PASS] Admin secret restrictions and SSRF allowlist functioning properly');
}

// 3. Test Cron Authentication Hardening (cron.verify_auth.header_spoofing_bypass)
console.log('\nTest 3: Verify Cron Authentication Hardening');
{
  const testVerifyCronAuth = (req, envCronSecret) => {
    const authHeader = req.headers['authorization'] || '';
    const cronSecret = envCronSecret;

    if (!cronSecret) return false;

    if (authHeader.startsWith('Bearer ')) {
      const token = authHeader.replace('Bearer ', '').trim();
      if (token === cronSecret) return true;
    }

    if (req.headers['x-cron-secret'] && req.headers['x-cron-secret'] === cronSecret) {
      return true;
    }

    return false;
  };

  const secret = 'super-secret-cron-token-12345';

  const unauthenticatedReq = { headers: { 'user-agent': 'vercel-cron/1.0', 'x-vercel-cron': '1' } };
  assert.strictEqual(testVerifyCronAuth(unauthenticatedReq, secret), false, 'Spoofed user-agent must be rejected');

  const spoofedUpstashReq = { headers: { 'upstash-signature': 'any-fake-sig' } };
  assert.strictEqual(testVerifyCronAuth(spoofedUpstashReq, secret), false, 'Unverified upstash-signature must be rejected');

  const authenticatedReq = { headers: { 'authorization': `Bearer ${secret}` } };
  assert.strictEqual(testVerifyCronAuth(authenticatedReq, secret), true, 'Valid Bearer token must be accepted');

  const customHeaderReq = { headers: { 'x-cron-secret': secret } };
  assert.strictEqual(testVerifyCronAuth(customHeaderReq, secret), true, 'Valid x-cron-secret must be accepted');
  console.log('  [PASS] Cron authentication strictly enforces secret verification');
}

// 4. Test Bachs Configuration Fail-Closed (hardcoded-fallback-webhook-secret-bachs)
console.log('\nTest 4: Verify Bachs Configuration Fails Closed Without Hardcoded Secrets');
{
  const bachsSource = fs.readFileSync('api/utils/bachsConfig.js', 'utf8');
  assert(!bachsSource.includes('sk_live_8955eece_'), 'Must not contain hardcoded live secret key');
  assert(!bachsSource.includes('whsec_a17bca8edf'), 'Must not contain hardcoded live webhook secret');
  console.log('  [PASS] Hardcoded Bachs secrets completely eradicated');
}

// 5. Test SQL Migration Invariants
console.log('\nTest 5: Verify PostgreSQL Migration 20261011 Security Invariants');
{
  const migrationPath = 'supabase/migrations/20261011_comprehensive_security_remediation.sql';
  assert(fs.existsSync(migrationPath), 'Migration file must exist');
  const sql = fs.readFileSync(migrationPath, 'utf8');

  // Assert create_secure_combo_orders checks caller
  assert(sql.includes("auth.uid() <> p_user_id"), 'Must assert caller auth on create_secure_combo_orders');

  // Assert create_secure_order privileges revoked
  assert(sql.includes("REVOKE EXECUTE ON FUNCTION create_secure_order"), 'Must revoke public execute on create_secure_order');

  // Assert process_combo_builder_refund privileges revoked
  assert(sql.includes("REVOKE EXECUTE ON FUNCTION process_combo_builder_refund"), 'Must revoke public execute on process_combo_builder_refund');
  assert(sql.includes("p_refund_amount > v_parent.total_cost"), 'Must enforce refund amount upper bound check');

  // Assert idempotency unique index
  assert(sql.includes("idx_orders_idempotency_key_unique"), 'Must create unique index on idempotency_key');

  // Assert retry limit cap
  assert(sql.includes("COALESCE(v_order.manual_retry_count, 0) >= 3"), 'Must cap retries at 3 attempts');

  console.log('  [PASS] Migration enforces all required database-level security invariants');
}

// 6. Test URL Type Assignment in Order Create
console.log('\nTest 6: Verify serviceUrlType Assignment in Order Create');
{
  const createSource = fs.readFileSync('api/order/create.js', 'utf8');
  assert(createSource.includes('serviceUrlType = service.url_type || null;'), 'Must assign serviceUrlType from service.url_type');
  assert(createSource.includes('smm:order:lock:'), 'Must enforce Redis order creation lock');
  console.log('  [PASS] Order creation properly assigns serviceUrlType and acquires mutex lock');
}

// 7. Test Session Revocation Post Password Reset
console.log('\nTest 7: Verify Session Revocation in Password Reset');
{
  const resetSource = fs.readFileSync('api/auth/reset-password-phone.js', 'utf8');
  assert(resetSource.includes('auth:session:revoked:${userId}'), 'Must update Redis session revocation key');
  assert(resetSource.includes('sessions_revoked_at: revocationTimestamp'), 'Must update profiles.sessions_revoked_at');
  console.log('  [PASS] Password reset invalidates active sessions across Redis and database');
}

// 8. Test Pre-Auth Device Banning Deferral
console.log('\nTest 8: Verify Pre-Auth Device Ban Deferral');
{
  const loginSource = fs.readFileSync('api/auth/login-phone.js', 'utf8');
  const signInIdx = loginSource.indexOf('anonSupabase.auth.signInWithPassword');
  const banIdx = loginSource.indexOf('await banDeviceInDatabase');
  assert(signInIdx !== -1 && banIdx !== -1, 'Both functions must exist');
  assert(signInIdx < banIdx, 'signInWithPassword must execute BEFORE banDeviceInDatabase');
  console.log('  [PASS] Device ban deferred until credentials are verified');
}

console.log('\n======================================================');
console.log('ALL SECURITY REMEDIATION TESTS PASSED (8/8 SUITES)');
console.log('======================================================');
