import posthog from 'posthog-js';

const POSTHOG_KEY = process.env.REACT_APP_POSTHOG_KEY || 'phc_D8WJcheonJW79BAmUANFUjuKxoiuaG3edU4M6QHP9abi';
const POSTHOG_HOST = process.env.REACT_APP_POSTHOG_HOST || 'https://us.i.posthog.com';

if (typeof window !== 'undefined' && POSTHOG_KEY) {
  if (!posthog.__loaded && typeof posthog.init === 'function') {
    posthog.init(POSTHOG_KEY, {
      api_host: POSTHOG_HOST,
      person_profiles: 'identified_only',
      capture_pageview: false, // Handled per route in PostHogTracker
      capture_pageleave: true,
      disable_session_recording: true, // Controlled via high-value triggers and 25% sampling
      autocapture: {
        dom_event_allowlist: ['click', 'change', 'submit']
      },
      session_recording: {
        maskAllInputs: true,
        maskTextSelector: '.ph-mask, .mask-text'
      },
      logs: {
        serviceName: 'boostup-gh-web',
        environment: window.location.hostname === 'localhost' ? 'development' : 'production'
      },
      capture_exceptions: {
        capture_unhandled_errors: true,
        capture_unhandled_rejections: true,
        capture_console_errors: false
      },
      persistence: 'localStorage+cookie'
    });
  }
}

/**
 * Triggers session replay for high-value actions (errors, checkouts, orders, dashboard access).
 * PostHog automatically flushes its in-memory buffer so the preceding context is preserved.
 *
 * @param {string} reason - Identifier for why recording was triggered
 */
export function triggerHighValueRecording(reason = 'high_value_action') {
  if (typeof window === 'undefined' || !posthog) return;
  try {
    if (!posthog.sessionRecordingStarted?.()) {
      posthog.startSessionRecording?.(true);
      posthog.capture?.('$recording_triggered', { trigger_reason: reason });
    }
  } catch (err) {
    console.debug('Failed to trigger session recording', err);
  }
}

export default posthog;
