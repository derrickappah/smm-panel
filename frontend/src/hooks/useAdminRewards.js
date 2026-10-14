import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { supabase } from '@/lib/supabase';

/**
 * Custom hook for admin reward management
 */

// Fetch all reward claims with optional filters
export function useAdminRewardClaims(filters = {}) {
    return useQuery({
        queryKey: ['admin', 'reward-claims', filters],
        queryFn: async () => {
            let query = supabase
                .from('daily_reward_claims')
                .select(`
          id,
          user_id,
          deposit_total,
          link,
          claim_date,
          reward_type,
          reward_amount,
          created_at,
          status,
          order_id,
          service_id,
          profiles!inner(email, name)
        `)
                .order('created_at', { ascending: false });

            // Apply filters
            if (filters.startDate) {
                query = query.gte('claim_date', filters.startDate);
            }
            if (filters.endDate) {
                query = query.lte('claim_date', filters.endDate);
            }
            if (filters.userId) {
                query = query.eq('user_id', filters.userId);
            }

            const { data, error } = await query.limit(filters.limit || 100);

            if (error) throw error;
            return data;
        },
        staleTime: 2 * 60 * 1000, // 2 minutes
    });
}

// Fetch reward settings
export function useRewardSettings() {
    return useQuery({
        queryKey: ['admin', 'reward-settings'],
        queryFn: async () => {
            const { data, error } = await supabase
                .from('reward_settings')
                .select('id, daily_deposit_limit, likes_amount, views_amount, updated_at')
                .single();

            if (error) throw error;
            return data;
        },
        staleTime: 5 * 60 * 1000, // 5 minutes
    });
}

// Fetch reward setting audit logs
export function useRewardSettingLogs(limit = 20) {
    return useQuery({
        queryKey: ['admin', 'reward-setting-logs', limit],
        queryFn: async () => {
            const { data, error } = await supabase
                .from('reward_setting_logs')
                .select(`
          id,
          admin_id,
          old_value,
          new_value,
          created_at,
          profiles!inner(email, name)
        `)
                .order('created_at', { ascending: false })
                .limit(limit);

            if (error) throw error;
            return data;
        },
        staleTime: 2 * 60 * 1000, // 2 minutes
    });
}

// Fetch all reward tiers
export function useRewardTiers() {
    return useQuery({
        queryKey: ['admin', 'reward-tiers'],
        queryFn: async () => {
            const { data, error } = await supabase
                .from('reward_tiers')
                .select('id, name, required_amount, reward_likes, reward_views, position')
                .order('position', { ascending: true });

            if (error) throw error;
            return data;
        },
        staleTime: 5 * 60 * 1000,
    });
}

// Upsert reward tier (Add or Update)
export function useUpsertRewardTier() {
    const queryClient = useQueryClient();

    return useMutation({
        mutationFn: async (tier) => {
            const { data, error } = await supabase.rpc('admin_upsert_reward_tier', {
                id_param: tier.id || null,
                name_param: tier.name,
                required_amount_param: tier.required_amount,
                reward_likes_param: tier.reward_likes,
                reward_views_param: tier.reward_views,
                position_param: tier.position
            });

            if (error) throw error;
            return data;
        },
        onSuccess: () => {
            queryClient.invalidateQueries({ queryKey: ['admin', 'reward-tiers'] });
        }
    });
}

// Delete reward tier
export function useDeleteRewardTier() {
    const queryClient = useQueryClient();

    return useMutation({
        mutationFn: async (id) => {
            const { data, error } = await supabase.rpc('admin_delete_reward_tier', {
                tier_id_param: id
            });

            if (error) throw error;
            return data;
        },
        onSuccess: () => {
            queryClient.invalidateQueries({ queryKey: ['admin', 'reward-tiers'] });
        }
    });
}

// Fetch reward statistics
export function useRewardStats() {
    return useQuery({
        queryKey: ['admin', 'reward-stats'],
        queryFn: async () => {
            const today = new Date().toISOString().split('T')[0];
            const weekAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString().split('T')[0];
            const monthAgo = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString().split('T')[0];

            const { data: allClaims, error } = await supabase
                .from('daily_reward_claims')
                .select('user_id, deposit_total, claim_date')
                .gte('claim_date', monthAgo);

            if (error) throw error;

            const rows = allClaims || [];
            let claimsTodayCount = 0;
            let claimsThisWeekCount = 0;
            let depositSum = 0;
            const userSet = new Set();

            for (const c of rows) {
                if (c.claim_date === today) claimsTodayCount++;
                if (c.claim_date >= weekAgo) claimsThisWeekCount++;
                if (c.user_id) userSet.add(c.user_id);
                depositSum += parseFloat(c.deposit_total) || 0;
            }

            return {
                claimsToday: claimsTodayCount,
                claimsThisWeek: claimsThisWeekCount,
                uniqueUsers: userSet.size,
                averageDeposit: rows.length > 0 ? depositSum / rows.length : 0
            };
        },
        staleTime: 5 * 60 * 1000, // 5 minutes
    });
}

// Create reward order (Process Claim)
export function useProcessRewardOrder() {
    const queryClient = useQueryClient();

    return useMutation({
        mutationFn: async ({ claimId, serviceId, quantity }) => {
            const { data, error } = await supabase.rpc('admin_create_reward_order', {
                claim_id_param: claimId,
                service_id_param: serviceId,
                quantity_param: quantity
            });

            if (error) throw error;
            return data;
        },
        onSuccess: () => {
            queryClient.invalidateQueries({ queryKey: ['admin', 'reward-claims'] });
            queryClient.invalidateQueries({ queryKey: ['admin', 'reward-stats'] });
        }
    });
}
