import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { supabase } from '@/lib/supabase';
import { useUserRole } from './useUserRole';
import { useEffect, useRef } from 'react';
import { toast } from 'sonner';

export const useAdminDeposits = (options = {}) => {
  const {
    enabled = true,
    page = 1,
    limit = 50,
    search = '',
    status = 'all',
    date = '',
    paymentMethod = 'all',
    minAmount = null
  } = options;

  // Check role at hook level (cached)
  const { data: userRole, isLoading: roleLoading } = useUserRole();
  const isAdmin = userRole?.isAdmin ?? false;

  // Only enable queries if user is admin
  const queryEnabled = enabled && !roleLoading && isAdmin;

  const queryClient = useQueryClient();
  const isSubscribedRef = useRef(false);

  useEffect(() => {
    if (!queryEnabled || isSubscribedRef.current) return;

    console.log('[useAdminDeposits] Setting up real-time subscription for deposits');

    const channel = supabase
      .channel('admin-deposits-hook-realtime')
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'transactions',
          filter: 'type=eq.deposit'
        },
        (payload) => {
          console.log('[useAdminDeposits] Realtime event received:', payload.eventType);
          // Invalidate only deposits-related queries to avoid cascading refetch storms across the entire admin dashboard
          queryClient.invalidateQueries({ queryKey: ['admin', 'deposits'] });
          queryClient.invalidateQueries({ queryKey: ['admin', 'high-deposits-stats'] });
        }
      )
      .subscribe((status) => {
        if (status === 'SUBSCRIBED') {
          isSubscribedRef.current = true;
        }
      });

    return () => {
      console.log('[useAdminDeposits] Cleaning up real-time subscription');
      supabase.removeChannel(channel);
      isSubscribedRef.current = false;
    };
  }, [queryEnabled, queryClient]);

  return useQuery({
    queryKey: ['admin', 'deposits', { page, limit, search, status, date, paymentMethod, minAmount }],
    queryFn: async () => {
      // 1. If minAmount is specified, use the high-speed Server Action endpoint
      if (minAmount !== null && minAmount !== undefined && minAmount !== '') {
        try {
          const { data: { session } } = await supabase.auth.getSession();
          const token = session?.access_token;
          if (token) {
            const resp = await fetch('/api/admin/high-deposits', {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                'Authorization': `Bearer ${token}`
              },
              body: JSON.stringify({
                page,
                limit,
                minAmount,
                statusFilter: status,
                dateFilter: date,
                searchTerm: search
              })
            });

            if (resp.ok) {
              const resJson = await resp.json();
              if (resJson.success) {
                if (resJson.stats) {
                  queryClient.setQueryData(['admin', 'high-deposits-stats', { minAmount }], resJson.stats);
                }
                return {
                  data: resJson.data || [],
                  total: resJson.total || 0,
                  stats: resJson.stats
                };
              }
            }
          }
        } catch (serverActionErr) {
          console.warn('[useAdminDeposits] /api/admin/high-deposits server action failed, using Supabase fallback:', serverActionErr);
        }
      }

      const from = (page - 1) * limit;
      const to = from + limit - 1;

      const hasSearchOrDateOrStatus =
        Boolean(search && String(search).trim()) ||
        Boolean(date) ||
        Boolean(status && status !== 'all') ||
        Boolean(paymentMethod && paymentMethod !== 'all') ||
        Boolean(minAmount !== null && minAmount !== undefined && minAmount !== '');
      const selectOptions = { count: hasSearchOrDateOrStatus ? 'exact' : 'planned' };
      let query = supabase
        .from('transactions')
        .select('id, user_id, amount, type, status, created_at, paystack_status, paystack_reference, manual_reference, korapay_reference, moolre_id, moolre_reference, expresspay_token, expresspay_order_id, deposit_method, payment_proof_url, profiles!transactions_user_id_fkey(email, name, phone_number)', selectOptions)
        .eq('type', 'deposit')
        .order('created_at', { ascending: false });

      if (minAmount !== null && minAmount !== undefined && minAmount !== '') {
        const minNum = parseFloat(minAmount);
        if (!isNaN(minNum)) {
          query = query.gt('amount', minNum);
        }
      }

      if (status && status !== 'all') {
        query = query.eq('status', status);
      }

      if (paymentMethod && paymentMethod !== 'all') {
        if (paymentMethod === 'moolre_all') {
          query = query.in('deposit_method', ['moolre_web', 'moolre']);
        } else {
          query = query.eq('deposit_method', paymentMethod);
        }
      }

      if (date) {
        const startOfDay = new Date(date);
        startOfDay.setHours(0, 0, 0, 0);
        const endOfDay = new Date(date);
        endOfDay.setHours(23, 59, 59, 999);
        query = query.gte('created_at', startOfDay.toISOString()).lte('created_at', endOfDay.toISOString());
      }

      if (search) {
        const searchClean = search.trim();
        const searchEscaped = searchClean.replace(/[,()]/g, '');
        const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(searchClean);

        // Fetch profiles matching search first
        const { data: profiles } = await supabase
          .from('profiles')
          .select('id')
          .or(`name.ilike.%${searchEscaped}%,email.ilike.%${searchEscaped}%,phone_number.ilike.%${searchEscaped}%`)
          .limit(100);

        const matchingUserIds = profiles ? profiles.map(p => p.id) : [];

        let filterParts = [];
        if (matchingUserIds.length > 0) {
          filterParts.push(`user_id.in.(${matchingUserIds.join(',')})`);
        }
        if (isUuid) {
          filterParts.push(`id.eq.${searchClean}`);
        }
        
        // Direct search on transaction reference fields
        if (searchEscaped) {
          filterParts.push(`paystack_reference.ilike.%${searchEscaped}%`);
          filterParts.push(`manual_reference.ilike.%${searchEscaped}%`);
          filterParts.push(`korapay_reference.ilike.%${searchEscaped}%`);
        }

        if (filterParts.length > 0) {
          query = query.or(filterParts.join(','));
        } else {
          // No match, return empty page immediately
          return { data: [], total: 0 };
        }
      }

      const { data, error, count } = await query.range(from, to);

      if (error) {
        if (error.code === '42501' || error.message?.includes('permission') || error.message?.includes('policy')) {
          toast.error('RLS Policy Error: Cannot view all transactions. Please run database/fixes/FIX_ADMIN_RLS.sql in Supabase SQL Editor.');
        } else if (error.code === '57014' || error.message?.includes('timeout')) {
          toast.error('Query timed out. Your admin session may have expired. Please refresh the page or log in again.');
        }
        throw error;
      }

      // Check banned status for users in fallback
      const userIds = [...new Set((data || []).map(d => d.user_id).filter(Boolean))];
      let bannedUserMap = new Map();
      if (userIds.length > 0) {
        try {
          const { data: bannedData } = await supabase
            .from('banned_users')
            .select('user_id, reason')
            .in('user_id', userIds);
          if (bannedData) {
            bannedData.forEach(b => bannedUserMap.set(b.user_id, b.reason || 'Banned'));
          }
        } catch (e) {}
      }

      const enhancedData = (data || []).map(d => ({
        ...d,
        is_user_banned: d.is_user_banned ?? bannedUserMap.has(d.user_id),
        user_ban_reason: d.user_ban_reason ?? bannedUserMap.get(d.user_id) ?? null
      }));

      const cachedPage1Total =
        page > 1
          ? queryClient.getQueryData(['admin', 'deposits', { page: 1, limit, search, status, date, paymentMethod, minAmount }])?.total
          : null;
      const resolvedTotal =
        typeof count === 'number' && count >= 0
          ? count
          : (typeof cachedPage1Total === 'number' && cachedPage1Total > 0
              ? cachedPage1Total
              : from + enhancedData.length);

      return {
        data: enhancedData,
        total: resolvedTotal
      };
    },
    enabled: queryEnabled,
    staleTime: 2 * 60 * 1000,
    gcTime: 10 * 60 * 1000,
    placeholderData: (previousData) => previousData,
  });
};

export const useAdminHighDepositStats = (options = {}) => {
  const { minAmount = 200, enabled = true } = options;
  const { data: userRole, isLoading: roleLoading } = useUserRole();
  const isAdmin = userRole?.isAdmin ?? false;
  const queryEnabled = enabled && !roleLoading && isAdmin;

  return useQuery({
    queryKey: ['admin', 'high-deposits-stats', { minAmount }],
    queryFn: async () => {
      const minNum = parseFloat(minAmount) || 200;

      // 1. Try Server Action endpoint
      try {
        const { data: { session } } = await supabase.auth.getSession();
        const token = session?.access_token;
        if (token) {
          const resp = await fetch('/api/admin/high-deposits', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'Authorization': `Bearer ${token}`
            },
            body: JSON.stringify({
              page: 1,
              limit: 1,
              minAmount: minNum
            })
          });

          if (resp.ok) {
            const resJson = await resp.json();
            if (resJson.success && resJson.stats) {
              return resJson.stats;
            }
          }
        }
      } catch (err) {
        console.warn('[useAdminHighDepositStats] Server action failed, using fallback:', err);
      }

      // 2. Fallback
      const { data, error } = await supabase
        .from('transactions')
        .select('amount, status')
        .eq('type', 'deposit')
        .gt('amount', minNum);

      if (error) throw error;

      const totalCount = data?.length || 0;
      const approvedItems = data?.filter(d => d.status === 'approved') || [];
      const approvedVol = approvedItems.reduce((acc, curr) => acc + (parseFloat(curr.amount) || 0), 0);
      const totalVol = data?.reduce((acc, curr) => acc + (parseFloat(curr.amount) || 0), 0) || 0;
      const approvedCount = approvedItems.length;
      const pendingCount = data?.filter(d => d.status === 'pending').length || 0;
      const rejectedCount = data?.filter(d => d.status === 'rejected').length || 0;
      const avgDeposit = approvedCount > 0 ? approvedVol / approvedCount : (totalCount > 0 ? totalVol / totalCount : 0);
      const maxApprovedDeposit = approvedItems.reduce((max, curr) => Math.max(max, parseFloat(curr.amount) || 0), 0);

      return {
        totalCount,
        totalVolume: approvedVol > 0 ? approvedVol : totalVol,
        totalApprovedVolume: approvedVol,
        totalOverallVolume: totalVol,
        avgDeposit,
        maxDeposit: maxApprovedDeposit,
        approvedCount,
        pendingCount,
        rejectedCount
      };
    },
    enabled: queryEnabled,
    staleTime: 3 * 60 * 1000, // 3 minutes - realtime invalidates when new deposit arrives
    gcTime: 10 * 60 * 1000,
    refetchOnWindowFocus: false,
  });
};;

export const useApproveDeposit = () => {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async ({ transactionId, paymentMethod }) => {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session?.access_token) throw new Error('No session. Please log in again.');

      const response = await fetch('/api/approve-deposit-universal', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${session.access_token}`
        },
        body: JSON.stringify({
          transaction_id: transactionId,
          payment_method: paymentMethod || 'manual',
          payment_status: 'success',
          payment_reference: `admin-manual-${Date.now()}`
        })
      });

      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Failed to approve deposit');
      return data;
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['admin', 'deposits'] });
      await queryClient.invalidateQueries({ queryKey: ['admin', 'stats'] });
      await queryClient.invalidateQueries({ queryKey: ['admin', 'users'] });
      await queryClient.refetchQueries({ queryKey: ['admin', 'deposits'] });
      toast.success('Deposit approved successfully');
    },
    onError: (error) => {
      console.error('[ADMIN] Deposit approval error:', error);
      toast.error(error.message || 'Failed to approve deposit');
    },
  });
};

export const useRejectDeposit = () => {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (transactionId) => {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session?.access_token) throw new Error('No session. Please log in again.');

      const response = await fetch('/api/reject-transaction', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${session.access_token}`
        },
        body: JSON.stringify({ transaction_id: transactionId })
      });

      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Failed to reject deposit');
      return data;
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['admin', 'deposits'] });
      await queryClient.invalidateQueries({ queryKey: ['admin', 'stats'] });
      await queryClient.refetchQueries({ queryKey: ['admin', 'deposits'] });
      toast.success('Deposit rejected');
    },
    onError: (error) => {
      toast.error(error.message || 'Failed to reject deposit');
    },
  });
};

export const useBanUser = () => {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async ({ userId, reason, rejectPending = true }) => {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session?.access_token) throw new Error('No session. Please log in again.');

      const response = await fetch('/api/admin/ban-user', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${session.access_token}`
        },
        body: JSON.stringify({
          userId,
          reason,
          rejectPending
        })
      });

      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Failed to ban user');
      return data;
    },
    onSuccess: (data) => {
      queryClient.invalidateQueries({ queryKey: ['admin', 'deposits'] });
      queryClient.invalidateQueries({ queryKey: ['admin', 'stats'] });
      queryClient.invalidateQueries({ queryKey: ['admin', 'users'] });
      toast.success(data.message || 'User banned successfully');
    },
    onError: (error) => {
      console.error('[ADMIN] Ban user error:', error);
      toast.error(error.message || 'Failed to ban user');
    },
  });
};


