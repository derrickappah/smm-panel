import { QueryClient, defaultShouldDehydrateQuery } from '@tanstack/react-query';
import { persistQueryClient } from '@tanstack/react-query-persist-client';
import { createSyncStoragePersister } from '@tanstack/query-sync-storage-persister';

// Create a query client with optimized defaults for admin dashboard
export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 5 * 60 * 1000, // 5 minutes - data is fresh for 5 minutes
      gcTime: 24 * 60 * 60 * 1000, // 24 hours - keep in cache much longer for persistence
      refetchOnWindowFocus: false, // Don't refetch on window focus
      refetchOnReconnect: true, // Refetch on reconnect
      refetchOnMount: true, // Refetch on mount (but use cached data if fresh)
      retry: 1, // Only retry once on failure
      retryDelay: 1000, // Wait 1 second before retry
      // Enable background refetching for better UX
      networkMode: 'online',
    },
    mutations: {
      retry: 1, // Retry mutations once on failure
      retryDelay: 1000,
      networkMode: 'online',
    },
  },
});

// Configure persistence to localStorage
if (typeof window !== 'undefined') {
  // Proactively purge legacy/corrupted cache before hydration
  try {
    const rawCache = window.localStorage.getItem('REACT_QUERY_OFFLINE_CACHE');
    if (
      rawCache &&
      (rawCache.includes('"status":"pending"') ||
        rawCache.includes('"promise":{') ||
        rawCache.includes('"buster":"v1"') ||
        rawCache.includes('"buster":"v2"') ||
        rawCache.includes('"buster":"v3"'))
    ) {
      window.localStorage.removeItem('REACT_QUERY_OFFLINE_CACHE');
    }
  } catch {
    // Ignore environments with restricted storage access
  }

  const localStoragePersister = createSyncStoragePersister({
    storage: window.localStorage,
    deserialize: (cachedString) => {
      try {
        const parsed = JSON.parse(cachedString);
        if (parsed?.clientState?.queries && Array.isArray(parsed.clientState.queries)) {
          // Strictly retain only completed queries with no dangling promise objects
          parsed.clientState.queries = parsed.clientState.queries.filter(
            (q) => q?.state?.status === 'success' && !q?.promise
          );
        }
        return parsed;
      } catch (e) {
        console.warn('Failed to parse react-query offline cache, discarding:', e);
        return undefined;
      }
    },
  });

  persistQueryClient({
    queryClient,
    persister: localStoragePersister,
    maxAge: 1000 * 60 * 60 * 24, // 24 hours
    buster: 'v4', // v4: role-scoped catalog keys stored in the persisted cache
    dehydrateOptions: {
      shouldDehydrateQuery: (query) => {
        // MUST only dehydrate queries that succeeded.
        // Never dehydrate pending queries, as JSON.stringify turns promises into {} which crashes hydration with 'e.then is not a function'
        const isSuccess = defaultShouldDehydrateQuery(query);
        const isNotAdmin = !query.queryKey.some(
          (k) => typeof k === 'string' && k.toLowerCase().includes('admin')
        );
        return isSuccess && isNotAdmin;
      },
    },
  });
}


