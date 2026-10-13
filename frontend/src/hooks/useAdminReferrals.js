import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { supabase } from '@/lib/supabase';
import { useUserRole } from './useUserRole';
import { toast } from 'sonner';

// 1. Fetch all referral relationships
const fetchReferrals = async () => {
  const { data: referralsData, error } = await supabase
    .from('referrals')
    .select('*, referrer:referrer_id(name, email), referee:referee_id(name, email)')
    .order('created_at', { ascending: false })
    .range(0, 99999);

  if (error) throw error;
  return referralsData || [];
};

// 2. Fetch all referral wallets
const fetchReferralWallets = async () => {
  const { data, error } = await supabase
    .from('referral_wallets')
    .select('*, profiles:user_id(name, email)')
    .order('balance', { ascending: false })
    .range(0, 99999);

  if (error) throw error;
  return data || [];
};

// 3. Fetch all referral transactions
const fetchReferralTransactions = async () => {
  const { data, error } = await supabase
    .from('referral_transactions')
    .select('*, profiles:user_id(name, email)')
    .order('created_at', { ascending: false })
    .range(0, 99999);

  if (error) throw error;
  return data || [];
};

export const useAdminReferrals = () => {
  const { data: userRole } = useUserRole();
  return useQuery({
    queryKey: ['admin', 'referrals'],
    queryFn: fetchReferrals,
    enabled: !!userRole?.isAdmin,
    staleTime: 3 * 60 * 1000,
    gcTime: 10 * 60 * 1000,
    refetchOnWindowFocus: false,
  });
};

export const useAdminReferralWallets = () => {
  const { data: userRole } = useUserRole();
  return useQuery({
    queryKey: ['admin', 'referral-wallets'],
    queryFn: fetchReferralWallets,
    enabled: !!userRole?.isAdmin,
    staleTime: 3 * 60 * 1000,
    gcTime: 10 * 60 * 1000,
    refetchOnWindowFocus: false,
  });
};

export const useAdminReferralTransactions = () => {
  const { data: userRole } = useUserRole();
  return useQuery({
    queryKey: ['admin', 'referral-transactions'],
    queryFn: fetchReferralTransactions,
    enabled: !!userRole?.isAdmin,
    staleTime: 3 * 60 * 1000,
    gcTime: 10 * 60 * 1000,
    refetchOnWindowFocus: false,
  });
};

export const useUpdateReferralTxStatus = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ txId, status }) => {
      const { data, error } = await supabase.rpc('update_referral_transaction_status', {
        p_tx_id: txId,
        p_status: status
      });
      if (error) throw error;
      return data;
    },
    onSuccess: (data) => {
      if (data.success) {
        toast.success(data.message);
        queryClient.invalidateQueries({ queryKey: ['admin', 'referral-transactions'] });
        queryClient.invalidateQueries({ queryKey: ['admin', 'referral-wallets'] });
      } else {
        toast.error(data.message);
      }
    },
    onError: (error) => {
      toast.error(error.message || 'Failed to update status');
    }
  });
};

// Lightweight referral summary stats for AdminStats card using HEAD counts instead of 100k row scans
export const useReferralStats = (options = {}) => {
  const { enabled = true } = options;
  const { data: userRole, isLoading: roleLoading } = useUserRole();
  const isAdmin = userRole?.isAdmin ?? false;

  return useQuery({
    queryKey: ['admin', 'referrals', 'stats'],
    queryFn: async () => {
      const [referralsCountRes, pendingWithdrawalsRes] = await Promise.all([
        supabase
          .from('referrals')
          .select('id', { count: 'exact', head: true }),
        supabase
          .from('referral_transactions')
          .select('id', { count: 'exact', head: true })
          .eq('type', 'withdrawal')
          .eq('status', 'pending')
      ]);

      const totalReferrals = referralsCountRes.count || 0;
      const pendingWithdrawals = pendingWithdrawalsRes.count || 0;

      return {
        total_referrals: totalReferrals,
        pending_bonuses: pendingWithdrawals,
        pending_withdrawals: pendingWithdrawals,
      };
    },
    enabled: enabled && !roleLoading && isAdmin,
    staleTime: 5 * 60 * 1000,
    gcTime: 15 * 60 * 1000,
    refetchOnWindowFocus: false,
  });
};
