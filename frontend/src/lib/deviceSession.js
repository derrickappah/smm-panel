/**
 * Client-Side Device Session Manager
 * 
 * Manages device initialization, cookie synchronization, and secondary localStorage signal.
 * NOTE: LocalStorage is a secondary consistency signal and NOT authoritative.
 */

import { supabase } from './supabase';

const CLIENT_DEVICE_SIGNAL_KEY = 'device_id_client';

/**
 * Initialize or synchronize device session with backend
 * @param {string} [explicitToken=null] - Optional access token
 * @returns {Promise<{ success: boolean, isBanned: boolean, clientSignal?: string }>}
 */
export async function initDeviceSession(explicitToken = null) {
  try {
    // Optimization: Skip calling serverless function if visitor is unauthenticated and already has initialized device signal
    if (!explicitToken && typeof window !== 'undefined') {
      const cachedSignal = localStorage.getItem(CLIENT_DEVICE_SIGNAL_KEY);
      if (cachedSignal) {
        return { success: true, isBanned: false, clientSignal: cachedSignal };
      }
    }

    // Optimization: Skip redundant API calls if this device already synced within 2 hours (survives tab reopen & JWT refresh)
    if (explicitToken && typeof window !== 'undefined') {
      const lastSynced = localStorage.getItem('device_session_synced_at');
      const hasSignal = localStorage.getItem(CLIENT_DEVICE_SIGNAL_KEY);
      if (hasSignal && lastSynced && (Date.now() - Number(lastSynced)) < 2 * 60 * 60 * 1000) {
        return { success: true, isBanned: false, clientSignal: hasSignal };
      }
    }

    let authHeader = {};
    if (explicitToken) {
      authHeader = { Authorization: `Bearer ${explicitToken}` };
    }

    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 3500); // 3.5s timeout safety

    const response = await fetch('/api/auth/device-session', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...authHeader
      },
      credentials: 'include', // Crucial: send & receive HttpOnly cookies
      signal: controller.signal
    });
    clearTimeout(timeoutId);

    const data = await response.json();

    if (response.status === 403 || data.isBanned) {
      return { success: false, isBanned: true };
    }

    if (explicitToken && typeof window !== 'undefined') {
      localStorage.setItem('device_session_synced_at', String(Date.now()));
    }

    if (data.clientSignal) {
      const previousSignal = localStorage.getItem(CLIENT_DEVICE_SIGNAL_KEY);
      if (previousSignal && previousSignal !== data.clientSignal) {
        console.debug('[DeviceSession] Client signal synchronized');
      }
      localStorage.setItem(CLIENT_DEVICE_SIGNAL_KEY, data.clientSignal);
    }

    return {
      success: !!data.success,
      isBanned: false,
      clientSignal: data.clientSignal
    };
  } catch (error) {
    console.warn('[DeviceSession] Non-blocking init warning:', error.message);
    return { success: false, isBanned: false };
  }
}

/**
 * Pre-action verification to check if device is restricted
 * @returns {Promise<boolean>} true if allowed, false if restricted
 */
export async function checkDeviceAllowed() {
  try {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 3500);

    const res = await fetch('/api/auth/check-device', {
      method: 'GET',
      credentials: 'include',
      signal: controller.signal
    });
    clearTimeout(timeoutId);

    const data = await res.json();
    return data.allowed !== false && !data.isBanned;
  } catch (e) {
    return true; // Fail open for network glitches on client pre-check; backend verifyAuth strictly enforces
  }
}

/**
 * Pre-login verification to check if target account or current device is banned
 * @param {string} email - Email being logged into
 * @returns {Promise<boolean>} true if allowed, false if restricted
 */
export async function checkLoginAllowed(identifier) {
  try {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 3500);

    const res = await fetch('/api/auth/check-login-account', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify({ identifier, email: identifier }),
      signal: controller.signal
    });
    clearTimeout(timeoutId);

    const data = await res.json();
    return data.allowed !== false && !data.isBanned;
  } catch (e) {
    return true;
  }
}
