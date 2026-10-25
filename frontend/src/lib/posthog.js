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
      autocapture: true,
      persistence: 'localStorage+cookie'
    });
  }
}

export default posthog;
