import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useEffect } from 'react';
import { supabase } from '@/lib/supabase';
import { useUserRole } from './useUserRole';
import { broadcastCatalogChange, ensureCatalogSync, invalidateCatalogCaches } from '@/lib/catalogSync';
import {
  isMissingPostOrderVideoColumnError,
  stripPostOrderVideoFieldsOrThrow,
} from '@/lib/postOrderVideoProgress';
import { toast } from 'sonner';

// Fetch all promotion packages
const fetchPromotionPackages = async () => {
  const { data, error } = await supabase
    .from('promotion_packages')
    .select('*')
    .order('display_order', { ascending: true })
    .order('created_at', { ascending: false });

  if (error) throw error;
  return data || [];
};

// Fetch enabled promotion packages (for public display)
const fetchEnabledPromotionPackages = async () => {
  const { data, error } = await supabase
    .from('promotion_packages')
    .select('id, api_service_id, api_service_type, refill_enabled, cancel_enabled, name, description, platform, service_type, price, quantity, is_combo, combo_package_ids, url_type, video_url, display_order, created_at, send_to_telegram')
    .eq('enabled', true)
    .order('display_order', { ascending: true })
    .order('created_at', { ascending: false });

  if (error) throw error;
  return data || [];
};

export const useAdminPromotionPackages = (options = {}) => {
  const { enabled = true } = options;
  const queryClient = useQueryClient();

  // Keep the admin list live too, so a second admin sees changes immediately.
  useEffect(() => {
    ensureCatalogSync(queryClient);
  }, [queryClient]);
  
  // Check role at hook level (cached)
  const { data: userRole, isLoading: roleLoading } = useUserRole();
  const isAdmin = userRole?.isAdmin ?? false;
  
  // Only enable queries if user is admin
  const queryEnabled = enabled && !roleLoading && isAdmin;

  return useQuery({
    queryKey: ['admin', 'promotion-packages'],
    queryFn: fetchPromotionPackages,
    enabled: queryEnabled,
    staleTime: 5 * 60 * 1000, // 5 minutes
    gcTime: 15 * 60 * 1000, // 15 minutes
    placeholderData: (previousData) => previousData,
  });
};

// Hook for fetching enabled packages (public, no admin check)
export const usePromotionPackages = (options = {}) => {
  const { enabled = true } = options;
  const queryClient = useQueryClient();

  useEffect(() => {
    // Starts the shared services + packages realtime/broadcast listeners.
    // Previously packages had NO live sync at all despite being in the
    // realtime publication, so admin package edits never reached open tabs.
    ensureCatalogSync(queryClient);
  }, [queryClient]);

  return useQuery({
    queryKey: ['promotion-packages'],
    queryFn: fetchEnabledPromotionPackages,
    enabled: enabled,
    staleTime: 2 * 60 * 1000, // realtime/broadcast is the fast path, this is the net
    gcTime: 30 * 60 * 1000,
    refetchInterval: 5 * 60 * 1000,
    refetchIntervalInBackground: false,
    refetchOnWindowFocus: true,
    placeholderData: (previousData) => previousData,
    retry: 1,
  });
};

export const useCreatePromotionPackage = () => {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (packageData) => {
      let { data, error } = await supabase
        .from('promotion_packages')
        .insert(packageData)
        .select()
        .single();

      if (error && isMissingPostOrderVideoColumnError(error)) {
        const fallbackPayload = stripPostOrderVideoFieldsOrThrow(packageData, error);
        const retry = await supabase
          .from('promotion_packages')
          .insert(fallbackPayload)
          .select()
          .single();
        data = retry.data;
        error = retry.error;
      }

      if (error) throw error;
      return data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['admin', 'promotion-packages'] });
      invalidateCatalogCaches(queryClient);
      broadcastCatalogChange('promotion_packages');
      toast.success('Promotion package created successfully');
    },
    onError: (error) => {
      toast.error(error.message || 'Failed to create promotion package');
    },
  });
};

export const useUpdatePromotionPackage = () => {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async ({ packageId, updates }) => {
      let { data, error } = await supabase
        .from('promotion_packages')
        .update(updates)
        .eq('id', packageId)
        .select()
        .single();

      if (error && isMissingPostOrderVideoColumnError(error)) {
        const fallbackUpdates = stripPostOrderVideoFieldsOrThrow(updates, error);
        const retry = await supabase
          .from('promotion_packages')
          .update(fallbackUpdates)
          .eq('id', packageId)
          .select()
          .single();
        data = retry.data;
        error = retry.error;
      }

      if (error) throw error;
      return data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['admin', 'promotion-packages'] });
      invalidateCatalogCaches(queryClient);
      broadcastCatalogChange('promotion_packages');
      toast.success('Promotion package updated successfully');
    },
    onError: (error) => {
      toast.error(error.message || 'Failed to update promotion package');
    },
  });
};

export const useDeletePromotionPackage = () => {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (packageId) => {
      const { error } = await supabase
        .from('promotion_packages')
        .delete()
        .eq('id', packageId);

      if (error) throw error;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['admin', 'promotion-packages'] });
      invalidateCatalogCaches(queryClient);
      broadcastCatalogChange('promotion_packages');
      toast.success('Promotion package deleted successfully');
    },
    onError: (error) => {
      toast.error(error.message || 'Failed to delete promotion package');
    },
  });
};

export const useReorderPromotionPackages = () => {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (packageIds) => {
      // packageIds is an array of promotion package IDs in the new order
      const updates = packageIds.map((packageId, index) => ({
        id: packageId,
        display_order: index
      }));

      // Batch update all packages
      const updatePromises = updates.map(({ id, display_order }) =>
        supabase
          .from('promotion_packages')
          .update({ display_order })
          .eq('id', id)
      );

      const results = await Promise.all(updatePromises);

      // Check for errors
      const errors = results.filter(result => result.error);
      if (errors.length > 0) {
        throw new Error(errors[0].error.message || 'Failed to reorder promotion packages');
      }

      return results;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['admin', 'promotion-packages'] });
      invalidateCatalogCaches(queryClient);
      broadcastCatalogChange('promotion_packages');

      toast.success('Promotion packages reordered successfully');
    },
    onError: (error) => {
      toast.error(error.message || 'Failed to reorder promotion packages');
    },
  });
};

