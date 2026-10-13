import { useQuery } from '@tanstack/react-query';
import { supabase } from '@/lib/supabase';
import { useUserRole } from './useUserRole';
import { toast } from 'sonner';

// Fetch all user details including deposits, orders, transactions, and totals
const fetchUserDetails = async (userId) => {
  if (!userId) {
    throw new Error('User ID is required');
  }

  const [
    { data: profile, error: profileError },
    { data: orders, error: ordersError },
    { data: transactions, error: transactionsError },
    { data: devices, error: devicesError }
  ] = await Promise.all([
    supabase
      .from('profiles')
      .select('id, email, name, balance, role, phone_number, created_at')
      .eq('id', userId)
      .single(),
    supabase
      .from('orders')
      .select('id, service_id, promotion_package_id, link, quantity, total_cost, status, created_at, completed_at, smmgen_order_id, smmcost_order_id, services(name, platform, service_type), promotion_packages(name, platform, service_type)')
      .eq('user_id', userId)
      .order('created_at', { ascending: false }),
    supabase
      .from('transactions')
      .select('id, amount, type, status, created_at, deposit_method, paystack_reference, manual_reference, korapay_reference, moolre_reference, payment_proof_url, order_id')
      .eq('user_id', userId)
      .order('created_at', { ascending: false }),
    supabase
      .from('user_devices')
      .select('id, user_id, device_id_hash, first_seen_at, last_seen_at, is_banned, banned_at, ban_reason, user_agent, ip_address, created_at')
      .eq('user_id', userId)
      .order('last_seen_at', { ascending: false })
  ]);

  if (profileError) {
    if (profileError.code === '42501' || profileError.message?.includes('permission') || profileError.message?.includes('policy')) {
      toast.error('RLS Policy Error: Cannot view user details. Please check your permissions.');
    }
    throw profileError;
  }

  if (ordersError) {
    console.error('Error fetching orders:', ordersError);
  }

  if (transactionsError) {
    console.error('Error fetching transactions:', transactionsError);
  }

  if (devicesError) {
    console.warn('Notice: Error fetching user devices:', devicesError.message);
  }

  const deposits = (transactions || []).filter(t => t.type === 'deposit');

  // Calculate totals
  const totalDeposits = deposits
    .filter(t => t.status === 'approved')
    .reduce((sum, t) => sum + parseFloat(t.amount || 0), 0);

  const totalOrdersPrice = (orders || [])
    .filter(o => o.status === 'completed')
    .reduce((sum, o) => sum + parseFloat(o.total_cost || 0), 0);

  return {
    profile: profile || null,
    deposits,
    orders: orders || [],
    transactions: transactions || [],
    devices: (devices || []).map(dev => ({
      ...dev,
      device_preview: dev.device_id_hash ? `${dev.device_id_hash.substring(0, 8)}...${dev.device_id_hash.substring(dev.device_id_hash.length - 6)}` : 'N/A'
    })),
    totals: {
      deposits: totalDeposits,
      orders: totalOrdersPrice,
      balance: parseFloat(profile?.balance || 0),
    },
  };
};

export const useUserDetails = (userId, options = {}) => {
  const { enabled = true } = options;
  
  // Check role at hook level (cached)
  const { data: userRole, isLoading: roleLoading } = useUserRole();
  const isAdmin = userRole?.isAdmin ?? false;
  
  // Only enable queries if user is admin and userId is provided
  const queryEnabled = enabled && !roleLoading && isAdmin && !!userId;

  return useQuery({
    queryKey: ['admin', 'user-details', userId],
    queryFn: () => fetchUserDetails(userId),
    enabled: queryEnabled,
    staleTime: 1 * 60 * 1000, // 1 minute - user details can change frequently
    gcTime: 5 * 60 * 1000, // 5 minutes
  });
};
