import { useCallback } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase } from '@/lib/supabase';

export const getPostOrderVideoQueryKey = (userId) => ['user', 'post-order-videos', userId];

const fetchPendingPostOrderVideos = async (userId) => {
  if (!userId) return [];
  const { data, error } = await supabase.rpc('get_pending_post_order_videos');
  if (error) {
    // Gracefully handle pre-migration environments
    if (error.code === '42883' || error.code === 'PGRST202' || error.code === '42P01') {
      console.warn('[PostOrderVideo] RPC not available yet:', error.message);
      return [];
    }
    throw error;
  }
  return Array.isArray(data) ? data : [];
};

export const usePostOrderVideo = (userId) => {
  const queryClient = useQueryClient();
  const queryKey = getPostOrderVideoQueryKey(userId);

  const { data: pendingVideos = [], isLoading, refetch } = useQuery({
    queryKey,
    queryFn: () => fetchPendingPostOrderVideos(userId),
    enabled: Boolean(userId),
    staleTime: 60 * 1000,
    gcTime: 10 * 60 * 1000,
    refetchOnWindowFocus: true,
    refetchOnReconnect: true,
  });

  const enqueuePendingVideo = useCallback(
    (videoWatch) => {
      if (!userId || !videoWatch || !videoWatch.id || videoWatch.completed) return;
      queryClient.setQueryData(queryKey, (prev = []) => {
        const list = Array.isArray(prev) ? prev : [];
        if (list.some((item) => item.id === videoWatch.id)) {
          return list;
        }
        return [videoWatch, ...list];
      });
    },
    [queryClient, queryKey, userId]
  );

  const removeFromPendingCache = useCallback(
    (watchId) => {
      if (!userId || !watchId) return;
      queryClient.setQueryData(queryKey, (prev = []) =>
        Array.isArray(prev) ? prev.filter((item) => item.id !== watchId) : []
      );
    },
    [queryClient, queryKey, userId]
  );

  const saveProgress = useCallback(
    async ({ watchId, watchedSeconds, durationSeconds }) => {
      if (!watchId) return null;
      const { data, error } = await supabase.rpc('update_post_order_video_progress', {
        p_watch_id: watchId,
        p_watched_seconds: watchedSeconds,
        p_duration_seconds: durationSeconds,
      });

      if (error) {
        console.warn('[PostOrderVideo] Failed to save progress:', error.message);
        return null;
      }

      const row = Array.isArray(data) ? data[0] : data;
      if (row) {
        queryClient.setQueryData(queryKey, (prev = []) =>
          Array.isArray(prev)
            ? prev.map((item) =>
                item.id === watchId
                  ? {
                      ...item,
                      watched_seconds: row.watched_seconds,
                      duration_seconds: row.duration_seconds,
                      max_progress: row.max_progress,
                      completed: row.completed,
                    }
                  : item
              )
            : []
        );
      }
      return row || null;
    },
    [queryClient, queryKey]
  );

  const dismissFailedVideo = useCallback(
    async (watchId) => {
      if (!watchId) return false;
      const { data, error } = await supabase.rpc('dismiss_failed_post_order_video', {
        p_watch_id: watchId,
      });
      if (error) {
        console.warn('[PostOrderVideo] Failed to dismiss errored video:', error.message);
        return false;
      }
      removeFromPendingCache(watchId);
      return Boolean(data);
    },
    [removeFromPendingCache]
  );

  return {
    pendingVideos,
    currentVideo: pendingVideos[0] || null,
    isLoading,
    refetch,
    enqueuePendingVideo,
    saveProgress,
    dismissFailedVideo,
    completeAndClose: removeFromPendingCache,
  };
};
