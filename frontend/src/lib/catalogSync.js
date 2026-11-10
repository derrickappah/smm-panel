import { supabase } from '@/lib/supabase';

/**
 * Catalog cache sync (services + promotion packages).
 *
 * Two independent problems are solved here:
 *
 *  1. INVALIDATION — when an admin creates/updates/deletes/reorders a service or
 *     package, every other open client (and the admin's other tabs) must drop its
 *     cached catalog. Supabase `postgres_changes` alone is NOT enough because
 *     Realtime evaluates RLS against the NEW row: the moment a service is
 *     disabled or flipped to `seller_only`, the row stops matching the user's
 *     SELECT policy and the UPDATE event is never delivered. A role-agnostic
 *     broadcast fixes exactly that case.
 *
 *  2. RETENTION — one shared realtime channel and one BroadcastChannel listener
 *     are created per tab, so mounting/unmounting pages does not churn sockets
 *     and the cache can safely be kept short-lived.
 *
 * Query keys that hold catalog data. Prefix matching means `['services']` also
 * covers role-scoped keys such as `['services', 'seller']`.
 */
export const CATALOG_QUERY_KEYS = [
  ['services'],
  ['promotion-packages'],
  ['landing-pricing-services'],
  // Admin lists are in-memory only, but a second admin should still see changes
  // made by the first one.
  ['admin', 'services'],
  ['admin', 'promotion-packages'],
];

const TOPICS = {
  services: {
    topic: 'services-realtime-dashboard',
    event: 'services_changed',
    tab: 'services_sync',
  },
  promotion_packages: {
    topic: 'promotion-packages-realtime',
    event: 'packages_changed',
    tab: 'promotion_packages_sync',
  },
};

// Module-level singletons: created once, reused for the lifetime of the tab.
let queryClientRef = null;
let syncStarted = false;
const realtimeChannels = {};
let tabChannels = [];

const getQueryClient = () => queryClientRef;

/**
 * Invalidate every cached catalog query (all roles / all surfaces).
 */
export const invalidateCatalogCaches = (queryClient = getQueryClient()) => {
  const client = queryClient || getQueryClient();
  if (!client) return;
  CATALOG_QUERY_KEYS.forEach((queryKey) => {
    client.invalidateQueries({ queryKey });
  });
};

const getChannel = (topic) => {
  if (!realtimeChannels[topic]) {
    realtimeChannels[topic] = supabase.channel(topic);
  }
  return realtimeChannels[topic];
};

/**
 * Publish a cross-client invalidation for a catalog table.
 *
 * Uses the HTTP broadcast endpoint (`httpSend`) instead of a socket `send()`:
 * it does not require being subscribed, never leaks a joined channel, and is
 * delivered even from a tab that is not currently on a catalog page.
 *
 * @param {'services'|'promotion_packages'} table
 */
export const broadcastCatalogChange = (table) => {
  const config = TOPICS[table];
  if (!config) return;

  const payload = { table, timestamp: Date.now() };

  // Same-origin tabs: instant, no auth required.
  try {
    if (typeof window !== 'undefined' && 'BroadcastChannel' in window) {
      const bc = new BroadcastChannel(config.tab);
      bc.postMessage({ type: config.event, ...payload });
      bc.close();
    }
  } catch {
    // Best effort only.
  }

  // Other clients (other browsers / devices).
  try {
    const channel = getChannel(config.topic);
    if (channel && typeof channel.httpSend === 'function') {
      channel.httpSend(config.event, payload).catch(() => {});
    } else if (channel) {
      channel.send({ type: 'broadcast', event: config.event, payload });
    }
  } catch {
    // Best effort only.
  }
};

/**
 * Idempotently start realtime + cross-tab catalog sync for this tab.
 * Safe to call on every render of every hook that consumes catalog data.
 */
export const ensureCatalogSync = (queryClient) => {
  if (queryClient) queryClientRef = queryClient;
  if (syncStarted) return;
  if (!supabase || typeof supabase.channel !== 'function') return;

  syncStarted = true;

  Object.entries(TOPICS).forEach(([table, { topic, event }]) => {
    getChannel(topic)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table },
        () => invalidateCatalogCaches()
      )
      .on(
        'broadcast',
        { event },
        () => invalidateCatalogCaches()
      )
      .subscribe();
  });

  try {
    if (typeof window !== 'undefined' && 'BroadcastChannel' in window) {
      tabChannels = Object.values(TOPICS).map(({ tab }) => {
        const channel = new BroadcastChannel(tab);
        channel.onmessage = () => invalidateCatalogCaches();
        return channel;
      });
    }
  } catch {
    tabChannels = [];
  }
};
