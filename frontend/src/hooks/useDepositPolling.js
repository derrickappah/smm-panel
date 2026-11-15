import { useEffect, useRef, useCallback, useState } from 'react';
import { supabase } from '@/lib/supabase';
import { getCurrentUser } from '@/lib/currentUser';
import { toast } from 'sonner';

/**
 * Hook to automatically poll transaction status and refresh UI when deposit is confirmed
 * Note: Balance updates are handled by the atomic database function, this hook only verifies and refreshes UI
 * 
 * @param {Object} pendingTransaction - The pending transaction object
 * @param {Function} onUpdateUser - Callback to refresh user data
 * @param {Function} setPendingTransaction - Function to clear pending transaction
 * @param {Function} setOptimisticBalance - Function to set optimistic balance for instant UI updates
 * @param {Object} options - Configuration options
 * @param {number} options.interval - Polling interval in milliseconds (default: 2000)
 * @param {number} options.maxDuration - Maximum polling duration in milliseconds (default: 180000 = 3 minutes)
 * @param {number} options.maxAttempts - Maximum number of polling attempts (default: 90)
 * @param {Function} options.onStatusChange - Optional callback when transaction status changes (receives new status)
 * 
 * @returns {Object} - { isPolling, stopPolling }
 */
export function useDepositPolling(
  pendingTransaction,
  onUpdateUser,
  setPendingTransaction,
  setOptimisticBalance,
  options = {}
) {
  const {
    initialInterval = 20000,  // Backup poll every 20s (Supabase Realtime delivers instant updates)
    baseInterval = 25000,     // Relaxed interval after initial phase
    longInterval = 30000,     // 30s for long-running checks
    maxDuration = 180000,     // 3 minutes
    maxAttempts = 30,
    onStatusChange
  } = options;

  const intervalRef = useRef(null);
  const currentIntervalRef = useRef(initialInterval);
  const attemptsRef = useRef(0);
  const startTimeRef = useRef(null);
  const isPollingRef = useRef(false);
  const isTabVisibleRef = useRef(true);
  const processedTransactionIdsRef = useRef(new Set());
  const [isPollingState, setIsPollingState] = useState(false);

  /**
   * Check transaction status via lightweight API endpoint
   */
  const checkTransactionStatus = useCallback(async (transactionId) => {
    try {
      // Get the current session for authentication
      const { data: { session } } = await supabase.auth.getSession();

      const headers = {
        'Content-Type': 'application/json'
      };

      // Add authorization header if session exists
      if (session?.access_token) {
        headers['Authorization'] = `Bearer ${session.access_token}`;
      }

      const response = await fetch(`/api/check-transaction-status?transactionId=${transactionId}`, {
        method: 'GET',
        headers
      });

      if (!response.ok) {
        throw new Error(`Status check failed: ${response.status}`);
      }

      const data = await response.json();
      return data;
    } catch (error) {
      console.error('Error checking transaction status:', error);
      throw error;
    }
  }, []);

  /**
   * Mark transaction as rejected when polling times out
   */
  const markTransactionAsRejected = useCallback(async (transactionId, reason) => {
    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session) {
        console.warn('No authenticated session found, cannot update transaction status');
        return;
      }

      const response = await fetch('/api/reject-pending-deposit', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${session.access_token}`
        },
        body: JSON.stringify({ transactionId, reason })
      });

      if (!response.ok) {
        const errorData = await response.json().catch(() => ({}));
        console.error('Error securely rejecting transaction:', errorData);
      } else {
        console.log('Transaction securely marked as rejected:', { transactionId, reason });
        
        // Call status change callback if provided
        if (onStatusChange) {
          onStatusChange('rejected');
        }
        
        // Clear pending transaction
        setPendingTransaction(null);
        
        // Show error message to user
        toast.error('Payment verification timed out. The transaction has been marked as rejected. Please try again.');
        
        // Refresh user data
        onUpdateUser();
      }
    } catch (error) {
      console.error('Error instructing server to mark transaction as rejected:', error);
    }
  }, [onStatusChange, setPendingTransaction, onUpdateUser]);

  /**
   * Verify balance was updated when transaction is approved (read-only check)
   * Note: Balance is already updated by the atomic database function, we just verify and refresh UI
   */
  const verifyBalanceForTransaction = useCallback(async (transaction) => {
    try {
      let currentBalance;

      if (transaction.balance !== undefined && transaction.balance !== null && !Number.isNaN(Number(transaction.balance))) {
        currentBalance = parseFloat(transaction.balance);
      } else {
        const authUser = await getCurrentUser();
        if (!authUser) {
          console.warn('No authenticated user found for balance verification');
          return false;
        }

        // Get current balance (read-only check)
        const { data: profile, error: profileError } = await supabase
          .from('profiles')
          .select('balance')
          .eq('id', authUser.id)
          .single();

        if (profileError) {
          console.error('Error fetching profile for balance verification:', profileError);
          return false;
        }

        currentBalance = parseFloat(profile.balance || 0);
      }

      const transactionAmount = parseFloat(transaction.amount);

      console.log('✅ Transaction approved - balance verified:', {
        transactionAmount,
        currentBalance
      });

      // Set optimistic balance for instant UI update
      setOptimisticBalance(currentBalance);

      // Refresh user data
      onUpdateUser();

      // Show success message
      toast.success(`Payment confirmed! ₵${transactionAmount.toFixed(2)} added to your balance.`);

      return true;
    } catch (error) {
      console.error('Error in verifyBalanceForTransaction:', error);
      return false;
    }
  }, [onUpdateUser, setOptimisticBalance]);

  const stopPolling = useCallback(() => {
    if (intervalRef.current) {
      clearInterval(intervalRef.current);
      intervalRef.current = null;
    }
    isPollingRef.current = false;
    setIsPollingState(false);
    console.log('Stopped deposit polling');
  }, []);

  const handleResolvedTransaction = useCallback(async (transactionId, statusData) => {
    const txStatus = statusData?.status;
    if (txStatus === 'approved') {
      if (onStatusChange) {
        onStatusChange('approved');
      }

      if (!processedTransactionIdsRef.current.has(transactionId)) {
        processedTransactionIdsRef.current.add(transactionId);
        const success = await verifyBalanceForTransaction({
          id: transactionId,
          amount: statusData.amount || pendingTransaction?.amount,
          balance: statusData.balance
        });
        setPendingTransaction(null);
        stopPolling();
        if (!success) {
          onUpdateUser();
        }
      } else {
        setPendingTransaction(null);
        stopPolling();
      }
      return true;
    }

    if (txStatus === 'rejected' || txStatus === 'failed') {
      if (onStatusChange) {
        onStatusChange(txStatus);
      }
      setPendingTransaction(null);
      stopPolling();
      toast.error('Payment was not successful. Please try again.');
      return true;
    }

    return false;
  }, [onStatusChange, verifyBalanceForTransaction, pendingTransaction?.amount, setPendingTransaction, stopPolling, onUpdateUser]);

  /**
   * Poll transaction status (relaxed backup for Supabase Realtime)
   */
  const pollTransaction = useCallback(async () => {
    if (!pendingTransaction || !pendingTransaction.id) {
      return;
    }

    const transactionId = pendingTransaction.id;
    attemptsRef.current += 1;

    // Check if we've exceeded max attempts
    if (attemptsRef.current > maxAttempts) {
      console.log('Max polling attempts reached, stopping and marking transaction as rejected...');
      await markTransactionAsRejected(transactionId, 'Max polling attempts reached');
      stopPolling();
      return;
    }

    // Check if we've exceeded max duration
    if (startTimeRef.current) {
      const elapsed = Date.now() - startTimeRef.current;
      if (elapsed > maxDuration) {
        console.log('Max polling duration reached, stopping and marking transaction as rejected...');
        await markTransactionAsRejected(transactionId, 'Max polling duration reached');
        stopPolling();
        return;
      }
    }

    try {
      const statusData = await checkTransactionStatus(transactionId);
      const resolved = await handleResolvedTransaction(transactionId, statusData);

      if (!resolved) {
        const elapsed = Date.now() - startTimeRef.current;
        let nextInterval = initialInterval;

        if (elapsed > 120000) {
          nextInterval = longInterval;
        } else if (elapsed > 30000) {
          nextInterval = baseInterval;
        }

        if (nextInterval !== currentIntervalRef.current) {
          console.log(`Adjusting polling interval to ${nextInterval}ms`);
          currentIntervalRef.current = nextInterval;
          if (intervalRef.current) {
            clearInterval(intervalRef.current);
          }
          if (isPollingRef.current && isTabVisibleRef.current) {
            intervalRef.current = setInterval(() => {
              pollTransaction();
            }, nextInterval);
          }
        }

        console.log(`Transaction still pending (attempt ${attemptsRef.current}/${maxAttempts})`);
      }
    } catch (error) {
      console.error('Error polling transaction:', error);
      if (attemptsRef.current > 10 && attemptsRef.current % 5 === 0) {
        await markTransactionAsRejected(transactionId, 'Multiple polling errors');
        stopPolling();
      }
    }
  }, [
    pendingTransaction,
    checkTransactionStatus,
    handleResolvedTransaction,
    markTransactionAsRejected,
    stopPolling,
    maxAttempts,
    maxDuration,
    initialInterval,
    baseInterval,
    longInterval
  ]);

  /**
   * Start polling
   */
  const startPolling = useCallback(() => {
    if (!pendingTransaction || !pendingTransaction.id) {
      return;
    }

    if (processedTransactionIdsRef.current.has(pendingTransaction.id)) {
      return;
    }

    if (isPollingRef.current) {
      stopPolling();
    }

    console.log('Starting deposit listener + backup polling for transaction:', pendingTransaction.id);

    isPollingRef.current = true;
    setIsPollingState(true);
    attemptsRef.current = 0;
    startTimeRef.current = Date.now();
    currentIntervalRef.current = initialInterval;

    // Immediate one-shot sync (covers redirects where webhook completed before Realtime attached)
    pollTransaction();

    if (isTabVisibleRef.current) {
      intervalRef.current = setInterval(() => {
        pollTransaction();
      }, initialInterval);
    }
  }, [pendingTransaction, pollTransaction, initialInterval, stopPolling]);

  /**
   * Effect to manage Supabase Realtime subscription + backup polling based on pending transaction
   */
  useEffect(() => {
    const handleVisibilityChange = () => {
      const isVisible = document.visibilityState === 'visible';
      isTabVisibleRef.current = isVisible;

      if (isVisible && isPollingRef.current && !intervalRef.current) {
        console.log('Tab visible, resuming backup polling');
        pollTransaction();
        intervalRef.current = setInterval(() => {
          pollTransaction();
        }, currentIntervalRef.current);
      } else if (!isVisible && intervalRef.current) {
        console.log('Tab hidden, pausing backup polling');
        clearInterval(intervalRef.current);
        intervalRef.current = null;
      }
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);

    let realtimeChannel = null;
    if (pendingTransaction && pendingTransaction.id) {
      const txId = pendingTransaction.id;
      startPolling();

      realtimeChannel = supabase
        .channel(`tx-status-${txId}`)
        .on(
          'postgres_changes',
          {
            event: 'UPDATE',
            schema: 'public',
            table: 'transactions',
            filter: `id=eq.${txId}`
          },
          (payload) => {
            const updated = payload?.new;
            if (updated && (updated.status === 'approved' || updated.status === 'rejected' || updated.status === 'failed')) {
              handleResolvedTransaction(txId, {
                status: updated.status,
                amount: updated.amount
              });
            }
          }
        )
        .subscribe();
    } else {
      stopPolling();
    }

    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      if (realtimeChannel) {
        supabase.removeChannel(realtimeChannel);
      }
      stopPolling();
    };
  }, [pendingTransaction?.id, startPolling, stopPolling, pollTransaction, handleResolvedTransaction]);

  return {
    isPolling: isPollingState,
    stopPolling
  };
}
