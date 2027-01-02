import {
  isSafeRedirectPath,
  getServiceBuyPath,
  getPackageBuyPath,
  getServiceBuyUrl,
  getPackageBuyUrl,
  savePostAuthRedirect,
  peekPostAuthRedirect,
  consumePostAuthRedirect,
} from './serviceLinks';

describe('serviceLinks helpers', () => {
  beforeEach(() => {
    sessionStorage.clear();
  });

  test('generates service and package buy paths', () => {
    expect(getServiceBuyPath('svc-123')).toBe('/buy/svc-123');
    expect(getPackageBuyPath('pkg-456')).toBe('/buy/package/pkg-456');
    expect(getServiceBuyPath('')).toBe('/dashboard');
    expect(getPackageBuyPath(null)).toBe('/dashboard');
  });

  test('generates full buy URLs using window.location.origin', () => {
    expect(getServiceBuyUrl('svc-123')).toBe(`${window.location.origin}/buy/svc-123`);
    expect(getPackageBuyUrl('pkg-456')).toBe(`${window.location.origin}/buy/package/pkg-456`);
  });

  test('validates safe redirect paths and blocks open redirects', () => {
    expect(isSafeRedirectPath('/buy/svc-123')).toBe(true);
    expect(isSafeRedirectPath('/buy/package/pkg-456')).toBe(true);
    expect(isSafeRedirectPath('/dashboard?service=123')).toBe(true);
    expect(isSafeRedirectPath('//evil.com')).toBe(false);
    expect(isSafeRedirectPath('https://evil.com')).toBe(false);
    expect(isSafeRedirectPath('/auth')).toBe(false);
    expect(isSafeRedirectPath('/auth?next=/dashboard')).toBe(false);
    expect(isSafeRedirectPath('')).toBe(false);
    expect(isSafeRedirectPath(null)).toBe(false);
  });

  test('saves, peeks, and consumes post-auth redirect paths', () => {
    expect(peekPostAuthRedirect()).toBeNull();
    expect(savePostAuthRedirect('/buy/svc-123')).toBe(true);
    expect(peekPostAuthRedirect()).toBe('/buy/svc-123');
    expect(consumePostAuthRedirect()).toBe('/buy/svc-123');
    expect(peekPostAuthRedirect()).toBeNull();
  });

  test('refuses to save unsafe redirect paths', () => {
    expect(savePostAuthRedirect('https://evil.com/phish')).toBe(false);
    expect(peekPostAuthRedirect()).toBeNull();
  });
});
