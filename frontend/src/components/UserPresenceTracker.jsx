import { useEffect, useRef } from 'react';
import { useLocation } from 'react-router-dom';
import { supabase, isConfigured } from '@/lib/supabase';

// Geolocation helper with browser timezone fallback
const getUserLocation = async () => {
  const cacheKey = 'boostup_presence_geo';
  const cached = sessionStorage.getItem(cacheKey);
  if (cached) {
    try {
      return JSON.parse(cached);
    } catch (e) {}
  }

  try {
    const res = await fetch('https://ipapi.co/json/');
    if (res.ok) {
      const data = await res.json();
      const locationData = {
        country: data.country_name || 'Unknown',
        country_code: data.country_code || 'UN',
        city: data.city || 'Unknown',
        region: data.region || 'Unknown',
        timezone: data.timezone || Intl.DateTimeFormat().resolvedOptions().timeZone
      };
      sessionStorage.setItem(cacheKey, JSON.stringify(locationData));
      return locationData;
    }
  } catch (err) {
    console.warn('[Presence Tracker] Geolocation API lookup failed, using browser defaults:', err.message);
  }

  // Fallback to local browser details
  const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  const parts = tz.split('/');
  const country = parts[0] || 'Unknown';
  const city = parts[1] ? parts[1].replace('_', ' ') : 'Unknown';

  return {
    country: country,
    country_code: 'UN',
    city: city,
    region: '',
    timezone: tz
  };
};

// Unique Guest session generator
const getGuestId = () => {
  const storageKey = 'boostup_guest_id';
  let guestId = localStorage.getItem(storageKey);
  if (!guestId) {
    guestId = 'guest_' + Math.random().toString(36).substr(2, 9);
    localStorage.setItem(storageKey, guestId);
  }
  return guestId;
};

// Device metadata extractor
const getDeviceDetails = () => {
  const ua = navigator.userAgent;
  let device = 'Desktop';
  if (/mobile/i.test(ua)) device = 'Mobile';
  else if (/tablet|ipad|playbook|silk/i.test(ua)) device = 'Tablet';

  let browser = 'Unknown Browser';
  if (ua.indexOf('Chrome') > -1) browser = 'Chrome';
  else if (ua.indexOf('Safari') > -1) browser = 'Safari';
  else if (ua.indexOf('Firefox') > -1) browser = 'Firefox';
  else if (ua.indexOf('MSIE') > -1 || !!document.documentMode === true) browser = 'IE';

  return { device, browser };
};

export default function UserPresenceTracker() {
  const location = useLocation();
  const channelRef = useRef(null);
  const basePayloadRef = useRef(null);
  const isSubscribedRef = useRef(false);
  const lastTrackedTimeRef = useRef(0);
  const debounceTimerRef = useRef(null);

  // 1. Establish presence channel once on mount
  useEffect(() => {
    if (!isConfigured) return;

    let active = true;
    let channel = null;

    const setupPresence = async () => {
      const { data: { session } } = await supabase.auth.getSession();
      if (!active || !session?.user) return; // Skip geolocation & realtime websocket channel for anonymous guests

      const geo = await getUserLocation();
      if (!active) return;

      const device = getDeviceDetails();

      let trackerKey = '';
      let trackerPayload = {};

      if (session?.user) {
        const userId = session.user.id;
        const email = session.user.email || '';

        // Cache profile name/role in sessionStorage to avoid querying profiles on every reload
        let cachedProfile = null;
        try {
          const userProfileRaw = sessionStorage.getItem('boostup_cached_user_profile');
          if (userProfileRaw) {
            const parsed = JSON.parse(userProfileRaw);
            if (parsed && (parsed.id === userId || !parsed.id)) {
              cachedProfile = { name: parsed.name, role: parsed.role };
            }
          }
          if (!cachedProfile) {
            const rawPresence = sessionStorage.getItem(`user_presence_profile_${userId}`) || sessionStorage.getItem(`boostup_presence_profile_${userId}`);
            if (rawPresence) cachedProfile = JSON.parse(rawPresence);
          }
        } catch {}

        if (!cachedProfile) {
          const { data: profile } = await supabase
            .from('profiles')
            .select('name, role')
            .eq('id', userId)
            .single();
          if (profile) {
            cachedProfile = profile;
            try {
              sessionStorage.setItem(`boostup_presence_profile_${userId}`, JSON.stringify(profile));
              sessionStorage.setItem(`user_presence_profile_${userId}`, JSON.stringify(profile));
            } catch {}
          }
        }

        trackerKey = userId;
        trackerPayload = {
          user_id: userId,
          email: email,
          name: cachedProfile?.name || email.split('@')[0],
          role: cachedProfile?.role || 'user',
          is_guest: false,
          current_page: window.location.pathname,
          city: geo.city,
          country: geo.country,
          country_code: geo.country_code,
          device: device.device,
          browser: device.browser,
          last_active: new Date().toISOString()
        };
      } else {
        const guestId = getGuestId();
        trackerKey = guestId;
        trackerPayload = {
          user_id: guestId,
          email: 'Anonymous Guest',
          name: 'Guest',
          role: 'guest',
          is_guest: true,
          current_page: window.location.pathname,
          city: geo.city,
          country: geo.country,
          country_code: geo.country_code,
          device: device.device,
          browser: device.browser,
          last_active: new Date().toISOString()
        };
      }

      basePayloadRef.current = trackerPayload;

      channel = supabase.channel('online-users', {
        config: {
          presence: {
            key: trackerKey,
          },
        },
      });

      channelRef.current = channel;

      channel.subscribe(async (status) => {
        if (status === 'SUBSCRIBED' && active) {
          isSubscribedRef.current = true;
          lastTrackedTimeRef.current = Date.now();
          await channel.track({
            ...basePayloadRef.current,
            current_page: window.location.pathname,
            last_active: new Date().toISOString()
          }).catch((err) => {
            console.warn('[Presence Tracker] Initial track error:', err?.message);
          });
        }
      });
    };

    setupPresence();

    return () => {
      active = false;
      isSubscribedRef.current = false;
      if (debounceTimerRef.current) {
        clearTimeout(debounceTimerRef.current);
      }
      if (channel) {
        supabase.removeChannel(channel);
      }
    };
  }, []);

  // 2. Throttled/Debounced track update on route change (protects against ClientPresenceRateLimitReached)
  // Supabase Realtime limits presence updates to max 5 calls per 30 seconds per channel.
  useEffect(() => {
    if (!isSubscribedRef.current || !channelRef.current || !basePayloadRef.current) return;

    if (debounceTimerRef.current) {
      clearTimeout(debounceTimerRef.current);
    }

    const MIN_INTERVAL_MS = 7000; // 7s cooldown ensures <= 4 calls per 30s
    const elapsed = Date.now() - lastTrackedTimeRef.current;

    const executeTrack = () => {
      if (!isSubscribedRef.current || !channelRef.current || !basePayloadRef.current) return;
      lastTrackedTimeRef.current = Date.now();
      channelRef.current.track({
        ...basePayloadRef.current,
        current_page: location.pathname,
        last_active: new Date().toISOString()
      }).catch((err) => {
        console.warn('[Presence Tracker] Route track error:', err?.message);
      });
    };

    if (elapsed >= MIN_INTERVAL_MS) {
      // Allow a short 500ms debounce to batch any rapid consecutive redirects
      debounceTimerRef.current = setTimeout(executeTrack, 500);
    } else {
      // Delay until remaining cooldown expires
      debounceTimerRef.current = setTimeout(executeTrack, MIN_INTERVAL_MS - elapsed);
    }

    return () => {
      if (debounceTimerRef.current) {
        clearTimeout(debounceTimerRef.current);
      }
    };
  }, [location.pathname]);

  return null;
}
