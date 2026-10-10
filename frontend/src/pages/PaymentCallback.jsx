import React, { useEffect, useState, useRef } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { supabase } from '@/lib/supabase';
import { toast } from 'sonner';
import { CheckCircle, XCircle, Loader2 } from 'lucide-react';
import { trackMetaEvent } from '@/lib/metaPixel';
import { formatUserErrorMessage } from '@/lib/errorHandler';

/**
 * Payment Callback Page
 * 
 * Handles payment callbacks from payment gateways (Korapay, Paystack, etc.)
 * Verifies payment status and updates transaction accordingly
 */
const PaymentCallback = ({ onUpdateUser }) => {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const [status, setStatus] = useState('verifying'); // 'verifying', 'success', 'failed'
  const [message, setMessage] = useState('Verifying payment...');
  const retryCountRef = useRef(0);
  const MAX_RETRIES = 12; // Maximum 12 retries (1 minute total)

  useEffect(() => {
    // Reset retry count for new payment verification
    retryCountRef.current = 0;

    const verifyPayment = async () => {
      try {
        // Clean and normalize the query string.
        // Some gateways (like expressPay) append "?token=...&order-id=..." to a redirect-url
        // that already contains "?", creating malformed double question marks: "?method=expresspay?token=..."
        const rawSearch = window.location.search || '';
        const normalizedSearch = rawSearch ? rawSearch.charAt(0) + rawSearch.slice(1).replace(/\?/g, '&') : '';
        const params = new URLSearchParams(normalizedSearch);

        // Also check hash params in case of hash routing or hash query strings
        const hashSearch = window.location.hash.includes('?')
          ? window.location.hash.substring(window.location.hash.indexOf('?'))
          : '';
        const normalizedHashSearch = hashSearch ? hashSearch.charAt(0) + hashSearch.slice(1).replace(/\?/g, '&') : '';
        const hashParams = new URLSearchParams(normalizedHashSearch || window.location.hash.substring(1));

        const getParam = (key) => params.get(key) || hashParams.get(key) || searchParams.get(key);

        const rawMethod = (getParam('method') || '').toLowerCase().trim();
        const tokenParam = getParam('token');
        const orderIdParam = getParam('order-id') || getParam('order_id');

        // Extract reference
        const reference = getParam('reference') ||
          getParam('ref') ||
          getParam('trxref') ||
          getParam('reference_id') ||
          getParam('externalref') ||
          getParam('external_ref') ||
          getParam('session_id') ||
          getParam('checkout_id') ||
          tokenParam ||
          orderIdParam;

        // Determine payment method robustly
        let paymentMethod = 'korapay';
        if (
          rawMethod.includes('bachs') ||
          (reference && reference.startsWith('BACHS_')) ||
          (reference && reference.startsWith('chk_')) ||
          getParam('session_id')?.startsWith('chk_')
        ) {
          paymentMethod = 'bachs';
        } else if (
          rawMethod.includes('expresspay') ||
          Boolean(tokenParam) ||
          (orderIdParam && (orderIdParam.startsWith('EXP_') || orderIdParam.toLowerCase().includes('exp')))
        ) {
          paymentMethod = 'expresspay';
        } else if (rawMethod.includes('moolre_web') || (reference && reference.startsWith('MOOLRE_WEB_'))) {
          paymentMethod = 'moolre_web';
        } else if (rawMethod.includes('moolre') || (reference && reference.startsWith('MOOLRE_'))) {
          paymentMethod = 'moolre';
        } else if (rawMethod.includes('paystack') || getParam('trxref')) {
          paymentMethod = 'paystack';
        } else if (rawMethod.includes('korapay')) {
          paymentMethod = 'korapay';
        } else if (rawMethod) {
          paymentMethod = rawMethod;
        }

        // Validate reference format and length
        const isValidReference = (ref) => {
          return ref &&
            typeof ref === 'string' &&
            ref.length >= 3 &&
            ref.length <= 1024 &&
            /^[a-zA-Z0-9_\-\.]+$/.test(ref);
        };

        if (!reference || !isValidReference(reference)) {
          // Try to get reference from URL hash
          const hashParams = new URLSearchParams(window.location.hash.substring(1));
          const hashReference = hashParams.get('reference') ||
            hashParams.get('ref') ||
            hashParams.get('externalref') ||
            hashParams.get('external_ref');

          if (hashReference && isValidReference(hashReference)) {
            const newSearchParams = new URLSearchParams(searchParams);
            newSearchParams.set('reference', hashReference);
            window.history.replaceState({}, '', `${window.location.pathname}?${newSearchParams.toString()}`);
            verifyPayment();
            return;
          }

          setStatus('failed');
          setMessage('No payment reference found. Please contact support.');
          setTimeout(() => navigate('/dashboard'), 3000);
          return;
        }

        // Get current user
        const { data: { user: authUser } } = await supabase.auth.getUser();
        if (!authUser) {
          setStatus('failed');
          setMessage('Please log in to verify your payment.');
          setTimeout(() => navigate('/auth'), 3000);
          return;
        }

        // Get JWT token for API authentication
        const { data: { session } } = await supabase.auth.getSession();
        const authToken = session?.access_token ? `Bearer ${session.access_token}` : '';

        // Verify payment based on method
        if (paymentMethod === 'korapay') {
          const verifyResponse = await fetch('/api/payments/korapay/verify', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'Authorization': authToken
            },
            body: JSON.stringify({ reference })
          });

          if (!verifyResponse.ok) {
            const errorData = await verifyResponse.json().catch(() => ({ error: 'Verification failed' }));
            throw new Error(errorData.error || 'Payment verification failed');
          }

          const verifyData = await verifyResponse.json();
          if (!verifyData.success) {
            throw new Error(verifyData.error || 'Payment verification failed');
          }

          // Find transaction by reference
          const { data: transactions, error: txError } = await supabase
            .from('transactions')
            .select('id, user_id, type, amount, status, deposit_method, korapay_reference, created_at')
            .eq('korapay_reference', reference)
            .eq('user_id', authUser.id)
            .order('created_at', { ascending: false })
            .limit(1);

          if (txError || !transactions || transactions.length === 0) {
            throw new Error('Transaction not found');
          }

          const transaction = transactions[0];
          const paymentStatus = verifyData.status || verifyData.data?.status;
          const isSuccessful = paymentStatus === 'success' || paymentStatus === 'successful' || paymentStatus === 'completed';

          if ((isSuccessful || transaction.status === 'approved') && transaction.status !== 'rejected') {
            console.log('Payment successful (or already approved), updating UI...');
            // Refresh user data
            if (onUpdateUser) {
              const { data: updatedProfile } = await supabase
                .from('profiles')
                .select('id, balance')
                .eq('id', authUser.id)
                .single();
              if (updatedProfile) onUpdateUser(updatedProfile);
            }

            setStatus('success');
            setMessage(`Payment successful! ₵${parseFloat(transaction.amount).toFixed(2)} has been added to your account.`);
            toast.success(`Payment successful! ₵${parseFloat(transaction.amount).toFixed(2)} added to your balance.`);
            
            // Track Meta Pixel Purchase event
            trackMetaEvent('Purchase', {
              value: parseFloat(transaction.amount),
              currency: 'GHS',
              content_name: `Wallet Deposit (${paymentMethod})`
            });

            setTimeout(() => navigate('/dashboard'), 3000);
          } else if (paymentStatus === 'failed' || paymentStatus === 'cancelled' || transaction.status === 'rejected') {
            // Mark as rejected via server-side API (no direct client write to transactions)
            if (transaction.status !== 'rejected') {
              await fetch('/api/reject-transaction', {
                method: 'POST',
                headers: {
                  'Content-Type': 'application/json',
                  'Authorization': authToken
                },
                body: JSON.stringify({
                  transaction_id: transaction.id,
                  payment_method: 'korapay'
                })
              });
            }

            setStatus('failed');
            setMessage('Payment failed or was cancelled.');
            toast.error('Payment failed or was cancelled.');
            setTimeout(() => navigate('/dashboard'), 3000);
          } else {
            // Add retry logic for Korapay
            retryCountRef.current += 1;
            if (retryCountRef.current >= MAX_RETRIES) {
              setStatus('failed');
              setMessage('Verification timeout. If you have been debited, please contact support with your reference.');
              toast.error('Verification timeout.');
              setTimeout(() => navigate('/dashboard'), 5000);
              return;
            }
            setStatus('verifying');
            setMessage(`Processing... (${retryCountRef.current}/${MAX_RETRIES})`);
            setTimeout(() => verifyPayment(), 5000);
          }
        } else if (paymentMethod === 'moolre_web' || paymentMethod === 'moolre') {
          const verifyResponse = await fetch('/api/moolre-verify', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'Authorization': authToken
            },
            body: JSON.stringify({ reference })
          });

          if (!verifyResponse.ok) {
            const errorData = await verifyResponse.json().catch(() => ({ error: 'Verification failed' }));
            throw new Error(errorData.error || 'Payment verification failed');
          }

          const verifyData = await verifyResponse.json();
          if (!verifyData.success) {
            throw new Error(verifyData.error || 'Payment verification failed');
          }

          // Extract transaction ID from reference if moolre_web
          let transactionId = null;
          if (paymentMethod === 'moolre_web' && reference.startsWith('MOOLRE_WEB_')) {
            const uuidPattern = /([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/i;
            const match = reference.match(uuidPattern);
            if (match) transactionId = match[1];
          }

          let transaction = null;
          if (transactionId) {
            const { data } = await supabase
              .from('transactions')
              .select('id, amount, status')
              .eq('id', transactionId)
              .eq('user_id', authUser.id)
              .single();
            transaction = data;
          }

          if (!transaction && reference) {
            const { data } = await supabase
              .from('transactions')
              .select('id, amount, status')
              .eq('moolre_reference', reference)
              .eq('user_id', authUser.id)
              .order('created_at', { ascending: false })
              .limit(1);
            if (data && data.length > 0) transaction = data[0];
          }

          if (!transaction) throw new Error('Transaction not found');

          const isSuccessful = verifyData.status === 'success' || verifyData.txstatus === 1;

          if ((isSuccessful || transaction.status === 'approved') && transaction.status !== 'rejected') {
            if (onUpdateUser) {
              const { data: updatedProfile } = await supabase
                .from('profiles')
                .select('id, balance')
                .eq('id', authUser.id)
                .single();
              if (updatedProfile) onUpdateUser(updatedProfile);
            }
            setStatus('success');
            setMessage(`Payment successful! ₵${parseFloat(transaction.amount).toFixed(2)} added.`);
            toast.success(`Payment successful!`);
            
            // Track Meta Pixel Purchase event
            trackMetaEvent('Purchase', {
              value: parseFloat(transaction.amount),
              currency: 'GHS',
              content_name: `Wallet Deposit (${paymentMethod})`
            });

            setTimeout(() => navigate('/dashboard'), 3000);
          } else if (verifyData.status === 'failed' || verifyData.txstatus === 2 || transaction.status === 'rejected') {
            // Mark as rejected via server-side API (no direct client write to transactions)
            if (transaction.status !== 'rejected') {
              await fetch('/api/reject-transaction', {
                method: 'POST',
                headers: {
                  'Content-Type': 'application/json',
                  'Authorization': authToken
                },
                body: JSON.stringify({
                  transaction_id: transaction.id,
                  payment_method: paymentMethod
                })
              });
            }
            setStatus('failed');
            setMessage('Payment failed.');
            setTimeout(() => navigate('/dashboard'), 3000);
          } else {
            retryCountRef.current += 1;
            if (retryCountRef.current >= MAX_RETRIES) {
              setStatus('failed');
              setMessage('Verification timeout. If you have been debited, please contact support with your reference.');
              toast.error('Verification timeout.');
              setTimeout(() => navigate('/dashboard'), 5000);
              return;
            }
            setStatus('verifying');
            setMessage(`Processing... (${retryCountRef.current}/${MAX_RETRIES})`);
            setTimeout(() => verifyPayment(), 5000);
          }
        } else if (paymentMethod === 'expresspay') {
          const verifyResponse = await fetch('/api/expresspay-verify', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'Authorization': authToken
            },
            body: JSON.stringify({
              token: tokenParam || (reference && reference.includes('.') ? reference : null),
              order_id: orderIdParam || (reference && reference.startsWith('EXP_') ? reference : null)
            })
          });

          const verifyData = await verifyResponse.json();

          // If the server returns 409 (concurrency lock in progress) or status is 'pending', wait and retry
          if (verifyResponse.status === 409 || verifyData?.status === 'pending') {
            retryCountRef.current += 1;
            if (retryCountRef.current >= MAX_RETRIES) {
              setStatus('success');
              setMessage('Your payment is being confirmed. Your balance will update automatically.');
              setTimeout(() => navigate('/dashboard'), 4000);
              return;
            }
            setStatus('verifying');
            setMessage(`Verifying payment... (${retryCountRef.current}/${MAX_RETRIES})`);
            setTimeout(() => verifyPayment(), 2500);
            return;
          }

          if (!verifyResponse.ok) {
            throw new Error(verifyData.error || 'expressPay verification failed');
          }

          if (verifyData.status === 'approved' || verifyData.success) {
            if (onUpdateUser) {
              const { data: updatedProfile } = await supabase
                .from('profiles')
                .select('id, balance')
                .eq('id', authUser.id)
                .single();
              if (updatedProfile) onUpdateUser(updatedProfile);
            }

            setStatus('success');
            const amt = parseFloat(verifyData.amount || 0).toFixed(2);
            setMessage(`Payment successful! ₵${amt} has been added to your account.`);
            toast.success(`Payment successful! ₵${amt} added to your balance.`);

            trackMetaEvent('Purchase', {
              value: parseFloat(verifyData.amount || 0),
              currency: 'GHS',
              content_name: 'Wallet Deposit (expressPay)'
            });

            setTimeout(() => navigate('/dashboard'), 3000);
          } else {
            setStatus('failed');
            setMessage(verifyData.message || 'Payment not approved or was declined.');
            toast.error(verifyData.message || 'Payment failed.');
            setTimeout(() => navigate('/dashboard'), 3500);
          }
        } else if (paymentMethod === 'bachs') {
          const verifyResponse = await fetch('/api/bachs-verify', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'Authorization': authToken
            },
            body: JSON.stringify({
              checkout_id: getParam('session_id') || getParam('checkout_id') || (reference && reference.startsWith('chk_') ? reference : null),
              reference: (reference && reference.startsWith('BACHS_')) ? reference : null,
              transaction_id: getParam('tx_id') || null
            })
          });

          const verifyData = await verifyResponse.json();

          if (verifyResponse.status === 409 || verifyData?.status === 'pending') {
            retryCountRef.current += 1;
            if (retryCountRef.current >= MAX_RETRIES) {
              setStatus('success');
              setMessage('Your payment is being confirmed. Your balance will update automatically.');
              setTimeout(() => navigate('/dashboard'), 4000);
              return;
            }
            setStatus('verifying');
            setMessage(`Verifying payment with Bachs... (${retryCountRef.current}/${MAX_RETRIES})`);
            setTimeout(() => verifyPayment(), 2500);
            return;
          }

          if (!verifyResponse.ok) {
            throw new Error(verifyData.error || 'Bachs payment verification failed');
          }

          if (verifyData.status === 'approved' || verifyData.success) {
            if (onUpdateUser) {
              const { data: updatedProfile } = await supabase
                .from('profiles')
                .select('id, balance')
                .eq('id', authUser.id)
                .single();
              if (updatedProfile) onUpdateUser(updatedProfile);
            }

            setStatus('success');
            const amt = parseFloat(verifyData.amount || 0).toFixed(2);
            setMessage(`Payment successful! ₵${amt} has been added to your account.`);
            toast.success(`Payment successful! ₵${amt} added to your balance.`);

            trackMetaEvent('Purchase', {
              value: parseFloat(verifyData.amount || 0),
              currency: 'GHS',
              content_name: 'Wallet Deposit (Bachs)'
            });

            setTimeout(() => navigate('/dashboard'), 3000);
          } else {
            setStatus('failed');
            setMessage(verifyData.message || 'Payment was not approved or cancelled.');
            toast.error(verifyData.message || 'Payment failed.');
            setTimeout(() => navigate('/dashboard'), 3500);
          }
        } else {
          setStatus('failed');
          setMessage('Unknown payment method.');
          setTimeout(() => navigate('/dashboard'), 3000);
        }
      } catch (error) {
        console.error('Verification error:', error);
        setStatus('failed');
        setMessage(formatUserErrorMessage(error, 'Payment verification could not be completed. Please check your dashboard or contact support.'));
        setTimeout(() => navigate('/dashboard'), 5000);
      }
    };

    verifyPayment();
  }, [searchParams, navigate, onUpdateUser]);

  return (
    <div className="min-h-screen bg-gradient-to-br from-indigo-50 via-white to-purple-50 flex items-center justify-center p-4">
      <div className="glass p-8 sm:p-12 rounded-3xl max-w-md w-full text-center animate-slideUp">
        {status === 'verifying' && (
          <>
            <Loader2 className="w-16 h-16 text-indigo-600 animate-spin mx-auto mb-4" />
            <h2 className="text-2xl font-bold text-gray-900 mb-2">Verifying Payment</h2>
            <p className="text-gray-600">{message}</p>
          </>
        )}

        {status === 'success' && (
          <>
            <CheckCircle className="w-16 h-16 text-green-600 mx-auto mb-4" />
            <h2 className="text-2xl font-bold text-gray-900 mb-2">Payment Successful!</h2>
            <p className="text-gray-600 mb-4">{message}</p>
            <p className="text-sm text-gray-500">Redirecting...</p>
          </>
        )}

        {status === 'failed' && (
          <>
            <XCircle className="w-16 h-16 text-red-600 mx-auto mb-4" />
            <h2 className="text-2xl font-bold text-gray-900 mb-2">Payment Failed</h2>
            <p className="text-gray-600 mb-4">{message}</p>
            <p className="text-sm text-gray-500">Redirecting...</p>
          </>
        )}
      </div>
    </div>
  );
};

export default PaymentCallback;
