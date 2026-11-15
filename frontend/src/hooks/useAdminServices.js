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

// Fetch all services
const fetchServices = async () => {
  // Try with rate_unit, video_url, post_order_video_*, and auto_complete_* first, fallback if columns don't exist
  let { data, error } = await supabase
    .from('services')
    .select('id, name, description, video_url, post_order_video_url, post_order_video_title, post_order_video_enabled, auto_complete_enabled, auto_complete_minutes, rate, rate_unit, platform, enabled, min_quantity, max_quantity, service_type, smmgen_service_id, smmcost_service_id, jbsmmpanel_service_id, worldofsmm_service_id, g1618_service_id, oldsmm_service_id, apiowner_service_id, tiksta_service_id, smmraja_service_id, smmtake_service_id, quickmedia_service_id, custom_provider_service_ids, display_order, created_at, is_combo, combo_service_ids, combo_smmgen_service_ids, seller_only, send_to_telegram, send_to_pc')
    .order('display_order', { ascending: true })
    .order('created_at', { ascending: false });

  // If newer columns don't exist yet, try fallback without missing columns
  if (
    error &&
    (error.message?.includes('rate_unit') ||
      error.message?.includes('video_url') ||
      error.message?.includes('post_order_video') ||
      error.message?.includes('auto_complete') ||
      error.code === '42703')
  ) {
    console.warn('Column not found in services, fetching with fallback:', error.message);
    const fallbackResult = await supabase
      .from('services')
      .select('id, name, description, rate, platform, enabled, min_quantity, max_quantity, service_type, smmgen_service_id, smmcost_service_id, jbsmmpanel_service_id, worldofsmm_service_id, g1618_service_id, oldsmm_service_id, apiowner_service_id, tiksta_service_id, smmraja_service_id, smmtake_service_id, quickmedia_service_id, custom_provider_service_ids, display_order, created_at, is_combo, combo_service_ids, combo_smmgen_service_ids, seller_only, send_to_telegram, send_to_pc')
      .order('display_order', { ascending: true })
      .order('created_at', { ascending: false });

    if (fallbackResult.error) throw fallbackResult.error;

    // Add defaults for backward compatibility
    return (fallbackResult.data || []).map(service => ({
      ...service,
      rate_unit: 1000,
      video_url: service.video_url || null,
      auto_complete_enabled: service.auto_complete_enabled === true,
      auto_complete_minutes: service.auto_complete_minutes ?? 1,
    }));
  }

  if (error) throw error;
  return data || [];
};

export const useAdminServices = (options = {}) => {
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
    queryKey: ['admin', 'services'],
    queryFn: fetchServices,
    enabled: queryEnabled,
    staleTime: 5 * 60 * 1000, // 5 minutes
    gcTime: 15 * 60 * 1000, // 15 minutes
    placeholderData: (previousData) => previousData,
  });
};

const broadcastServicesChange = () => {
  // Pushes a role-agnostic invalidation to this tab, the admin's other tabs and
  // every other open client (see lib/catalogSync.js for why postgres_changes
  // alone cannot deliver disable/seller_only changes).
  broadcastCatalogChange('services');
};

export const useCreateService = () => {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (serviceData) => {
      // If display_order is not provided, set it to max + 1
      if (serviceData.display_order === undefined) {
        const { data: existingServices } = await supabase
          .from('services')
          .select('display_order')
          .order('display_order', { ascending: false })
          .limit(1);

        const maxOrder = existingServices && existingServices.length > 0
          ? existingServices[0].display_order
          : -1;
        serviceData.display_order = maxOrder + 1;
      }

      let { data, error } = await supabase
        .from('services')
        .insert(serviceData)
        .select()
        .single();

      if (error && isMissingPostOrderVideoColumnError(error)) {
        const fallbackPayload = stripPostOrderVideoFieldsOrThrow(serviceData, error);
        const retry = await supabase
          .from('services')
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
      queryClient.invalidateQueries({ queryKey: ['admin', 'services'] });
      invalidateCatalogCaches(queryClient); // user-facing catalog (all roles/surfaces)
      broadcastServicesChange();
      toast.success('Service created successfully');
    },
    onError: (error) => {
      toast.error(error.message || 'Failed to create service');
    },
  });
};

export const useUpdateService = () => {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async ({ serviceId, updates }) => {
      let { data, error } = await supabase
        .from('services')
        .update(updates)
        .eq('id', serviceId)
        .select()
        .single();

      if (error && isMissingPostOrderVideoColumnError(error)) {
        const fallbackUpdates = stripPostOrderVideoFieldsOrThrow(updates, error);
        const retry = await supabase
          .from('services')
          .update(fallbackUpdates)
          .eq('id', serviceId)
          .select()
          .single();
        data = retry.data;
        error = retry.error;
      }

      if (error) throw error;
      return data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['admin', 'services'] });
      invalidateCatalogCaches(queryClient); // user-facing catalog (all roles/surfaces)
      broadcastServicesChange();
      toast.success('Service updated successfully');
    },
    onError: (error) => {
      toast.error(error.message || 'Failed to update service');
    },
  });
};

export const useDeleteService = () => {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (serviceId) => {
      const { error } = await supabase
        .from('services')
        .delete()
        .eq('id', serviceId);

      if (error) throw error;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['admin', 'services'] });
      invalidateCatalogCaches(queryClient); // user-facing catalog (all roles/surfaces)
      broadcastServicesChange();
      toast.success('Service deleted successfully');
    },
    onError: (error) => {
      toast.error(error.message || 'Failed to delete service');
    },
  });
};

export const useReorderServices = () => {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (serviceIds) => {
      // serviceIds is an array of service IDs in the new order
      // We need to update each service's display_order to match its position in the array
      const updates = serviceIds.map((serviceId, index) => ({
        id: serviceId,
        display_order: index
      }));

      // Batch update all services
      const updatePromises = updates.map(({ id, display_order }) =>
        supabase
          .from('services')
          .update({ display_order })
          .eq('id', id)
      );

      const results = await Promise.all(updatePromises);

      // Check for errors
      const errors = results.filter(result => result.error);
      if (errors.length > 0) {
        throw new Error(errors[0].error.message || 'Failed to reorder services');
      }

      return results;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['admin', 'services'] });
      invalidateCatalogCaches(queryClient); // user-facing catalog (all roles/surfaces)
      broadcastServicesChange();
      toast.success('Services reordered successfully');
    },
    onError: (error) => {
      toast.error(error.message || 'Failed to reorder services');
    },
  });
};


