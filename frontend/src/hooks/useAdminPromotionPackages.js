import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { supabase } from '@/lib/supabase';
import { useUserRole } from './useUserRole';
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
    .select('id, name, description, platform, service_type, price, quantity, is_combo, combo_package_ids, url_type, video_url, display_order, created_at, send_to_telegram')
    .eq('enabled', true)
    .order('display_order', { ascending: true })
    .order('created_at', { ascending: false });

  if (error) throw error;
  return data || [];
};

export const useAdminPromotionPackages = (options = {}) => {
  const { enabled = true } = options;
  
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

  return useQuery({
    queryKey: ['promotion-packages'],
    queryFn: fetchEnabledPromotionPackages,
    enabled: enabled,
    staleTime: 15 * 60 * 1000, // 15 minutes — packages change infrequently, admin mutations invalidate
    gcTime: 30 * 60 * 1000, // 30 minutes
    refetchOnWindowFocus: false,
    placeholderData: (previousData) => previousData,
    retry: 1,
  });
};

export const useCreatePromotionPackage = () => {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (packageData) => {
      const { data, error } = await supabase
        .from('promotion_packages')
        .insert(packageData)
        .select()
        .single();

      if (error) throw error;
      return data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['admin', 'promotion-packages'] });
      queryClient.invalidateQueries({ queryKey: ['promotion-packages'] });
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
      const { data, error } = await supabase
        .from('promotion_packages')
        .update(updates)
        .eq('id', packageId)
        .select()
        .single();

      if (error) throw error;
      return data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['admin', 'promotion-packages'] });
      queryClient.invalidateQueries({ queryKey: ['promotion-packages'] });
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
      queryClient.invalidateQueries({ queryKey: ['promotion-packages'] });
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
      queryClient.invalidateQueries({ queryKey: ['promotion-packages'] });

      // Broadcast update across tabs
      try {
        if (typeof window !== 'undefined' && 'BroadcastChannel' in window) {
          const bc = new BroadcastChannel('promotion_packages_sync');
          bc.postMessage({ type: 'packages_reordered', timestamp: Date.now() });
          bc.close();
        }
      } catch (e) {
        // Broadcast best effort
      }

      toast.success('Promotion packages reordered successfully');
    },
    onError: (error) => {
      toast.error(error.message || 'Failed to reorder promotion packages');
    },
  });
};

