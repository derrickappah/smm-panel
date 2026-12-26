import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { supabase } from '@/lib/supabase';
import { toast } from 'sonner';

export const LIFETIME_REWARDS_QUERY_KEY = ['lifetime-rewards-progress'];

export function useLifetimeRewards(enabled = true) {
  return useQuery({
    queryKey: LIFETIME_REWARDS_QUERY_KEY,
    queryFn: async () => {
      const { data, error } = await supabase.rpc('get_lifetime_reward_progress');
      if (error) throw error;
      return data;
    },
    enabled,
    staleTime: 30 * 1000,
    refetchOnWindowFocus: true,
  });
}

export function useClaimLifetimeReward() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (tierId) => {
      const { data, error } = await supabase.rpc('claim_lifetime_reward', {
        p_tier_id: tierId,
      });
      if (error) throw new Error(error.message || 'Failed to claim reward');
      return data;
    },
    onSuccess: (data) => {
      toast.success(data?.message || 'Reward claimed and added to your balance!');
      queryClient.invalidateQueries({ queryKey: LIFETIME_REWARDS_QUERY_KEY });
      queryClient.invalidateQueries({ queryKey: ['user'] });
      queryClient.invalidateQueries({ queryKey: ['profile'] });
      queryClient.invalidateQueries({ queryKey: ['transactions'] });
      // Notify App.js / Dashboard to refresh user balance if they listen to custom event
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('balance-updated', { detail: { newBalance: data?.new_balance } }));
      }
    },
    onError: (error) => {
      toast.error(error?.message || 'Could not claim reward');
    },
  });
}
