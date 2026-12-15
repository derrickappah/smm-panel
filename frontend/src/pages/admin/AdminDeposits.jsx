import React, { memo, useState, useMemo, useCallback, useEffect, useRef } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useAdminDeposits, useApproveDeposit, useRejectDeposit, useBanUser } from '@/hooks/useAdminDeposits';
import { useDebounce } from '@/hooks/useDebounce';
import VirtualizedList from '@/components/VirtualizedList';
import ResponsiveTable from '@/components/admin/ResponsiveTable';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Search, RefreshCw, Filter, CheckCircle, XCircle, AlertCircle, Image as ImageIcon, Info, ShieldAlert } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { toast } from 'sonner';

const ITEMS_PER_PAGE = 50;
const VIRTUAL_SCROLL_THRESHOLD = 100;

const AdminDeposits = memo(({ onRefresh, refreshing = false }) => {
  const queryClient = useQueryClient();
  const [searchTerm, setSearchTerm] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [paymentMethodFilter, setPaymentMethodFilter] = useState('all');
  const [dateFilter, setDateFilter] = useState('');
  const [page, setPage] = useState(1);
  const [approvingDeposit, setApprovingDeposit] = useState(null);
  const [verifyingDeposit, setVerifyingDeposit] = useState(null);
  const [manualRefDialog, setManualRefDialog] = useState({ open: false, deposit: null, error: null, paymentMethod: null });
  const [manualReference, setManualReference] = useState('');
  const [paymentProofDialog, setPaymentProofDialog] = useState({ open: false, imageUrl: null, deposit: null });
  const [banUserDialog, setBanUserDialog] = useState({ open: false, deposit: null, reason: 'Deposit exploit', rejectPending: true, isBanning: false });
  const isSubscribedRef = useRef(false);

  const debouncedSearch = useDebounce(searchTerm, 300);

  // Fetch manual deposit details from settings
  const { data: manualDepositDetails } = useQuery({
    queryKey: ['admin', 'manual-deposit-details'],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('app_settings')
        .select('key, value')
        .in('key', [
          'manual_deposit_phone_number',
          'manual_deposit_account_name',
          'manual_deposit_instructions'
        ]);

      if (error) throw error;

      const details = {
        phone_number: '',
        account_name: '',
        instructions: ''
      };

      data?.forEach(item => {
        if (item.key === 'manual_deposit_phone_number') {
          details.phone_number = item.value;
        } else if (item.key === 'manual_deposit_account_name') {
          details.account_name = item.value;
        } else if (item.key === 'manual_deposit_instructions') {
          details.instructions = item.value;
        }
      });

      return details;
    },
    staleTime: 30 * 60 * 1000, // 30 minutes
    gcTime: 60 * 60 * 1000, // 60 minutes
  });

  const {
    data,
    isLoading,
    refetch
  } = useAdminDeposits({
    enabled: true,
    page: page,
    limit: ITEMS_PER_PAGE,
    search: debouncedSearch,
    status: statusFilter,
    paymentMethod: paymentMethodFilter,
    date: dateFilter
  });

  const approveDepositMutation = useApproveDeposit();
  const rejectDepositMutation = useRejectDeposit();
  const banUserMutation = useBanUser();

  const allDeposits = useMemo(() => {
    return data?.data || [];
  }, [data]);

  // Get total count from server response
  const totalCount = useMemo(() => {
    return data?.total || 0;
  }, [data]);

  // Reset page to 1 when filters change
  useEffect(() => {
    setPage(1);
  }, [debouncedSearch, statusFilter, paymentMethodFilter, dateFilter]);

  const filteredDeposits = allDeposits;
  const paginatedDeposits = allDeposits;

  // Use total count for pagination, but show filtered count in display
  const totalPages = Math.ceil(totalCount / ITEMS_PER_PAGE);
  const displayTotal = totalCount;

  const handleApproveDeposit = useCallback(async (deposit) => {
    setApprovingDeposit(deposit.id);

    // Optimistically update the UI immediately
    queryClient.setQueryData(['admin', 'deposits'], (oldData) => {
      if (!oldData?.pages) return oldData;

      return {
        ...oldData,
        pages: oldData.pages.map(page => ({
          ...page,
          data: page.data?.map(tx =>
            tx.id === deposit.id
              ? { ...tx, status: 'approved' }
              : tx
          ) || []
        }))
      };
    });

    try {
      await approveDepositMutation.mutateAsync({
        transactionId: deposit.id,
        userId: deposit.user_id,
        amount: deposit.amount,
        paymentMethod: deposit.deposit_method || deposit.payment_method || 'manual'
      });
      toast.success('Deposit approved successfully');
      // Mutation's onSuccess will handle refetch and invalidation
      if (onRefresh) onRefresh();
    } catch (error) {
      console.error('Failed to approve deposit:', error);
      toast.error(error.message || 'Failed to approve deposit');
      // Revert optimistic update on error by invalidating
      queryClient.invalidateQueries({ queryKey: ['admin', 'deposits'] });
    } finally {
      setApprovingDeposit(null);
    }
  }, [approveDepositMutation, onRefresh, queryClient]);

  const handleRejectDeposit = useCallback(async (depositId) => {
    if (!confirm('Are you sure you want to reject this deposit?')) return;

    // Optimistically update the UI immediately
    queryClient.setQueryData(['admin', 'deposits'], (oldData) => {
      if (!oldData?.pages) return oldData;

      return {
        ...oldData,
        pages: oldData.pages.map(page => ({
          ...page,
          data: page.data?.map(tx =>
            tx.id === depositId
              ? { ...tx, status: 'rejected' }
              : tx
          ) || []
        }))
      };
    });

    try {
      await rejectDepositMutation.mutateAsync(depositId);
      // Mutation's onSuccess will handle refetch and invalidation
      if (onRefresh) onRefresh();
    } catch (error) {
      console.error('Failed to reject deposit:', error);
      // Revert optimistic update on error by invalidating
      queryClient.invalidateQueries({ queryKey: ['admin', 'deposits'] });
    }
  }, [rejectDepositMutation, onRefresh, queryClient]);

  const handleApproveManualDeposit = useCallback(async (deposit) => {
    setApprovingDeposit(deposit.id);
    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session?.access_token) throw new Error('No session. Please log in again.');

      const response = await fetch('/api/approve-deposit-universal', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${session.access_token}`
        },
        body: JSON.stringify({
          transaction_id: deposit.id,
          payment_method: deposit.deposit_method || 'manual',
          payment_status: 'success',
          payment_reference: deposit.manual_reference || `admin-manual-${Date.now()}`
        })
      });

      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Failed to approve deposit');

      toast.success('Deposit approved successfully');
      queryClient.invalidateQueries({ queryKey: ['admin', 'deposits'] });
      queryClient.invalidateQueries({ queryKey: ['admin', 'stats'] });
      if (onRefresh) onRefresh();
    } catch (error) {
      toast.error(error.message || 'Failed to approve deposit');
    } finally {
      setApprovingDeposit(null);
    }
  }, [onRefresh, queryClient]);

  const handleVerifyPaystackDeposit = useCallback(async (deposit, manualRef = null) => {
    setVerifyingDeposit(deposit.id);
    try {
      const response = await fetch('/api/manual-verify-paystack-deposit', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          transactionId: deposit.id,
          ...(manualRef && { reference: manualRef })
        })
      });

      const data = await response.json();

      if (!response.ok) {
        // If error suggests manual reference and we don't have one, show dialog
        if (data.error && data.error.includes('No Paystack reference') && !manualRef) {
          setManualRefDialog({
            open: true,
            deposit,
            error: data.error,
            suggestions: data.suggestions || [],
            help: data.help,
            paymentMethod: 'paystack'
          });
          setVerifyingDeposit(null);
          return;
        }
        throw new Error(data.error || 'Failed to verify deposit');
      }

      if (data.updateResult?.newStatus === 'approved') {
        toast.success('Deposit verified and approved successfully');
      } else if (data.updateResult?.newStatus === 'rejected') {
        toast.warning('Deposit verified and rejected (payment failed)');
      } else {
        toast.info(`Paystack status updated: ${data.paystackStatus}`);
      }

      // Close dialog if open
      if (manualRefDialog.open && manualRefDialog.paymentMethod === 'paystack') {
        setManualRefDialog({ open: false, deposit: null, error: null, paymentMethod: null });
        setManualReference('');
      }

      // Optimistically update the transaction in cache for immediate UI update
      queryClient.setQueryData(['admin', 'deposits'], (oldData) => {
        if (!oldData?.pages) return oldData;

        return {
          ...oldData,
          pages: oldData.pages.map(page => ({
            ...page,
            data: page.data?.map(tx =>
              tx.id === deposit.id
                ? {
                  ...tx,
                  status: data.updateResult?.newStatus || tx.status,
                  paystack_reference: data.reference || tx.paystack_reference,
                  paystack_status: data.paystackStatus || tx.paystack_status
                }
                : tx
            ) || []
          }))
        };
      });

      // Invalidate and refetch to ensure data is in sync with server
      queryClient.invalidateQueries({ queryKey: ['admin', 'deposits'] });
      queryClient.invalidateQueries({ queryKey: ['admin', 'stats'] });

      // Refetch in background to sync with server
      refetch();

      if (onRefresh) onRefresh();
    } catch (error) {
      console.error('Failed to verify Paystack deposit:', error);
      toast.error(error.message || 'Failed to verify deposit');
    } finally {
      setVerifyingDeposit(null);
    }
  }, [onRefresh, manualRefDialog.open, queryClient, refetch]);

  const handleVerifyMoolreDeposit = useCallback(async (deposit, manualRef = null) => {
    setVerifyingDeposit(deposit.id);
    try {
      // Get fresh JWT token for API authentication
      let { data: { session } } = await supabase.auth.getSession();
      if (!session?.access_token || (session.expires_at && Date.now() / 1000 >= session.expires_at - 60)) {
        const { data: refreshData, error: refreshErr } = await supabase.auth.refreshSession();
        if (!refreshErr && refreshData?.session) {
          session = refreshData.session;
        }
      }

      if (!session?.access_token) {
        throw new Error('No session token available. Please log in again.');
      }

      const response = await fetch('/api/manual-verify-moolre-deposit', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${session.access_token}`
        },
        body: JSON.stringify({
          transactionId: deposit.id,
          ...(manualRef && { reference: manualRef })
        })
      });

      const data = await response.json();

      if (!response.ok) {
        if (response.status === 401) {
          toast.error('Your admin session has expired. Please log in again.');
          return;
        }

        // If error suggests manual Moolre ID and we don't have one, show dialog
        if (data.error && data.error.includes('No Moolre ID') && !manualRef) {
          setManualRefDialog({
            open: true,
            deposit,
            error: data.error,
            paymentMethod: 'moolre'
          });
          setVerifyingDeposit(null);
          return;
        }
        throw new Error(data.error || 'Failed to verify deposit');
      }

      if (data.updateResult?.newStatus === 'approved') {
        toast.success('Deposit verified and approved successfully');
      } else if (data.updateResult?.newStatus === 'rejected') {
        toast.warning('Deposit verified and rejected (payment failed)');
      } else {
        toast.info(`Moolre status updated: ${data.moolreStatus}`);
      }

      // Optimistically update the transaction in cache for immediate UI update
      queryClient.setQueryData(['admin', 'deposits'], (oldData) => {
        if (!oldData?.pages) return oldData;

        return {
          ...oldData,
          pages: oldData.pages.map(page => ({
            ...page,
            data: page.data?.map(tx =>
              tx.id === deposit.id
                ? {
                  ...tx,
                  status: data.updateResult?.newStatus || tx.status,
                  moolre_reference: data.reference || tx.moolre_reference,
                  moolre_status: data.moolreStatus || tx.moolre_status
                }
                : tx
            ) || []
          }))
        };
      });

      // Invalidate and refetch to ensure data is in sync with server
      queryClient.invalidateQueries({ queryKey: ['admin', 'deposits'] });
      queryClient.invalidateQueries({ queryKey: ['admin', 'stats'] });

      // Refetch in background to sync with server
      refetch();

      if (onRefresh) onRefresh();
    } catch (error) {
      console.error('Failed to verify Moolre deposit:', error);
      toast.error(error.message || 'Failed to verify deposit');
    } finally {
      setVerifyingDeposit(null);
    }
  }, [onRefresh, manualRefDialog.open, queryClient, refetch]);

  const handleVerifyMoolreWebDeposit = useCallback(async (deposit, manualRef = null) => {
    setVerifyingDeposit(deposit.id);
    try {
      // Get fresh JWT token for API authentication
      let { data: { session } } = await supabase.auth.getSession();
      if (!session?.access_token || (session.expires_at && Date.now() / 1000 >= session.expires_at - 60)) {
        const { data: refreshData, error: refreshErr } = await supabase.auth.refreshSession();
        if (!refreshErr && refreshData?.session) {
          session = refreshData.session;
        }
      }

      if (!session?.access_token) {
        throw new Error('No session token available. Please log in again.');
      }

      const response = await fetch('/api/manual-verify-moolre-web-deposit', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${session.access_token}`
        },
        body: JSON.stringify({
          transactionId: deposit.id,
          ...(manualRef && { reference: manualRef })
        })
      });

      const data = await response.json();

      if (!response.ok) {
        if (response.status === 401) {
          toast.error('Your admin session has expired. Please log in again.');
          return;
        }

        // If error suggests manual Moolre ID and we don't have one, show dialog
        if (data.error && data.error.includes('No Moolre ID') && !manualRef) {
          setManualRefDialog({
            open: true,
            deposit,
            error: data.error,
            paymentMethod: 'moolre_web'
          });
          setVerifyingDeposit(null);
          return;
        }
        throw new Error(data.error || 'Failed to verify deposit');
      }

      if (data.updateResult?.newStatus === 'approved') {
        toast.success('Deposit verified and approved successfully');
      } else if (data.updateResult?.newStatus === 'rejected') {
        toast.warning('Deposit verified and rejected (payment failed)');
      } else {
        toast.info(`Moolre Web status updated: ${data.moolreStatus}`);
      }

      // Optimistically update the transaction in cache for immediate UI update
      queryClient.setQueryData(['admin', 'deposits'], (oldData) => {
        if (!oldData?.pages) return oldData;

        return {
          ...oldData,
          pages: oldData.pages.map(page => ({
            ...page,
            data: page.data?.map(tx =>
              tx.id === deposit.id
                ? {
                  ...tx,
                  status: data.updateResult?.newStatus || tx.status,
                  moolre_reference: data.reference || tx.moolre_reference,
                  moolre_status: data.moolreStatus || tx.moolre_status
                }
                : tx
            ) || []
          }))
        };
      });

      // Close dialog if open
      if (manualRefDialog.open && manualRefDialog.paymentMethod === 'moolre_web') {
        setManualRefDialog({ open: false, deposit: null, error: null, paymentMethod: null });
        setManualReference('');
      }

      // Invalidate and refetch to ensure data is in sync with server
      queryClient.invalidateQueries({ queryKey: ['admin', 'deposits'] });
      queryClient.invalidateQueries({ queryKey: ['admin', 'stats'] });

      // Refetch in background to sync with server
      refetch();

      if (onRefresh) onRefresh();
    } catch (error) {
      console.error('Failed to verify Moolre Web deposit:', error);
      toast.error(error.message || 'Failed to verify deposit');
    } finally {
      setVerifyingDeposit(null);
    }
  }, [onRefresh, manualRefDialog.open, queryClient, refetch]);

  const handleVerifyExpiredMoolreDeposit = useCallback(async (deposit, manualRef = null) => {
    setVerifyingDeposit(deposit.id);
    try {
      let { data: { session } } = await supabase.auth.getSession();
      if (!session?.access_token || (session.expires_at && Date.now() / 1000 >= session.expires_at - 60)) {
        const { data: refreshData, error: refreshErr } = await supabase.auth.refreshSession();
        if (!refreshErr && refreshData?.session) {
          session = refreshData.session;
        }
      }
      if (!session?.access_token) {
        throw new Error('No session token available. Please log in again.');
      }

      // If we don't have manualRef and there's no stored moolre_id or moolre_reference, open dialog
      if (!manualRef && !deposit.moolre_id && !deposit.moolre_reference) {
        setManualRefDialog({
          open: true,
          deposit,
          error: 'Moolre ID or reference is required to verify an expired deposit.',
          paymentMethod: 'moolre_expired'
        });
        setVerifyingDeposit(null);
        return;
      }

      const moolreIdToUse = manualRef || deposit.moolre_id || deposit.moolre_reference;

      const response = await fetch('/api/admin/approve-expired-deposit', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${session.access_token}`
        },
        body: JSON.stringify({
          transactionId: deposit.id,
          moolreId: moolreIdToUse
        })
      });

      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Failed to verify and approve expired deposit');

      toast.success(data.message || 'Deposit verified and approved successfully');

      // Close dialog if open
      setManualRefDialog({ open: false, deposit: null, error: null, paymentMethod: null });
      setManualReference('');

      // Invalidate and refetch to ensure data is in sync
      queryClient.invalidateQueries({ queryKey: ['admin', 'deposits'] });
      queryClient.invalidateQueries({ queryKey: ['admin', 'stats'] });
      refetch();
      if (onRefresh) onRefresh();
    } catch (error) {
      console.error('Failed to verify expired deposit:', error);
      toast.error(error.message || 'Failed to verify deposit');
    } finally {
      setVerifyingDeposit(null);
    }
  }, [onRefresh, queryClient, refetch]);

  const handleVerifyExpressPayDeposit = useCallback(async (deposit) => {
    setVerifyingDeposit(deposit.id);
    try {
      // Get fresh JWT token for API authentication
      let { data: { session } } = await supabase.auth.getSession();
      if (!session?.access_token || (session.expires_at && Date.now() / 1000 >= session.expires_at - 60)) {
        const { data: refreshData, error: refreshErr } = await supabase.auth.refreshSession();
        if (!refreshErr && refreshData?.session) {
          session = refreshData.session;
        }
      }

      if (!session?.access_token) {
        throw new Error('Please log in again as admin.');
      }

      const response = await fetch('/api/manual-verify-expresspay-deposit', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${session.access_token}`
        },
        body: JSON.stringify({
          transactionId: deposit.id,
          token: deposit.expresspay_token,
          orderId: deposit.expresspay_order_id
        })
      });

      const data = await response.json();

      if (!response.ok) {
        if (response.status === 401) {
          toast.error('Your admin session has expired. Please log in again.');
          return;
        }
        // Payment isn't settled on expressPay's side yet (common for expired checkouts)
        if (data.status === 'pending') {
          toast.info(data.message || 'expressPay reports this payment is still pending.');
          return;
        }
        throw new Error(data.error || data.message || 'Failed to verify expressPay deposit');
      }

      if (data.status === 'approved') {
        toast.success('expressPay deposit verified and balance credited successfully!');
      } else {
        toast.info(data.message || 'expressPay deposit status checked.');
      }

      queryClient.invalidateQueries({ queryKey: ['admin', 'deposits'] });
      queryClient.invalidateQueries({ queryKey: ['admin', 'stats'] });
      refetch();
      if (onRefresh) onRefresh();
    } catch (error) {
      console.error('Failed to verify expressPay deposit:', error);
      toast.error(error.message || 'Failed to verify expressPay deposit');
    } finally {
      setVerifyingDeposit(null);
    }
  }, [onRefresh, queryClient, refetch]);

  const handleVerifyBachsDeposit = useCallback(async (deposit) => {
    setVerifyingDeposit(deposit.id);
    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session?.access_token) {
        throw new Error('Please log in again as admin.');
      }

      const response = await fetch('/api/manual-verify-bachs-deposit', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${session.access_token}`
        },
        body: JSON.stringify({
          transactionId: deposit.id,
          checkoutId: deposit.bachs_checkout_id
        })
      });

      const data = await response.json();

      if (!response.ok) {
        throw new Error(data.error || data.message || 'Failed to verify Bachs deposit');
      }

      if (data.status === 'approved') {
        toast.success('Bachs deposit verified and balance credited successfully!');
      } else {
        toast.info(data.message || 'Bachs deposit status checked.');
      }

      queryClient.invalidateQueries({ queryKey: ['admin', 'deposits'] });
      queryClient.invalidateQueries({ queryKey: ['admin', 'stats'] });
      refetch();
      if (onRefresh) onRefresh();
    } catch (error) {
      console.error('Failed to verify Bachs deposit:', error);
      toast.error(error.message || 'Failed to verify Bachs deposit');
    } finally {
      setVerifyingDeposit(null);
    }
  }, [onRefresh, queryClient, refetch]);

  const handleVerifyHubtelDeposit = useCallback(async (deposit, manualRef = null) => {
    setVerifyingDeposit(deposit.id);
    try {
      let { data: { session } } = await supabase.auth.getSession();
      if (!session?.access_token || (session.expires_at && Date.now() / 1000 >= session.expires_at - 60)) {
        const { data: refreshData, error: refreshErr } = await supabase.auth.refreshSession();
        if (!refreshErr && refreshData?.session) {
          session = refreshData.session;
        }
      }

      if (!session?.access_token) {
        throw new Error('No session token available. Please log in again.');
      }

      const clientRefToUse = manualRef || deposit.client_reference;

      const response = await fetch('/api/manual-verify-hubtel-deposit', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${session.access_token}`
        },
        body: JSON.stringify({
          transactionId: deposit.id,
          ...(clientRefToUse && { clientReference: clientRefToUse })
        })
      });

      const data = await response.json();

      if (!response.ok) {
        if (response.status === 401) {
          toast.error('Your admin session has expired. Please log in again.');
          return;
        }

        // If error indicates missing Hubtel reference and we don't have one, show manual ref dialog
        if (data.error && data.error.includes('No Hubtel reference') && !manualRef) {
          setManualRefDialog({
            open: true,
            deposit,
            error: data.error,
            paymentMethod: 'hubtel'
          });
          setVerifyingDeposit(null);
          return;
        }
        throw new Error(data.error || 'Failed to verify Hubtel deposit');
      }

      if (data.updateResult?.newStatus === 'approved' || data.status === 'approved') {
        toast.success('Hubtel deposit verified and approved successfully');
      } else if (data.updateResult?.newStatus === 'rejected' || data.status === 'rejected') {
        toast.warning('Hubtel deposit verified and rejected (payment failed)');
      } else {
        toast.info(data.message || `Hubtel status updated: ${data.hubtelStatus}`);
      }

      // Close dialog if open
      if (manualRefDialog.open && manualRefDialog.paymentMethod === 'hubtel') {
        setManualRefDialog({ open: false, deposit: null, error: null, paymentMethod: null });
        setManualReference('');
      }

      // Optimistically update transaction in cache
      queryClient.setQueryData(['admin', 'deposits'], (oldData) => {
        if (!oldData?.pages) return oldData;

        return {
          ...oldData,
          pages: oldData.pages.map(page => ({
            ...page,
            data: page.data?.map(tx =>
              tx.id === deposit.id
                ? {
                  ...tx,
                  status: data.updateResult?.newStatus || data.status || tx.status,
                  client_reference: data.reference || tx.client_reference
                }
                : tx
            ) || []
          }))
        };
      });

      // Invalidate and refetch
      queryClient.invalidateQueries({ queryKey: ['admin', 'deposits'] });
      queryClient.invalidateQueries({ queryKey: ['admin', 'stats'] });
      refetch();
      if (onRefresh) onRefresh();
    } catch (error) {
      console.error('Failed to verify Hubtel deposit:', error);
      toast.error(error.message || 'Failed to verify Hubtel deposit');
    } finally {
      setVerifyingDeposit(null);
    }
  }, [onRefresh, manualRefDialog.open, queryClient, refetch]);

  const handleVerifyKorapayDeposit = useCallback(async (deposit, manualRef = null) => {
    setVerifyingDeposit(deposit.id);
    try {
      let { data: { session } } = await supabase.auth.getSession();
      if (!session?.access_token || (session.expires_at && Date.now() / 1000 >= session.expires_at - 60)) {
        const { data: refreshData, error: refreshErr } = await supabase.auth.refreshSession();
        if (!refreshErr && refreshData?.session) {
          session = refreshData.session;
        }
      }

      if (!session?.access_token) {
        throw new Error('No session token available. Please log in again.');
      }

      const refToUse = manualRef || deposit.korapay_reference || deposit.client_reference;

      const response = await fetch('/api/manual-verify-korapay-deposit', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${session.access_token}`
        },
        body: JSON.stringify({
          transactionId: deposit.id,
          ...(refToUse && { reference: refToUse })
        })
      });

      const data = await response.json();

      if (!response.ok) {
        if (response.status === 401) {
          toast.error('Your admin session has expired. Please log in again.');
          return;
        }

        if (data.error && data.error.toLowerCase().includes('no korapay reference') && !manualRef) {
          setManualRefDialog({
            open: true,
            deposit,
            error: data.error,
            paymentMethod: 'korapay'
          });
          setVerifyingDeposit(null);
          return;
        }
        throw new Error(data.error || 'Failed to verify Korapay deposit');
      }

      if (data.success === false) {
        toast.error(data.message || 'Could not verify transaction with Korapay');
        return;
      }

      if (data.status === 'approved') {
        toast.success('Korapay deposit verified and approved successfully');
      } else if (data.status === 'rejected') {
        toast.warning('Korapay deposit verified and rejected (payment failed)');
      } else {
        toast.info(data.message || `Korapay status: ${data.korapayStatus || data.status}`);
      }

      if (manualRefDialog.open && manualRefDialog.paymentMethod === 'korapay') {
        setManualRefDialog({ open: false, deposit: null, error: null, paymentMethod: null });
        setManualReference('');
      }

      queryClient.setQueryData(['admin', 'deposits'], (oldData) => {
        if (!oldData?.pages) return oldData;

        return {
          ...oldData,
          pages: oldData.pages.map(page => ({
            ...page,
            data: page.data?.map(tx =>
              tx.id === deposit.id
                ? {
                  ...tx,
                  status: data.status || tx.status,
                  korapay_reference: data.reference || tx.korapay_reference,
                  korapay_status: data.korapayStatus || tx.korapay_status
                }
                : tx
            ) || []
          }))
        };
      });

      queryClient.invalidateQueries({ queryKey: ['admin', 'deposits'] });
      queryClient.invalidateQueries({ queryKey: ['admin', 'stats'] });
      refetch();
      if (onRefresh) onRefresh();
    } catch (error) {
      console.error('Failed to verify Korapay deposit:', error);
      toast.error(error.message || 'Failed to verify Korapay deposit');
    } finally {
      setVerifyingDeposit(null);
    }
  }, [onRefresh, manualRefDialog.open, manualRefDialog.paymentMethod, queryClient, refetch]);

  const handleManualReferenceSubmit = useCallback(async () => {
    if (!manualRefDialog.deposit || !manualReference.trim()) {
      const isMoolreMethod = manualRefDialog.paymentMethod === 'moolre' || manualRefDialog.paymentMethod === 'moolre_expired';
      const isHubtelMethod = manualRefDialog.paymentMethod === 'hubtel';
      const isKorapayMethod = manualRefDialog.paymentMethod === 'korapay';
      const methodName = isHubtelMethod ? 'Hubtel' : isKorapayMethod ? 'Korapay' : isMoolreMethod ? 'Moolre' :
        manualRefDialog.paymentMethod === 'moolre_web' ? 'Moolre Web' : 'Paystack';
      const fieldName = isHubtelMethod ? 'Client Reference' :
        (isMoolreMethod || manualRefDialog.paymentMethod === 'moolre_web')
        ? 'Moolre ID' : 'reference';
      toast.error(`Please enter a ${methodName} ${fieldName}`);
      return;
    }

    const paymentMethod = manualRefDialog.paymentMethod || 'paystack';
    if (paymentMethod === 'hubtel') {
      await handleVerifyHubtelDeposit(manualRefDialog.deposit, manualReference.trim());
    } else if (paymentMethod === 'korapay') {
      await handleVerifyKorapayDeposit(manualRefDialog.deposit, manualReference.trim());
    } else if (paymentMethod === 'moolre_expired') {
      await handleVerifyExpiredMoolreDeposit(manualRefDialog.deposit, manualReference.trim());
    } else if (paymentMethod === 'moolre') {
      await handleVerifyMoolreDeposit(manualRefDialog.deposit, manualReference.trim());
    } else if (paymentMethod === 'moolre_web') {
      await handleVerifyMoolreWebDeposit(manualRefDialog.deposit, manualReference.trim());
    } else {
      await handleVerifyPaystackDeposit(manualRefDialog.deposit, manualReference.trim());
    }
  }, [manualRefDialog.deposit, manualRefDialog.paymentMethod, manualReference, handleVerifyHubtelDeposit, handleVerifyKorapayDeposit, handleVerifyPaystackDeposit, handleVerifyMoolreDeposit, handleVerifyMoolreWebDeposit, handleVerifyExpiredMoolreDeposit]);

  const handleBanUserClick = useCallback((deposit) => {
    setBanUserDialog({
      open: true,
      deposit,
      reason: 'Deposit exploit',
      rejectPending: true,
      isBanning: false
    });
  }, []);

  const handleBanUserSubmit = useCallback(async () => {
    const { deposit, reason, rejectPending } = banUserDialog;
    if (!deposit) return;

    setBanUserDialog(prev => ({ ...prev, isBanning: true }));
    try {
      await banUserMutation.mutateAsync({
        userId: deposit.user_id,
        reason,
        rejectPending
      });
      setBanUserDialog({ open: false, deposit: null, reason: 'Deposit exploit', rejectPending: true, isBanning: false });
      
      refetch();
      if (onRefresh) onRefresh();
    } catch (error) {
      // Mutation handles error toasts, so we just swallow the exception
    } finally {
      setBanUserDialog(prev => ({ ...prev, isBanning: false }));
    }
  }, [banUserDialog, banUserMutation, onRefresh, refetch]);

  // Helper function to format payment method name
  const formatPaymentMethod = useCallback((method) => {
    if (!method) return 'N/A';
    const methodMap = {
      'paystack': 'Paystack',
      'manual': 'Nigerian Payment',
      'momo': 'Mobile Money',
      'hubtel': 'Hubtel/MoMo',
      'korapay': 'Korapay (Nigeria)',
      'moolre': 'Moolre',
      'moolre_web': 'Moolre Web',
      'expresspay': 'expressPay Ghana',
      'bachs': 'Bachs (MoMo/Card)',
      'ref_bonus': 'Referral Bonus'
    };
    return methodMap[method.toLowerCase()] || method.charAt(0).toUpperCase() + method.slice(1);
  }, []);

  // Helper function to get payment method color classes
  const getPaymentMethodColors = useCallback((method) => {
    if (!method) return 'bg-gray-100 text-gray-700';
    const methodLower = method.toLowerCase();
    const colorMap = {
      'paystack': 'bg-purple-100 text-purple-700 border-purple-200',
      'manual': 'bg-blue-100 text-blue-700 border-blue-200',
      'momo': 'bg-blue-100 text-blue-700 border-blue-200',
      'hubtel': 'bg-orange-100 text-orange-700 border-orange-200',
      'korapay': 'bg-indigo-100 text-indigo-700 border-indigo-200',
      'moolre': 'bg-teal-100 text-teal-700 border-teal-200',
      'moolre_web': 'bg-cyan-100 text-cyan-700 border-cyan-200',
      'expresspay': 'bg-emerald-100 text-emerald-700 border-emerald-200',
      'bachs': 'bg-indigo-100 text-indigo-700 border-indigo-200',
      'ref_bonus': 'bg-pink-100 text-pink-700 border-pink-200'
    };
    return colorMap[methodLower] || 'bg-gray-100 text-gray-700 border-gray-200';
  }, []);

  const renderTableHeader = useCallback(() => (
    <div className="grid grid-cols-12 gap-4 p-4 font-semibold text-sm min-w-[1200px]">
      <div className="col-span-2 min-w-[180px]">User</div>
      <div className="col-span-1.5 min-w-[100px]">Amount</div>
      <div className="col-span-1.5 min-w-[100px]">Status</div>
      <div className="col-span-2 min-w-[150px]">Payment Method</div>
      <div className="col-span-2 min-w-[150px]">Date</div>
      <div className="col-span-3 min-w-[200px]">Actions</div>
    </div>
  ), []);

  const renderTableRow = useCallback((deposit, index) => {
    const depositMethod = deposit.deposit_method || deposit.payment_method; // Support both for backward compatibility
    const isManual = depositMethod === 'manual' || depositMethod === 'momo';
    const isPaystack = depositMethod === 'paystack';
    const isHubtel = depositMethod === 'hubtel';
    const isKorapay = depositMethod === 'korapay';
    const isMoolre = depositMethod === 'moolre';
    const isMoolreWeb = depositMethod === 'moolre_web';
    const isExpressPay = depositMethod === 'expresspay';
    const isBachs = depositMethod === 'bachs';

    return (
      <div className="grid grid-cols-12 gap-4 p-4 items-center bg-white hover:bg-gray-50 transition-colors border-b border-gray-200 min-w-[1200px]">
        <div className="col-span-2 flex items-start justify-between gap-1">
          <div className="min-w-0 flex-1">
            <p className="font-medium text-gray-900 break-words">{deposit.profiles?.name || 'Unknown'}</p>
            <p className="text-xs text-gray-600 break-all">{deposit.profiles?.email || deposit.user_id?.slice(0, 8)}</p>
            {deposit.profiles?.phone_number && (
              <p className="text-xs text-gray-500">📱 {deposit.profiles.phone_number}</p>
            )}
          </div>
          <button
            onClick={() => handleBanUserClick(deposit)}
            title="Ban User"
            className="text-red-500 hover:text-red-700 p-1 hover:bg-red-50 rounded transition-colors shrink-0"
          >
            <ShieldAlert className="w-4.5 h-4.5" />
          </button>
        </div>
        <div className="col-span-1.5">
          <p className="font-semibold text-gray-900">₵{deposit.amount?.toFixed(2) || '0.00'}</p>
        </div>
        <div className="col-span-1.5">
          <span className={`px-3 py-1.5 rounded-full text-xs font-medium ${deposit.status === 'approved' ? 'bg-green-100 text-green-700' :
            deposit.status === 'pending' ? 'bg-yellow-100 text-yellow-700' :
              deposit.status === 'expired' ? 'bg-orange-100 text-orange-700' :
                'bg-red-100 text-red-700'
            }`}>
            {deposit.status}
          </span>
        </div>
        <div className="col-span-2">
          <span className={`inline-flex items-center px-2.5 py-1 rounded-full text-xs font-medium border ${getPaymentMethodColors(depositMethod)}`}>
            {formatPaymentMethod(depositMethod)}
          </span>
          {deposit.paystack_reference && (
            <p className="text-xs text-gray-500 mt-1">Ref: {deposit.paystack_reference}</p>
          )}
          {deposit.client_reference && (
            <p className="text-xs text-gray-500 mt-1">Ref: {deposit.client_reference}</p>
          )}
          {deposit.checkout_id && !deposit.client_reference && (
            <p className="text-xs text-gray-500 mt-1">Checkout: {deposit.checkout_id}</p>
          )}
          {deposit.korapay_reference && (
            <p className="text-xs text-gray-500 mt-1">Ref: {deposit.korapay_reference}</p>
          )}
          {deposit.moolre_reference && (
            <p className="text-xs text-gray-500 mt-1">Ref: {deposit.moolre_reference}</p>
          )}
          {deposit.expresspay_order_id && (
            <p className="text-xs text-gray-500 mt-1">Order: {deposit.expresspay_order_id}</p>
          )}
          {deposit.expresspay_token && (
            <p className="text-xs text-gray-500 mt-1">Token: {deposit.expresspay_token.slice(0, 14)}...</p>
          )}
          {deposit.bachs_reference && (
            <p className="text-xs text-gray-500 mt-1">Ref: {deposit.bachs_reference}</p>
          )}
          {deposit.bachs_checkout_id && (
            <p className="text-xs text-gray-500 mt-1">Checkout: {deposit.bachs_checkout_id}</p>
          )}
        </div>
        <div className="col-span-2">
          <p className="text-sm text-gray-700">{new Date(deposit.created_at).toLocaleDateString()}</p>
          <p className="text-xs text-gray-500">{new Date(deposit.created_at).toLocaleTimeString()}</p>
        </div>
        <div className="col-span-3">
          {deposit.status === 'pending' ? (
            <div className="flex flex-col gap-2">
              {/* Payment proof button for manual deposits */}
              {isManual && deposit.payment_proof_url && (
                <Button
                  onClick={() => setPaymentProofDialog({ open: true, imageUrl: deposit.payment_proof_url, deposit })}
                  variant="outline"
                  size="sm"
                  className="text-xs min-h-[36px] border-blue-500 text-blue-600 hover:bg-blue-50"
                >
                  <ImageIcon className="w-4 h-4 mr-1" />
                  View Proof
                </Button>
              )}

              {/* Verify buttons for specific payment methods */}
              {isPaystack && (
                <Button
                  onClick={() => handleVerifyPaystackDeposit(deposit)}
                  disabled={verifyingDeposit === deposit.id}
                  variant="outline"
                  size="sm"
                  className="text-xs min-h-[36px] border-blue-500 text-blue-600 hover:bg-blue-50"
                >
                  {verifyingDeposit === deposit.id ? 'Verifying...' : 'Verify with Paystack'}
                </Button>
              )}
              {isHubtel && (
                <Button
                  onClick={() => handleVerifyHubtelDeposit(deposit)}
                  disabled={verifyingDeposit === deposit.id}
                  variant="outline"
                  size="sm"
                  className="text-xs min-h-[36px] border-orange-500 text-orange-600 hover:bg-orange-50"
                >
                  {verifyingDeposit === deposit.id ? 'Verifying...' : 'Verify with Hubtel'}
                </Button>
              )}
              {isKorapay && (
                <Button
                  onClick={() => handleVerifyKorapayDeposit(deposit)}
                  disabled={verifyingDeposit === deposit.id}
                  variant="outline"
                  size="sm"
                  className="text-xs min-h-[36px] border-indigo-500 text-indigo-600 hover:bg-indigo-50"
                >
                  {verifyingDeposit === deposit.id ? 'Verifying...' : 'Verify with Korapay'}
                </Button>
              )}
              {isMoolre && (
                <Button
                  onClick={() => handleVerifyMoolreDeposit(deposit)}
                  disabled={verifyingDeposit === deposit.id}
                  variant="outline"
                  size="sm"
                  className="text-xs min-h-[36px] border-teal-500 text-teal-600 hover:bg-teal-50"
                >
                  {verifyingDeposit === deposit.id ? 'Verifying...' : 'Verify with Moolre'}
                </Button>
              )}
              {isMoolreWeb && (
                <Button
                  onClick={() => handleVerifyMoolreWebDeposit(deposit)}
                  disabled={verifyingDeposit === deposit.id}
                  variant="outline"
                  size="sm"
                  className="text-xs min-h-[36px] border-cyan-500 text-cyan-600 hover:bg-cyan-50"
                >
                  {verifyingDeposit === deposit.id ? 'Verifying...' : 'Verify with Moolre Web'}
                </Button>
              )}
              {isExpressPay && (
                <Button
                  onClick={() => handleVerifyExpressPayDeposit(deposit)}
                  disabled={verifyingDeposit === deposit.id}
                  variant="outline"
                  size="sm"
                  className="text-xs min-h-[36px] border-emerald-500 text-emerald-600 hover:bg-emerald-50"
                >
                  {verifyingDeposit === deposit.id ? 'Verifying...' : 'Verify with expressPay'}
                </Button>
              )}
              {isBachs && (
                <Button
                  onClick={() => handleVerifyBachsDeposit(deposit)}
                  disabled={verifyingDeposit === deposit.id}
                  variant="outline"
                  size="sm"
                  className="text-xs min-h-[36px] border-indigo-500 text-indigo-600 hover:bg-indigo-50"
                >
                  {verifyingDeposit === deposit.id ? 'Verifying...' : 'Verify with Bachs'}
                </Button>
              )}

              {/* Manual approve/reject buttons for all pending deposits */}
              <div className="flex gap-2">
                <Button
                  onClick={() => handleApproveDeposit(deposit)}
                  disabled={approvingDeposit === deposit.id || verifyingDeposit === deposit.id}
                  variant="default"
                  size="sm"
                  className="flex-1 bg-green-600 hover:bg-green-700 text-white text-xs min-h-[36px]"
                >
                  {approvingDeposit === deposit.id ? 'Approving...' : 'Approve'}
                </Button>
                <Button
                  onClick={() => handleRejectDeposit(deposit.id)}
                  disabled={approvingDeposit === deposit.id || verifyingDeposit === deposit.id}
                  variant="destructive"
                  size="sm"
                  className="flex-1 text-xs min-h-[36px]"
                >
                  Reject
                </Button>
              </div>
            </div>
          ) : deposit.status === 'expired' ? (
            <div className="flex flex-col gap-2">
              {isHubtel && (
                <Button
                  onClick={() => handleVerifyHubtelDeposit(deposit)}
                  disabled={verifyingDeposit === deposit.id || approvingDeposit === deposit.id}
                  variant="outline"
                  size="sm"
                  className="text-xs min-h-[36px] border-orange-500 text-orange-600 hover:bg-orange-50"
                >
                  {verifyingDeposit === deposit.id ? 'Verifying...' : 'Verify with Hubtel'}
                </Button>
              )}
              {isKorapay && (
                <Button
                  onClick={() => handleVerifyKorapayDeposit(deposit)}
                  disabled={verifyingDeposit === deposit.id || approvingDeposit === deposit.id}
                  variant="outline"
                  size="sm"
                  className="text-xs min-h-[36px] border-indigo-500 text-indigo-600 hover:bg-indigo-50"
                >
                  {verifyingDeposit === deposit.id ? 'Verifying...' : 'Verify with Korapay'}
                </Button>
              )}
              {isExpressPay && (
                <Button
                  onClick={() => handleVerifyExpressPayDeposit(deposit)}
                  disabled={verifyingDeposit === deposit.id || approvingDeposit === deposit.id}
                  variant="outline"
                  size="sm"
                  className="text-xs min-h-[36px] border-orange-500 text-orange-600 hover:bg-orange-50"
                >
                  {verifyingDeposit === deposit.id ? 'Verifying...' : 'Verify with expressPay'}
                </Button>
              )}
              {(isMoolre || isMoolreWeb) && (
                <Button
                  onClick={() => handleVerifyExpiredMoolreDeposit(deposit)}
                  disabled={verifyingDeposit === deposit.id || approvingDeposit === deposit.id}
                  variant="outline"
                  size="sm"
                  className="text-xs min-h-[36px] border-orange-500 text-orange-600 hover:bg-orange-50"
                >
                  {verifyingDeposit === deposit.id ? 'Verifying...' : 'Verify with Moolre'}
                </Button>
              )}
              <div className="flex gap-2">
                <Button
                  onClick={() => handleApproveDeposit(deposit)}
                  disabled={approvingDeposit === deposit.id || verifyingDeposit === deposit.id}
                  variant="default"
                  size="sm"
                  className="flex-1 bg-green-600 hover:bg-green-700 text-white text-xs min-h-[36px]"
                >
                  {approvingDeposit === deposit.id ? 'Approving...' : 'Approve'}
                </Button>
                <Button
                  onClick={() => handleRejectDeposit(deposit.id)}
                  disabled={approvingDeposit === deposit.id || verifyingDeposit === deposit.id}
                  variant="destructive"
                  size="sm"
                  className="flex-1 text-xs min-h-[36px]"
                >
                  Reject
                </Button>
              </div>
            </div>
          ) : isManual && deposit.payment_proof_url ? (
            <Button
              onClick={() => setPaymentProofDialog({ open: true, imageUrl: deposit.payment_proof_url, deposit })}
              variant="outline"
              size="sm"
              className="text-xs min-h-[44px] border-blue-500 text-blue-600 hover:bg-blue-50"
            >
              <ImageIcon className="w-4 h-4 mr-1" />
              View Proof
            </Button>
          ) : deposit.status === 'approved' ? (
            <span className="text-xs text-green-600 flex items-center gap-1">
              <CheckCircle className="w-4 h-4" />
              Approved
            </span>
          ) : (
            <span className="text-xs text-red-600 flex items-center gap-1">
              <XCircle className="w-4 h-4" />
              Rejected
            </span>
          )}
        </div>
      </div>
    );
  }, [handleApproveDeposit, handleRejectDeposit, handleApproveManualDeposit, handleVerifyPaystackDeposit, handleVerifyHubtelDeposit, handleVerifyKorapayDeposit, handleVerifyMoolreDeposit, handleVerifyMoolreWebDeposit, handleVerifyExpiredMoolreDeposit, handleVerifyExpressPayDeposit, handleBanUserClick, approvingDeposit, verifyingDeposit, formatPaymentMethod, getPaymentMethodColors]);

  const renderMobileCard = useCallback((deposit, index) => {
    const depositMethod = deposit.deposit_method || deposit.payment_method;
    const isManual = depositMethod === 'manual' || depositMethod === 'momo';
    const isPaystack = depositMethod === 'paystack';
    const isHubtel = depositMethod === 'hubtel';
    const isKorapay = depositMethod === 'korapay';
    const isMoolre = depositMethod === 'moolre';
    const isMoolreWeb = depositMethod === 'moolre_web';
    const isExpressPay = depositMethod === 'expresspay';

    return (
      <div className="bg-white p-4 space-y-3">
        <div className="flex items-start justify-between">
          <div className="flex-1 min-w-0">
            <div className="flex items-center justify-between gap-1">
              <p className="font-semibold text-gray-900 text-base truncate">{deposit.profiles?.name || 'Unknown'}</p>
              <button
                onClick={() => handleBanUserClick(deposit)}
                title="Ban User"
                className="text-red-500 hover:text-red-700 p-1 hover:bg-red-50 rounded transition-colors shrink-0"
              >
                <ShieldAlert className="w-4.5 h-4.5" />
              </button>
            </div>
            <p className="text-sm text-gray-600 mt-1 break-all">{deposit.profiles?.email || deposit.user_id?.slice(0, 8)}</p>
            {deposit.profiles?.phone_number && (
              <p className="text-sm text-gray-500 mt-1">📱 {deposit.profiles.phone_number}</p>
            )}
          </div>
          <div className="text-right">
            <p className="font-semibold text-gray-900 text-lg">₵{deposit.amount?.toFixed(2) || '0.00'}</p>
            <span className={`inline-block mt-1 px-2.5 py-1 rounded-full text-xs font-medium ${deposit.status === 'approved' ? 'bg-green-100 text-green-700' :
              deposit.status === 'pending' ? 'bg-yellow-100 text-yellow-700' :
                deposit.status === 'expired' ? 'bg-orange-100 text-orange-700' :
                  'bg-red-100 text-red-700'
              }`}>
              {deposit.status}
            </span>
          </div>
        </div>
        <div className="pt-2 border-t border-gray-200 space-y-2">
          <div>
            <p className="text-xs text-gray-500">Payment Method</p>
            <span className={`inline-flex items-center px-2.5 py-1 rounded-full text-xs font-medium border mt-1 ${getPaymentMethodColors(depositMethod)}`}>
              {formatPaymentMethod(depositMethod)}
            </span>
            {deposit.paystack_reference && (
              <p className="text-xs text-gray-500 mt-1">Ref: {deposit.paystack_reference}</p>
            )}
            {deposit.client_reference && (
              <p className="text-xs text-gray-500 mt-1">Ref: {deposit.client_reference}</p>
            )}
            {deposit.checkout_id && !deposit.client_reference && (
              <p className="text-xs text-gray-500 mt-1">Checkout: {deposit.checkout_id}</p>
            )}
            {deposit.korapay_reference && (
              <p className="text-xs text-gray-500 mt-1">Ref: {deposit.korapay_reference}</p>
            )}
            {deposit.moolre_reference && (
              <p className="text-xs text-gray-500 mt-1">Ref: {deposit.moolre_reference}</p>
            )}
            {deposit.expresspay_order_id && (
              <p className="text-xs text-gray-500 mt-1">Order: {deposit.expresspay_order_id}</p>
            )}
            {deposit.expresspay_token && (
              <p className="text-xs text-gray-500 mt-1">Token: {deposit.expresspay_token}</p>
            )}
          </div>
          <div>
            <p className="text-xs text-gray-500">Date</p>
            <p className="text-sm text-gray-700">{new Date(deposit.created_at).toLocaleDateString()} {new Date(deposit.created_at).toLocaleTimeString()}</p>
          </div>
        </div>
        {deposit.status === 'pending' && (
          <div className="pt-3 border-t border-gray-200 space-y-2">
            {/* Payment proof button for manual deposits */}
            {isManual && deposit.payment_proof_url && (
              <Button
                onClick={() => setPaymentProofDialog({ open: true, imageUrl: deposit.payment_proof_url, deposit })}
                variant="outline"
                size="sm"
                className="w-full border-blue-500 text-blue-600 hover:bg-blue-50 min-h-[44px]"
              >
                <ImageIcon className="w-4 h-4 mr-2" />
                View Payment Proof
              </Button>
            )}

            {/* Verify buttons for specific payment methods */}
            {isPaystack && (
              <Button
                onClick={() => handleVerifyPaystackDeposit(deposit)}
                disabled={verifyingDeposit === deposit.id}
                variant="outline"
                size="sm"
                className="w-full border-blue-500 text-blue-600 hover:bg-blue-50 min-h-[44px]"
              >
                {verifyingDeposit === deposit.id ? 'Verifying...' : 'Verify with Paystack'}
              </Button>
            )}
            {isHubtel && (
              <Button
                onClick={() => handleVerifyHubtelDeposit(deposit)}
                disabled={verifyingDeposit === deposit.id}
                variant="outline"
                size="sm"
                className="w-full border-orange-500 text-orange-600 hover:bg-orange-50 min-h-[44px]"
              >
                {verifyingDeposit === deposit.id ? 'Verifying...' : 'Verify with Hubtel'}
              </Button>
            )}
            {isKorapay && (
              <Button
                onClick={() => handleVerifyKorapayDeposit(deposit)}
                disabled={verifyingDeposit === deposit.id}
                variant="outline"
                size="sm"
                className="w-full border-indigo-500 text-indigo-600 hover:bg-indigo-50 min-h-[44px]"
              >
                {verifyingDeposit === deposit.id ? 'Verifying...' : 'Verify with Korapay'}
              </Button>
            )}
            {isMoolre && (
              <Button
                onClick={() => handleVerifyMoolreDeposit(deposit)}
                disabled={verifyingDeposit === deposit.id}
                variant="outline"
                size="sm"
                className="w-full border-teal-500 text-teal-600 hover:bg-teal-50 min-h-[44px]"
              >
                {verifyingDeposit === deposit.id ? 'Verifying...' : 'Verify with Moolre'}
              </Button>
            )}
            {isMoolreWeb && (
              <Button
                onClick={() => handleVerifyMoolreWebDeposit(deposit)}
                disabled={verifyingDeposit === deposit.id}
                variant="outline"
                size="sm"
                className="w-full border-cyan-500 text-cyan-600 hover:bg-cyan-50 min-h-[44px]"
              >
                {verifyingDeposit === deposit.id ? 'Verifying...' : 'Verify with Moolre Web'}
              </Button>
            )}
            {isExpressPay && (
              <Button
                onClick={() => handleVerifyExpressPayDeposit(deposit)}
                disabled={verifyingDeposit === deposit.id}
                variant="outline"
                size="sm"
                className="w-full border-emerald-500 text-emerald-600 hover:bg-emerald-50 min-h-[44px]"
              >
                {verifyingDeposit === deposit.id ? 'Verifying...' : 'Verify with expressPay'}
              </Button>
            )}

            {/* Manual approve/reject buttons for all pending deposits */}
            <div className="flex gap-2">
              <Button
                onClick={() => handleApproveDeposit(deposit)}
                disabled={approvingDeposit === deposit.id || verifyingDeposit === deposit.id}
                variant="default"
                size="sm"
                className="flex-1 bg-green-600 hover:bg-green-700 text-white min-h-[44px]"
              >
                {approvingDeposit === deposit.id ? 'Approving...' : 'Approve'}
              </Button>
              <Button
                onClick={() => handleRejectDeposit(deposit.id)}
                disabled={approvingDeposit === deposit.id || verifyingDeposit === deposit.id}
                variant="destructive"
                size="sm"
                className="flex-1 min-h-[44px]"
              >
                Reject
              </Button>
            </div>
          </div>
        )}
        {deposit.status === 'expired' && (
          <div className="pt-3 border-t border-gray-200 space-y-2">
            {isHubtel && (
              <Button
                onClick={() => handleVerifyHubtelDeposit(deposit)}
                disabled={verifyingDeposit === deposit.id || approvingDeposit === deposit.id}
                variant="outline"
                size="sm"
                className="w-full border-orange-500 text-orange-600 hover:bg-orange-50 min-h-[44px]"
              >
                {verifyingDeposit === deposit.id ? 'Verifying...' : 'Verify with Hubtel'}
              </Button>
            )}
            {isKorapay && (
              <Button
                onClick={() => handleVerifyKorapayDeposit(deposit)}
                disabled={verifyingDeposit === deposit.id || approvingDeposit === deposit.id}
                variant="outline"
                size="sm"
                className="w-full border-indigo-500 text-indigo-600 hover:bg-indigo-50 min-h-[44px]"
              >
                {verifyingDeposit === deposit.id ? 'Verifying...' : 'Verify with Korapay'}
              </Button>
            )}
            {isExpressPay && (
              <Button
                onClick={() => handleVerifyExpressPayDeposit(deposit)}
                disabled={verifyingDeposit === deposit.id || approvingDeposit === deposit.id}
                variant="outline"
                size="sm"
                className="w-full border-orange-500 text-orange-600 hover:bg-orange-50 min-h-[44px]"
              >
                {verifyingDeposit === deposit.id ? 'Verifying...' : 'Verify with expressPay'}
              </Button>
            )}
            {(isMoolre || isMoolreWeb) && (
              <Button
                onClick={() => handleVerifyExpiredMoolreDeposit(deposit)}
                disabled={verifyingDeposit === deposit.id || approvingDeposit === deposit.id}
                variant="outline"
                size="sm"
                className="w-full border-orange-500 text-orange-600 hover:bg-orange-50 min-h-[44px]"
              >
                {verifyingDeposit === deposit.id ? 'Verifying...' : 'Verify with Moolre'}
              </Button>
            )}
            <div className="flex gap-2">
              <Button
                onClick={() => handleApproveDeposit(deposit)}
                disabled={approvingDeposit === deposit.id || verifyingDeposit === deposit.id}
                variant="default"
                size="sm"
                className="flex-1 bg-green-600 hover:bg-green-700 text-white min-h-[44px]"
              >
                {approvingDeposit === deposit.id ? 'Approving...' : 'Approve'}
              </Button>
              <Button
                onClick={() => handleRejectDeposit(deposit.id)}
                disabled={approvingDeposit === deposit.id || verifyingDeposit === deposit.id}
                variant="destructive"
                size="sm"
                className="flex-1 min-h-[44px]"
              >
                Reject
              </Button>
            </div>
          </div>
        )}
        {isManual && deposit.payment_proof_url && deposit.status !== 'pending' && deposit.status !== 'expired' && (
          <div className="pt-3 border-t border-gray-200">
            <Button
              onClick={() => setPaymentProofDialog({ open: true, imageUrl: deposit.payment_proof_url, deposit })}
              variant="outline"
              size="sm"
              className="w-full border-blue-500 text-blue-600 hover:bg-blue-50 min-h-[44px]"
            >
              <ImageIcon className="w-4 h-4 mr-2" />
              View Payment Proof
            </Button>
          </div>
        )}
      </div>
    );
  }, [handleApproveDeposit, handleRejectDeposit, handleApproveManualDeposit, handleVerifyPaystackDeposit, handleVerifyHubtelDeposit, handleVerifyKorapayDeposit, handleVerifyMoolreDeposit, handleVerifyMoolreWebDeposit, handleVerifyExpiredMoolreDeposit, handleVerifyExpressPayDeposit, handleBanUserClick, approvingDeposit, verifyingDeposit, formatPaymentMethod, getPaymentMethodColors]);

  if (isLoading) {
    return (
      <div className="bg-white border border-gray-200 rounded-lg p-4 sm:p-6 shadow-sm">
        <div className="space-y-4">
          <div className="h-8 bg-gray-200 rounded animate-pulse w-1/3"></div>
          <div className="h-12 bg-gray-200 rounded animate-pulse"></div>
          <div className="space-y-2">
            {[1, 2, 3, 4, 5].map((i) => (
              <div key={i} className="h-24 bg-gray-200 rounded animate-pulse"></div>
            ))}
          </div>
        </div>
      </div>
    );
  }

  const useVirtualScroll = filteredDeposits.length > VIRTUAL_SCROLL_THRESHOLD;

  return (
    <div className="bg-white border border-gray-200 rounded-lg p-4 sm:p-6 shadow-sm w-full max-w-full overflow-hidden">
      <div className="flex flex-col gap-4 mb-6">
        <div className="flex flex-col sm:flex-row gap-4 items-start sm:items-center justify-between">
          <div className="flex items-center gap-4">
            <h2 className="text-xl sm:text-2xl font-bold text-gray-900">Payment Deposits</h2>
            <Button
              onClick={() => {
                refetch();
                if (onRefresh) onRefresh();
              }}
              disabled={refreshing}
              variant="outline"
              size="sm"
              className="flex items-center gap-2 min-h-[44px]"
            >
              <RefreshCw className={`w-4 h-4 ${refreshing ? 'animate-spin' : ''}`} />
              Refresh
            </Button>
          </div>
        </div>
        <div className="flex flex-col gap-3">
          <div className="relative">
            <Search className="absolute left-3 top-1/2 transform -translate-y-1/2 text-gray-400 w-5 h-5" />
            <Input
              placeholder="Search by username, email, phone, or transaction ID..."
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              className="pl-11 h-12 text-base"
            />
          </div>
          <div className="flex flex-col sm:flex-row gap-3">
            <div className="flex-1">
              <Input
                type="date"
                placeholder="Filter by date"
                value={dateFilter}
                onChange={(e) => {
                  setDateFilter(e.target.value);
                  setPage(1);
                }}
                className="w-full h-12 text-base"
              />
            </div>
            <Select value={statusFilter} onValueChange={setStatusFilter}>
              <SelectTrigger className="w-full sm:w-48 min-h-[44px]">
                <Filter className="w-4 h-4 mr-2" />
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All Status</SelectItem>
                <SelectItem value="pending">Pending</SelectItem>
                <SelectItem value="approved">Approved</SelectItem>
                <SelectItem value="rejected">Rejected</SelectItem>
                <SelectItem value="expired">Expired</SelectItem>
              </SelectContent>
            </Select>
            <Select value={paymentMethodFilter} onValueChange={setPaymentMethodFilter}>
              <SelectTrigger className="w-full sm:w-52 min-h-[44px]">
                <Filter className="w-4 h-4 mr-2" />
                <SelectValue placeholder="All Methods" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All Payment Methods</SelectItem>
                <SelectItem value="moolre_all">Moolre (All)</SelectItem>
                <SelectItem value="moolre_web">Moolre Web</SelectItem>
                <SelectItem value="moolre">Moolre (Direct)</SelectItem>
                <SelectItem value="hubtel">Hubtel</SelectItem>
                <SelectItem value="korapay">Korapay</SelectItem>
                <SelectItem value="paystack">Paystack</SelectItem>
                <SelectItem value="expresspay">ExpressPay</SelectItem>
                <SelectItem value="manual">Manual / MoMo</SelectItem>
                <SelectItem value="bachs">Bachs</SelectItem>
              </SelectContent>
            </Select>
          </div>
        </div>
      </div>

      {filteredDeposits.length === 0 ? (
        <p className="text-gray-600 text-center py-8">No deposits found</p>
      ) : (
        <>
          <ResponsiveTable
            items={paginatedDeposits}
            renderTableHeader={renderTableHeader}
            renderTableRow={renderTableRow}
            renderCard={renderMobileCard}
            useVirtualScroll={useVirtualScroll}
            emptyMessage="No deposits found"
            minTableWidth="1200px"
            itemHeight={100}
          />

          <div className="flex items-center justify-between mt-4">
            <div className="text-sm text-gray-600">
              Showing {displayTotal > 0 ? (page - 1) * ITEMS_PER_PAGE + 1 : 0} to {Math.min(page * ITEMS_PER_PAGE, displayTotal)} of {displayTotal} deposits
            </div>
            <div className="flex items-center gap-2">
              <Button
                onClick={() => setPage(prev => Math.max(1, prev - 1))}
                disabled={page === 1}
                variant="outline"
                size="sm"
              >
                Previous
              </Button>
              <div className="flex items-center gap-1">
                {Array.from({ length: Math.min(5, totalPages) }, (_, i) => {
                  let pageNum;
                  if (totalPages <= 5) {
                    pageNum = i + 1;
                  } else if (page <= 3) {
                    pageNum = i + 1;
                  } else if (page >= totalPages - 2) {
                    pageNum = totalPages - 4 + i;
                  } else {
                    pageNum = page - 2 + i;
                  }
                  return (
                    <Button
                      key={pageNum}
                      onClick={() => setPage(pageNum)}
                      variant={page === pageNum ? "default" : "outline"}
                      size="sm"
                      className={page === pageNum ? "bg-indigo-600 hover:bg-indigo-700 text-white" : ""}
                    >
                      {pageNum}
                    </Button>
                  );
                })}
              </div>
              <Button
                onClick={() => setPage(prev => Math.min(Math.max(1, totalPages), prev + 1))}
                disabled={page >= totalPages || totalPages <= 1}
                variant="outline"
                size="sm"
              >
                Next
              </Button>
            </div>
          </div>
        </>
      )}

      {/* Manual Reference Input Dialog */}
      <Dialog open={manualRefDialog.open} onOpenChange={(open) => {
        if (!open) {
          setManualRefDialog({ open: false, deposit: null, error: null, paymentMethod: null });
          setManualReference('');
        }
      }}>
        <DialogContent className="sm:max-w-[500px]">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <AlertCircle className="w-5 h-5 text-yellow-600" />
              Manual {(() => {
                const method = manualRefDialog.paymentMethod || 'paystack';
                if (method === 'hubtel') return 'Hubtel';
                if (method === 'korapay') return 'Korapay';
                if (method === 'moolre' || method === 'moolre_expired') return 'Moolre';
                if (method === 'moolre_web') return 'Moolre Web';
                return 'Paystack';
              })()} Reference Required
            </DialogTitle>
            <DialogDescription>
              The system couldn't automatically find the {(() => {
                const method = manualRefDialog.paymentMethod || 'paystack';
                if (method === 'hubtel') return 'Hubtel';
                if (method === 'korapay') return 'Korapay';
                if (method === 'moolre' || method === 'moolre_expired') return 'Moolre';
                if (method === 'moolre_web') return 'Moolre Web';
                return 'Paystack';
              })()} reference for this transaction.
              Please enter the {(() => {
                const method = manualRefDialog.paymentMethod || 'paystack';
                if (method === 'hubtel') return 'Hubtel';
                if (method === 'korapay') return 'Korapay';
                if (method === 'moolre' || method === 'moolre_expired') return 'Moolre';
                if (method === 'moolre_web') return 'Moolre Web';
                return 'Paystack';
              })()} reference manually to verify the deposit.
            </DialogDescription>
          </DialogHeader>

          {manualRefDialog.deposit && (
            <div className="space-y-4 py-4">
              <div className="bg-gray-50 p-3 rounded-md space-y-1 text-sm">
                <p><span className="font-medium">Transaction ID:</span> {manualRefDialog.deposit.id}</p>
                <p><span className="font-medium">Amount:</span> ₵{manualRefDialog.deposit.amount?.toFixed(2) || '0.00'}</p>
                <p><span className="font-medium">Date:</span> {new Date(manualRefDialog.deposit.created_at).toLocaleString()}</p>
              </div>

              <div className="space-y-2">
                <label htmlFor="manual-ref" className="text-sm font-medium">
                  {(() => {
                    const method = manualRefDialog.paymentMethod || 'paystack';
                    if (method === 'hubtel') return 'Hubtel Client Reference';
                    if (method === 'korapay') return 'Korapay Reference';
                    if (method === 'moolre' || method === 'moolre_expired') return 'Moolre ID';
                    if (method === 'moolre_web') return 'Moolre Web Reference';
                    return 'Paystack Reference';
                  })()}
                </label>
                <Input
                  id="manual-ref"
                  placeholder={(() => {
                    const method = manualRefDialog.paymentMethod || 'paystack';
                    if (method === 'hubtel') return 'e.g., client_reference (e.g. UUID)';
                    if (method === 'korapay') return 'e.g., KPY-... or client reference';
                    if (method === 'moolre' || method === 'moolre_expired' || method === 'moolre_web') return 'e.g., MOOLRE_WEB_abc123_1234567890';
                    return 'e.g., ref_abc123xyz';
                  })()}
                  value={manualReference}
                  onChange={(e) => setManualReference(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && manualReference.trim()) {
                      handleManualReferenceSubmit();
                    }
                  }}
                  className="h-12 text-base"
                  autoFocus
                />
                <p className="text-xs text-gray-500">
                  Enter the {(() => {
                    const method = manualRefDialog.paymentMethod || 'paystack';
                    if (method === 'hubtel') return 'Hubtel';
                    if (method === 'korapay') return 'Korapay';
                    if (method === 'moolre' || method === 'moolre_expired') return 'Moolre';
                    if (method === 'moolre_web') return 'Moolre Web';
                    return 'Paystack';
                  })()} transaction reference
                </p>
              </div>

              {manualRefDialog.suggestions && manualRefDialog.suggestions.length > 0 && (
                <div className="bg-blue-50 border border-blue-200 rounded-md p-3">
                  <p className="text-sm font-medium text-blue-900 mb-2">Suggestions:</p>
                  <ul className="text-xs text-blue-800 space-y-1 list-disc list-inside">
                    {manualRefDialog.suggestions.map((suggestion, idx) => (
                      <li key={idx}>{suggestion}</li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          )}

          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => {
                setManualRefDialog({ open: false, deposit: null, error: null, paymentMethod: null });
                setManualReference('');
              }}
              disabled={verifyingDeposit === manualRefDialog.deposit?.id}
            >
              Cancel
            </Button>
            <Button
              onClick={handleManualReferenceSubmit}
              disabled={!manualReference.trim() || verifyingDeposit === manualRefDialog.deposit?.id}
              className="bg-blue-600 hover:bg-blue-700"
            >
              {verifyingDeposit === manualRefDialog.deposit?.id ? 'Verifying...' : 'Verify with Reference'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Payment Proof Image Dialog */}
      <Dialog open={paymentProofDialog.open} onOpenChange={(open) => {
        if (!open) {
          setPaymentProofDialog({ open: false, imageUrl: null, deposit: null });
        }
      }}>
        <DialogContent className="sm:max-w-[90vw] max-w-[95vw] p-0">
          <DialogHeader className="px-6 pt-6 pb-4">
            <DialogTitle className="flex items-center gap-2">
              <ImageIcon className="w-5 h-5 text-blue-600" />
              Payment Proof Screenshot
            </DialogTitle>
          </DialogHeader>
          <div className="px-6 pb-6 space-y-4">
            {/* Show current manual deposit details if this is a manual deposit */}
            {paymentProofDialog.deposit && (paymentProofDialog.deposit.deposit_method === 'manual' || paymentProofDialog.deposit.deposit_method === 'momo') && manualDepositDetails && (
              <div className="bg-blue-50 border border-blue-200 rounded-lg p-4">
                <div className="flex items-start gap-2 mb-2">
                  <Info className="w-5 h-5 text-blue-600 mt-0.5" />
                  <div className="flex-1">
                    <p className="text-sm font-semibold text-blue-900 mb-2">Current Manual Deposit Details:</p>
                    <div className="space-y-1 text-sm text-blue-800">
                      <p><span className="font-medium">Phone Number:</span> {manualDepositDetails.phone_number}</p>
                      <p><span className="font-medium">Account Name:</span> {manualDepositDetails.account_name}</p>
                    </div>
                  </div>
                </div>
              </div>
            )}
            {paymentProofDialog.imageUrl ? (
              <div className="relative w-full flex items-center justify-center bg-gray-100 rounded-lg overflow-hidden">
                <img
                  src={paymentProofDialog.imageUrl}
                  alt="Payment proof"
                  className="max-w-full max-h-[70vh] object-contain"
                  onError={(e) => {
                    e.target.style.display = 'none';
                    e.target.nextSibling.style.display = 'flex';
                  }}
                />
                <div className="hidden items-center justify-center p-8 text-gray-500">
                  <div className="text-center">
                    <ImageIcon className="w-12 h-12 mx-auto mb-2 text-gray-400" />
                    <p>Failed to load image</p>
                    <a
                      href={paymentProofDialog.imageUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-blue-600 hover:underline mt-2 inline-block"
                    >
                      Open in new tab
                    </a>
                  </div>
                </div>
              </div>
            ) : (
              <div className="flex items-center justify-center p-8 text-gray-500">
                <p>No payment proof available</p>
              </div>
            )}
          </div>
        </DialogContent>
      </Dialog>

      {/* Ban User Dialog */}
      <Dialog open={banUserDialog.open} onOpenChange={(open) => {
        if (!open && !banUserDialog.isBanning) {
          setBanUserDialog({ open: false, deposit: null, reason: 'Deposit exploit', rejectPending: true, isBanning: false });
        }
      }}>
        <DialogContent className="sm:max-w-[500px]">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-red-600">
              <ShieldAlert className="w-5 h-5" />
              Ban User & Reject Transactions
            </DialogTitle>
            <DialogDescription>
              This will permanently ban the user, prevent them from logging in, block their IP and device fingerprint, and reject their pending deposits.
            </DialogDescription>
          </DialogHeader>

          {banUserDialog.deposit && (
            <div className="space-y-4 py-4">
              <div className="bg-red-50 border border-red-100 p-3 rounded-md space-y-1 text-sm text-red-950">
                <p><span className="font-semibold">User:</span> {banUserDialog.deposit.profiles?.name || 'Unknown'}</p>
                <p><span className="font-semibold">Email:</span> {banUserDialog.deposit.profiles?.email || 'N/A'}</p>
                <p><span className="font-semibold">Phone:</span> {banUserDialog.deposit.profiles?.phone_number || 'N/A'}</p>
                <p><span className="font-semibold">IP Address:</span> {banUserDialog.deposit.profiles?.registration_ip || 'N/A'}</p>
              </div>

              <div className="space-y-2">
                <label htmlFor="ban-reason" className="text-sm font-medium text-gray-700">
                  Ban Reason
                </label>
                <Input
                  id="ban-reason"
                  placeholder="e.g. Deposit exploit / fake screenshots"
                  value={banUserDialog.reason}
                  onChange={(e) => setBanUserDialog(prev => ({ ...prev, reason: e.target.value }))}
                  className="h-12 text-base"
                />
              </div>

              <div className="flex items-center gap-2 pt-2">
                <input
                  type="checkbox"
                  id="reject-pending"
                  checked={banUserDialog.rejectPending}
                  onChange={(e) => setBanUserDialog(prev => ({ ...prev, rejectPending: e.target.checked }))}
                  className="w-4 h-4 text-red-600 border-gray-300 rounded focus:ring-red-500"
                />
                <label htmlFor="reject-pending" className="text-sm font-medium text-gray-700">
                  Reject all pending deposits for this user
                </label>
              </div>
            </div>
          )}

          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => setBanUserDialog({ open: false, deposit: null, reason: 'Deposit exploit', rejectPending: true, isBanning: false })}
              disabled={banUserDialog.isBanning}
            >
              Cancel
            </Button>
            <Button
              onClick={handleBanUserSubmit}
              disabled={banUserDialog.isBanning}
              variant="destructive"
            >
              {banUserDialog.isBanning ? 'Banning...' : 'Confirm Ban'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
});

AdminDeposits.displayName = 'AdminDeposits';

export default AdminDeposits;


