import React, { useMemo, useCallback, useState, useEffect } from 'react';
import { usePaymentMethods, DEFAULT_PAYMENT_ORDER } from '@/hooks/usePaymentMethods';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from '@/components/ui/accordion';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { toast } from 'sonner';

const QUICK_DEPOSIT_AMOUNTS = [15, 25, 50, 100];

const DashboardDeposit = React.memo(({
  depositMethod,
  setDepositMethod,
  depositAmount,
  setDepositAmount,
  paymentMethodSettings,
  paymentMethodsOrder,
  manualDepositForm,
  setManualDepositForm,
  uploadingProof,
  handleDeposit,
  handleManualDeposit,
  handleHubtelDeposit,
  handleKorapayDeposit,
  handleMoolreDeposit,
  handleMoolreWebDeposit,
  handleExpressPayDeposit,
  handleBachsDeposit,
  moolrePhoneNumber,
  setMoolrePhoneNumber,
  moolreChannel,
  setMoolreChannel,
  moolreOtpCode,
  setMoolreOtpCode,
  moolreRequiresOtp,
  moolreOtpVerifying = false,
  moolreOtpVerified = false,
  moolreOtpError = null,
  moolrePaymentStatus = null, // 'waiting' | 'success' | 'failed' | null
  loading,
  isPollingDeposit = false,
  pendingTransaction = null,
  manualDepositDetails = {
    phone_number: '',
    account_name: '',
    instructions: ''
  }
}) => {
  const { whatsappNumber, paymentMethodsOrder: hookOrder } = usePaymentMethods();
  const displayWhatsappNumber = whatsappNumber;
  const whatsappLink = `https://wa.me/233${displayWhatsappNumber.startsWith('0') ? displayWhatsappNumber.substring(1) : displayWhatsappNumber}`;

  const activeOrder = paymentMethodsOrder || hookOrder || DEFAULT_PAYMENT_ORDER;

  const enabledMethods = useMemo(() => {
    const isEnabled = (method) => {
      switch (method) {
        case 'bachs': return !!paymentMethodSettings.bachs_enabled;
        case 'expresspay': return !!paymentMethodSettings.expresspay_enabled;
        case 'moolre_web': return !!paymentMethodSettings.moolre_web_enabled;
        case 'paystack': return !!paymentMethodSettings.paystack_enabled;
        case 'manual': return !!paymentMethodSettings.manual_enabled;
        case 'hubtel': return !!paymentMethodSettings.hubtel_enabled;
        case 'korapay': return !!paymentMethodSettings.korapay_enabled || !!paymentMethodSettings.korapay_ghs_enabled || !!paymentMethodSettings.korapay_ngn_enabled;
        case 'korapay_ghs': return paymentMethodSettings.korapay_ghs_enabled !== undefined ? !!paymentMethodSettings.korapay_ghs_enabled : !!paymentMethodSettings.korapay_enabled;
        case 'korapay_ngn': return paymentMethodSettings.korapay_ngn_enabled !== undefined ? !!paymentMethodSettings.korapay_ngn_enabled : !!paymentMethodSettings.korapay_enabled;
        case 'moolre': return !!paymentMethodSettings.moolre_enabled;
        default: return false;
      }
    };
    return (activeOrder || []).filter(isEnabled);
  }, [paymentMethodSettings, activeOrder]);

  const handleFileChange = useCallback((e) => {
    const file = e.target.files?.[0];
    if (file) {
      if (file.size > 5 * 1024 * 1024) {
        toast.error('File size must be less than 5MB');
        return;
      }
      if (!file.type.startsWith('image/')) {
        toast.error('Please upload an image file');
        return;
      }
      setManualDepositForm(prev => ({ ...prev, payment_proof_file: file }));
    }
  }, [setManualDepositForm]);

  const allMethodsDisabled = useMemo(() =>
    !paymentMethodSettings.expresspay_enabled &&
    !paymentMethodSettings.paystack_enabled &&
    !paymentMethodSettings.manual_enabled &&
    !paymentMethodSettings.hubtel_enabled &&
    !paymentMethodSettings.korapay_enabled &&
    !paymentMethodSettings.korapay_ghs_enabled &&
    !paymentMethodSettings.korapay_ngn_enabled &&
    !paymentMethodSettings.moolre_enabled &&
    !paymentMethodSettings.moolre_web_enabled,
    [paymentMethodSettings]
  );

  const parsedAmount = parseFloat(depositAmount);
  const isValidAmount = !isNaN(parsedAmount) && parsedAmount > 0;

  const renderChargedNotice = (currencySymbol = 'GH₵') => {
    if (!isValidAmount) return null;
    const totalCharged = (parsedAmount + 0.50).toFixed(2);
    return (
      <div className="mt-2 p-3 bg-indigo-50 border border-indigo-200 rounded-lg">
        <div className="flex items-center justify-between">
          <span className="text-xs sm:text-sm font-medium text-indigo-900">You will be charged:</span>
          <span className="text-sm sm:text-base font-bold text-indigo-700 whitespace-nowrap">
            {currencySymbol}{totalCharged}
          </span>
        </div>
      </div>
    );
  };

  const renderQuickAmounts = (currency = '₵') => (
    <div className="flex items-center gap-2 mt-2.5 flex-wrap">
      {QUICK_DEPOSIT_AMOUNTS.map((amt) => {
        const isSelected = String(depositAmount) === String(amt);
        return (
          <button
            key={amt}
            type="button"
            onClick={() => setDepositAmount(String(amt))}
            className={`flex-1 min-w-[70px] py-1.5 px-3 text-xs sm:text-sm font-medium rounded-lg border transition-all duration-150 text-center whitespace-nowrap ${
              isSelected
                ? 'bg-indigo-600 text-white border-indigo-600 shadow-sm font-semibold'
                : 'bg-white hover:bg-gray-50 text-gray-700 border-gray-300 hover:border-gray-400'
            }`}
          >
            {currency}{amt}
          </button>
        );
      })}
    </div>
  );

  // Countdown timer for payment confirmation (60 seconds)
  const [countdown, setCountdown] = useState(60);

  // Live FX rate state for Korapay Nigeria
  const [fxRate, setFxRate] = useState(115.0);
  const [fxLoading, setFxLoading] = useState(false);

  useEffect(() => {
    let isMounted = true;
    const fetchRate = async () => {
      try {
        setFxLoading(true);
        const res = await fetch('/api/fx-rate');
        if (res.ok) {
          const json = await res.json();
          if (json.success && json.data?.rateWithBuffer && isMounted) {
            setFxRate(json.data.rateWithBuffer);
          }
        }
      } catch (err) {
        console.warn('Failed to fetch live FX rate:', err);
      } finally {
        if (isMounted) setFxLoading(false);
      }
    };
    fetchRate();
    return () => { isMounted = false; };
  }, []);

  // Reset and start countdown when polling starts
  useEffect(() => {
    if (isPollingDeposit && pendingTransaction) {
      setCountdown(60); // Reset to 60 seconds

      // Countdown interval
      const countdownInterval = setInterval(() => {
        setCountdown((prev) => {
          if (prev <= 1) {
            clearInterval(countdownInterval);
            return 0;
          }
          return prev - 1;
        });
      }, 1000);

      return () => clearInterval(countdownInterval);
    } else {
      // Reset countdown when polling stops
      setCountdown(60);
    }
  }, [isPollingDeposit, pendingTransaction]);

  // Helper function to highlight specific words in text
  const highlightWords = useCallback((text, phoneNumber, accountName) => {
    // Keywords to highlight
    const keywords = ['PAYMENT', 'USERNAME', 'SCREENSHOT'];

    // Create a regex pattern that matches keywords, phone number, or account name
    const pattern = new RegExp(
      `(${keywords.join('|')}|${phoneNumber.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}|${accountName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')})`,
      'gi'
    );

    // Split text by the pattern, keeping the matches
    const parts = text.split(pattern);

    return parts.map((part, index) => {
      const upperPart = part.toUpperCase();

      // Check if it's a keyword
      if (keywords.some(keyword => upperPart === keyword)) {
        return (
          <span key={index} className="text-blue-600 font-semibold">
            {part}
          </span>
        );
      }

      // Check if it's the phone number
      if (part === phoneNumber) {
        return (
          <span key={index} className="text-blue-600 font-semibold">
            {part}
          </span>
        );
      }

      // Check if it's the account name
      if (part === accountName) {
        return (
          <span key={index} className="font-semibold">
            {part}
          </span>
        );
      }

      // Regular text
      return <span key={index}>{part}</span>;
    });
  }, []);

  const getMethodTabClass = useCallback((method) => {
    const isSelected = depositMethod === method;
    return `flex-1 min-w-[75px] py-2 px-1.5 sm:px-3 rounded-md text-xs sm:text-sm font-medium transition-all duration-200 focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:ring-offset-2 text-center leading-tight flex items-center justify-center flex-wrap gap-x-1 ${
      isSelected
        ? 'morfhysm text-gray-900 font-semibold'
        : 'text-gray-500 hover:text-gray-900 hover:bg-white/60'
    }`;
  }, [depositMethod]);

  return (
    <div className="bg-white border-2 border-gray-300 rounded-lg p-6 sm:p-8 shadow-xl">
      <div className="flex items-center justify-between mb-6">
        <h2 className="text-xl sm:text-2xl font-bold text-gray-900">Deposit Here</h2>
      </div>

      {isPollingDeposit && pendingTransaction && (
        <div className="w-full mb-6 rounded-2xl bg-gradient-to-b from-blue-50/90 to-indigo-50/40 border border-blue-200/90 shadow-sm p-4 sm:p-5 overflow-hidden animate-in fade-in duration-300">
          {/* Top Row: Status badge & Remaining countdown */}
          <div className="flex items-center justify-between gap-2 pb-3 border-b border-blue-100">
            <div className="inline-flex items-center gap-2 px-2.5 py-1 rounded-full bg-blue-100/80 text-blue-800 text-xs font-semibold">
              <span className="relative flex h-2 w-2">
                <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-blue-500 opacity-75"></span>
                <span className="relative inline-flex rounded-full h-2 w-2 bg-blue-600"></span>
              </span>
              <span>Waiting for approval</span>
            </div>

            <div className="flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-white border border-blue-200 text-blue-700 font-mono text-xs font-bold shadow-xs">
              <svg className="w-3.5 h-3.5 text-blue-500" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <circle cx="12" cy="12" r="9" strokeWidth="2" stroke="currentColor" strokeDasharray="4 2" />
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M12 7v5l3 2" />
              </svg>
              <span>{countdown}s</span>
            </div>
          </div>

          {/* Middle: Headline and Call-to-action */}
          <div className="pt-3 pb-2">
            <h3 className="text-sm sm:text-base font-bold text-gray-900 leading-snug">
              Authorize payment on your phone
            </h3>
            <p className="text-xs sm:text-sm text-gray-600 mt-1 leading-relaxed">
              A payment authorization prompt has been sent to your mobile money number. Enter your PIN to approve.
            </p>
          </div>

          {/* Bottom: Mobile Money USSD Fallback Accordion */}
          <details className="mt-2 pt-2.5 border-t border-blue-200/70 group">
            <summary className="text-xs font-medium text-blue-700 hover:text-blue-900 cursor-pointer flex items-center justify-between select-none py-1">
              <span className="flex items-center gap-1.5 font-semibold">
                <svg className="w-3.5 h-3.5 text-blue-600 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 16h-1v-4h-1m1-4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
                </svg>
                Didn't get the pop-up prompt?
              </span>
              <span className="text-[10px] text-blue-600 font-bold transition-transform duration-200 group-open:rotate-180">
                ▼
              </span>
            </summary>

            <div className="mt-2.5 p-3 rounded-xl bg-white border border-blue-100 shadow-2xs space-y-2 text-xs">
              <p className="text-gray-600 font-medium">
                For MTN users, approve manually via USSD:
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-1.5 pt-0.5">
                <div className="flex items-center gap-2 p-1.5 rounded-lg bg-gray-50 border border-gray-200">
                  <span className="w-4 h-4 rounded-full bg-blue-600 text-white flex items-center justify-center text-[10px] font-bold shrink-0">1</span>
                  <span className="font-mono font-bold text-gray-900">*170#</span>
                </div>
                <div className="flex items-center gap-2 p-1.5 rounded-lg bg-gray-50 border border-gray-200">
                  <span className="w-4 h-4 rounded-full bg-blue-600 text-white flex items-center justify-center text-[10px] font-bold shrink-0">2</span>
                  <span className="text-gray-800">6 (My Wallet) &rarr; 3 (Approvals)</span>
                </div>
                <div className="flex items-center gap-2 p-1.5 rounded-lg bg-gray-50 border border-gray-200">
                  <span className="w-4 h-4 rounded-full bg-blue-600 text-white flex items-center justify-center text-[10px] font-bold shrink-0">3</span>
                  <span className="text-gray-800">Enter PIN & Confirm</span>
                </div>
              </div>
            </div>
          </details>
        </div>
      )}

      {enabledMethods.length >= 1 && depositMethod !== null && (
        <div className="flex flex-nowrap overflow-x-auto scrollbar-hide gap-1.5 sm:gap-2 mb-6 p-1 bg-gray-100 rounded-lg">
          {enabledMethods.map((method) => {
            if (method === 'bachs') {
              return (
                <button
                  key="bachs"
                  type="button"
                  onClick={() => setDepositMethod('bachs')}
                  className={getMethodTabClass('bachs')}
                  title="Pay with Bachs (MoMo & Card)"
                >
                  <span>Bachs</span>
                  <span>(MoMo/Card)</span>
                </button>
              );
            }
            if (method === 'expresspay') {
              return (
                <button
                  key="expresspay"
                  type="button"
                  onClick={() => setDepositMethod('expresspay')}
                  className={getMethodTabClass('expresspay')}
                >
                  <span>Credit</span>
                  <span>card</span>
                </button>
              );
            }
            if (method === 'moolre_web') {
              return (
                <button
                  key="moolre_web"
                  type="button"
                  onClick={() => setDepositMethod('moolre_web')}
                  className={getMethodTabClass('moolre_web')}
                  title="MoMo (MTN / AirtelTigo / Telecel)"
                >
                  <img
                    src="/icons/momo-banner.png"
                    alt="MoMo"
                    className="h-5 sm:h-6 max-w-full object-contain mix-blend-multiply"
                  />
                </button>
              );
            }
            if (method === 'paystack') {
              return (
                <button
                  key="paystack"
                  type="button"
                  onClick={() => setDepositMethod('paystack')}
                  className={getMethodTabClass('paystack')}
                >
                  <span>Paystack</span>
                </button>
              );
            }
            if (method === 'manual') {
              return (
                <button
                  key="manual"
                  type="button"
                  onClick={() => setDepositMethod('manual')}
                  className={getMethodTabClass('manual')}
                >
                  <span>Nigerian</span>
                  <span>Payment</span>
                </button>
              );
            }
            if (method === 'hubtel') {
              return (
                <button
                  key="hubtel"
                  type="button"
                  onClick={() => setDepositMethod('hubtel')}
                  className={getMethodTabClass('hubtel')}
                >
                  <span>Hubtel</span>
                  <span>/ MoMo</span>
                </button>
              );
            }
            if (method === 'korapay_ghs') {
              return (
                <button
                  key="korapay_ghs"
                  type="button"
                  onClick={() => setDepositMethod('korapay_ghs')}
                  className={getMethodTabClass('korapay_ghs')}
                >
                  <span>Korapay</span>
                  <span>🇬🇭 (Ghana - GHS)</span>
                </button>
              );
            }
            if (method === 'korapay_ngn') {
              return (
                <button
                  key="korapay_ngn"
                  type="button"
                  onClick={() => setDepositMethod('korapay_ngn')}
                  className={getMethodTabClass('korapay_ngn')}
                >
                  <span>Korapay</span>
                  <span>🇳🇬 (Nigeria - NGN)</span>
                </button>
              );
            }
            if (method === 'moolre') {
              return (
                <button
                  key="moolre"
                  type="button"
                  onClick={() => setDepositMethod('moolre')}
                  className={getMethodTabClass('moolre')}
                >
                  <span>Moolre</span>
                </button>
              );
            }
            return null;
          })}
        </div>
      )}

      {allMethodsDisabled ? (
        <div className="p-4 bg-yellow-50 border border-yellow-200 rounded-lg">
          <p className="text-sm text-yellow-800 text-center">
            All payment methods are currently disabled. Please contact support.
          </p>
        </div>
      ) : depositMethod === null ? (
        <div className="p-4 bg-gray-50 border border-gray-200 rounded-lg">
          <p className="text-sm text-gray-600 text-center">Loading payment methods...</p>
        </div>
      ) : depositMethod === 'paystack' && paymentMethodSettings.paystack_enabled ? (
        <form onSubmit={handleDeposit} className="space-y-4">
          <div>
            <Label htmlFor="amount" className="text-sm font-medium text-gray-700 mb-2 block">Amount (GHS)</Label>
            <Input
              id="amount"
              data-testid="deposit-amount-input"
              type="number"
              step="0.01"
              min="1"
              placeholder="type the amount you want to deposit"
              value={depositAmount}
              onChange={(e) => setDepositAmount(e.target.value)}
              className="w-full h-11 rounded-lg border-gray-300 focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500"
            />
            {renderQuickAmounts('₵')}
            {renderChargedNotice('GH₵')}
          </div>
          <Button
            data-testid="deposit-submit-btn"
            type="submit"
            disabled={loading || !depositAmount}
            className="w-full h-11 bg-indigo-600 hover:bg-indigo-700 text-white font-medium rounded-lg transition-colors duration-200 focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:ring-offset-2 disabled:opacity-50 disabled:cursor-not-allowed"
          >
            {loading ? 'Processing...' : 'Pay with Paystack'}
          </Button>
          <p className="text-xs sm:text-sm text-gray-600 text-center">
            Secure payment via Paystack. Funds are added instantly after successful payment.
          </p>
          <div className="mt-4 p-3 bg-blue-50 border border-blue-200 rounded-lg">
            <p className="text-xs sm:text-sm text-blue-800 text-center">
              <span className="font-semibold">Having issues with deposits?</span>
              <br />
              <span className="mt-1 block">Text us on WhatsApp: </span>
              <a
                href={whatsappLink}
                target="_blank"
                rel="noopener noreferrer"
                className="font-semibold text-blue-600 hover:text-blue-800 underline focus:outline-none focus:ring-2 focus:blue-500 rounded"
              >
                {displayWhatsappNumber}
              </a>
            </p>
          </div>
          <div className="mt-6">
            <Accordion type="single" collapsible className="w-full">
              <AccordionItem value="tutorial" className="border border-gray-200 rounded-lg overflow-hidden">
                <AccordionTrigger className="px-4 py-3 hover:no-underline focus:outline-none focus:ring-2 focus:ring-indigo-500 rounded-lg">
                  <span className="text-sm font-semibold text-gray-900">📹 How to Deposit - Video Tutorial</span>
                </AccordionTrigger>
                <AccordionContent className="px-4 pb-4">
                  <div className="rounded-lg overflow-hidden bg-gray-100">
                    <video
                      controls
                      playsInline
                      webkit-playsinline="true"
                      x5-playsinline="true"
                      className="w-full h-auto"
                      preload="none"
                      style={{ maxHeight: '500px' }}
                    >
                      <source
                        src="/howtodeposit.mp4"
                        type="video/mp4"
                      />
                      Your browser does not support the video tag.
                    </video>
                  </div>
                </AccordionContent>
              </AccordionItem>
            </Accordion>
          </div>
        </form>
      ) : depositMethod === 'manual' && paymentMethodSettings.manual_enabled ? (
        <form onSubmit={handleManualDeposit} className="space-y-6">
          <div className="bg-white border border-gray-200 rounded-lg p-6 space-y-4">
            {(() => {
              // Parse instructions - split by \n and format
              const instructionLines = manualDepositDetails.instructions.split('\n').filter(line => line.trim());

              return (
                <ol className="list-decimal list-inside space-y-3 text-gray-900 text-base sm:text-lg">
                  {instructionLines.map((line, index) => {
                    // Replace phone number placeholder if exists (any 10-digit number)
                    let processedLine = line.replace(/\d{10}/g, manualDepositDetails.phone_number);

                    // Replace account name if it matches the old format
                    if (line.includes('MTN') && line.includes('APPIAH')) {
                      processedLine = processedLine.replace(/MTN\s*-\s*APPIAH\s*MANASSEH\s*ATTAH/gi, manualDepositDetails.account_name);
                    } else if (line.trim() === manualDepositDetails.account_name ||
                      (index === 1 && !line.includes('PAYMENT') && !line.includes('USERNAME') && !line.includes('SCREENSHOT') && !line.match(/\d{10}/))) {
                      // If it's the account name line (usually second line without keywords)
                      processedLine = manualDepositDetails.account_name;
                    }

                    // Check if this line is just the account name
                    const isAccountNameLine = processedLine.trim() === manualDepositDetails.account_name;

                    return (
                      <li key={index} className={isAccountNameLine ? 'font-semibold' : ''}>
                        {isAccountNameLine ? (
                          <span className="font-semibold">{processedLine}</span>
                        ) : (
                          highlightWords(processedLine, manualDepositDetails.phone_number, manualDepositDetails.account_name)
                        )}
                      </li>
                    );
                  })}
                </ol>
              );
            })()}
          </div>
          <div>
            <Label htmlFor="payment-proof" className="text-sm font-medium text-gray-700 mb-2 block">
              Payment Proof Screenshot <span className="text-red-500">*</span>
            </Label>
            <Input
              id="payment-proof"
              type="file"
              accept="image/*"
              onChange={handleFileChange}
              className="w-full h-11 rounded-lg border-gray-300 focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500 file:mr-4 file:py-1 file:px-3 file:rounded-md file:border-0 file:text-sm file:font-medium file:bg-indigo-50 file:text-indigo-700 hover:file:bg-indigo-100"
              required
            />
            {manualDepositForm.payment_proof_file && (
              <div className="mt-2 p-2 bg-green-50 border border-green-200 rounded-lg">
                <p className="text-xs text-green-700">
                  ✓ Selected: {manualDepositForm.payment_proof_file.name}
                </p>
              </div>
            )}
            <p className="text-xs text-gray-500 mt-1">Upload a screenshot of your payment confirmation (Max 5MB)</p>
          </div>
          <Button
            type="submit"
            disabled={loading || !manualDepositForm.payment_proof_file || uploadingProof}
            className="w-full h-11 bg-indigo-600 hover:bg-indigo-700 text-white font-medium rounded-lg transition-colors duration-200 focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:ring-offset-2 disabled:opacity-50 disabled:cursor-not-allowed"
          >
            {uploadingProof ? 'Uploading...' : loading ? 'Submitting...' : 'Submit Manual Deposit'}
          </Button>
          <p className="text-xs sm:text-sm text-gray-600 text-center">
            Your deposit will be reviewed and approved within 5 minutes.
          </p>
        </form>
      ) : depositMethod === 'hubtel' && paymentMethodSettings.hubtel_enabled ? (
        <form onSubmit={handleHubtelDeposit} className="space-y-4">
          <div>
            <Label htmlFor="hubtel-amount" className="text-sm font-medium text-gray-700 mb-2 block">Amount (GHS)</Label>
            <Input
              id="hubtel-amount"
              type="number"
              step="0.01"
              min="1"
              placeholder="type the amount you want to deposit"
              value={depositAmount}
              onChange={(e) => setDepositAmount(e.target.value)}
              className="w-full h-11 rounded-lg border-gray-300 focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500"
              required
            />
            {renderQuickAmounts('₵')}
            {renderChargedNotice('GH₵')}
          </div>
          <Button
            type="submit"
            disabled={loading || !depositAmount}
            className="w-full h-11 bg-indigo-600 hover:bg-indigo-700 text-white font-medium rounded-lg transition-colors duration-200 focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:ring-offset-2 disabled:opacity-50 disabled:cursor-not-allowed"
          >
            {loading ? 'Processing...' : 'Pay with Hubtel/MoMo'}
          </Button>
          <p className="text-xs sm:text-sm text-gray-600 text-center">
            Secure payment via Hubtel/MoMo. Funds are added instantly after successful payment.
          </p>
          <div className="mt-4 p-3 bg-blue-50 border border-blue-200 rounded-lg">
            <p className="text-xs sm:text-sm text-blue-800 text-center">
              <span className="font-semibold">Having issues with deposits?</span>
              <br />
              <span className="mt-1 block">Text us on WhatsApp: </span>
              <a
                href={whatsappLink}
                target="_blank"
                rel="noopener noreferrer"
                className="font-semibold text-blue-600 hover:text-blue-800 underline focus:outline-none focus:ring-2 focus:blue-500 rounded"
              >
                {displayWhatsappNumber}
              </a>
            </p>
          </div>
        </form>
      ) : (depositMethod === 'korapay_ghs') ? (
        <form onSubmit={handleKorapayDeposit} className="space-y-4">
          <div>
            <Label htmlFor="korapay-ghs-amount" className="text-sm font-medium text-gray-700 mb-2 block">Amount (GH₵)</Label>
            <Input
              id="korapay-ghs-amount"
              type="number"
              step="0.01"
              min="1"
              placeholder="type the amount you want to deposit"
              value={depositAmount}
              onChange={(e) => setDepositAmount(e.target.value)}
              className="w-full h-11 rounded-lg border-gray-300 focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500"
              required
            />
            {renderQuickAmounts('₵')}
            {renderChargedNotice('GH₵')}
          </div>
          <Button
            type="submit"
            disabled={loading || !depositAmount}
            className="w-full h-11 bg-indigo-600 hover:bg-indigo-700 text-white font-medium rounded-lg transition-colors duration-200 focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:ring-offset-2 disabled:opacity-50 disabled:cursor-not-allowed"
          >
            {loading ? 'Processing...' : 'Pay with Korapay 🇬🇭 (Ghana - GHS)'}
          </Button>
          <p className="text-xs sm:text-sm text-gray-600 text-center">
            Secure payment in GHS via Korapay (Cards & Mobile Money). Funds are credited instantly.
          </p>
          <div className="mt-4 p-3 bg-blue-50 border border-blue-200 rounded-lg">
            <p className="text-xs sm:text-sm text-blue-800 text-center">
              <span className="font-semibold">Having issues with deposits?</span>
              <br />
              <span className="mt-1 block">Text us on WhatsApp: </span>
              <a
                href={whatsappLink}
                target="_blank"
                rel="noopener noreferrer"
                className="font-semibold text-blue-600 hover:text-blue-800 underline focus:outline-none focus:ring-2 focus:blue-500 rounded"
              >
                {displayWhatsappNumber}
              </a>
            </p>
          </div>
        </form>
      ) : (depositMethod === 'korapay_ngn' || depositMethod === 'korapay') ? (
        <form onSubmit={handleKorapayDeposit} className="space-y-4">
          <div>
            <Label htmlFor="korapay-ngn-amount" className="text-sm font-medium text-gray-700 mb-2 block">Amount to deposit into Wallet (GH₵)</Label>
            <Input
              id="korapay-ngn-amount"
              type="number"
              step="0.01"
              min="1"
              placeholder="type the amount you want to deposit"
              value={depositAmount}
              onChange={(e) => setDepositAmount(e.target.value)}
              className="w-full h-11 rounded-lg border-gray-300 focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500"
              required
            />
            {renderQuickAmounts('₵')}

            {isValidAmount && (
              <div className="mt-2 p-3 bg-emerald-50 border border-emerald-200 rounded-lg space-y-1">
                <div className="flex items-center justify-between">
                  <span className="text-xs sm:text-sm font-medium text-emerald-900">Exchange Rate:</span>
                  <span className="text-xs sm:text-sm font-semibold text-emerald-700">
                    1 GH₵ = ₦{fxRate}
                  </span>
                </div>
                <div className="flex items-center justify-between border-t border-emerald-200 pt-1">
                  <span className="text-xs sm:text-sm font-medium text-emerald-900">You will pay in Naira:</span>
                  <span className="text-sm sm:text-base font-bold text-emerald-700">
                    ₦ {Math.round(parsedAmount * fxRate).toLocaleString()}
                  </span>
                </div>
                <div className="flex items-center justify-between text-xs text-emerald-600 pt-0.5">
                  <span>Credited to wallet:</span>
                  <span className="font-semibold whitespace-nowrap">GH₵{parsedAmount.toFixed(2)}</span>
                </div>
              </div>
            )}
          </div>
          <Button
            type="submit"
            disabled={loading || !depositAmount}
            className="w-full h-11 bg-emerald-600 hover:bg-emerald-700 text-white font-medium rounded-lg transition-colors duration-200 focus:outline-none focus:ring-2 focus:ring-emerald-500 focus:ring-offset-2 disabled:opacity-50 disabled:cursor-not-allowed"
          >
            {loading ? 'Processing...' : `Pay with Korapay 🇳🇬 (${isValidAmount ? '₦' + Math.round(parsedAmount * fxRate).toLocaleString() : 'Nigeria - NGN'})`}
          </Button>
          <p className="text-xs sm:text-sm text-gray-600 text-center">
            Pay with Nigerian Bank Transfer, USSD, or Card. Converted at real-time rate and credited to your GH₵ wallet.
          </p>
          <div className="mt-4 p-3 bg-blue-50 border border-blue-200 rounded-lg">
            <p className="text-xs sm:text-sm text-blue-800 text-center">
              <span className="font-semibold">Having issues with deposits?</span>
              <br />
              <span className="mt-1 block">Text us on WhatsApp: </span>
              <a
                href={whatsappLink}
                target="_blank"
                rel="noopener noreferrer"
                className="font-semibold text-blue-600 hover:text-blue-800 underline focus:outline-none focus:ring-2 focus:blue-500 rounded"
              >
                {displayWhatsappNumber}
              </a>
            </p>
          </div>
        </form>
      ) : depositMethod === 'moolre' && paymentMethodSettings.moolre_enabled ? (
        <form onSubmit={handleMoolreDeposit} className="space-y-4">
          {/* Circle Loader for Payment Approval Status */}
          {moolrePaymentStatus && pendingTransaction?.deposit_method === 'moolre' ? (
            <div className="flex flex-col items-center justify-center py-12 px-4">
              {moolrePaymentStatus === 'waiting' && (
                <div className="text-center">
                  <div className="relative w-32 h-32 mx-auto mb-6">
                    <div className="absolute inset-0 border-4 border-blue-200 rounded-full"></div>
                    <div className="absolute inset-0 border-4 border-blue-600 border-t-transparent rounded-full animate-spin"></div>
                  </div>
                  <h3 className="text-xl font-semibold text-gray-900 mb-2">Complete on your phone</h3>
                  <p className="text-sm text-gray-600 max-w-md">
                    A payment prompt has been sent to your phone. Please approve the payment on your device.
                  </p>
                </div>
              )}

              {moolrePaymentStatus === 'success' && (
                <div className="text-center">
                  <div className="relative w-32 h-32 mx-auto mb-6">
                    <div className="absolute inset-0 bg-green-100 rounded-full flex items-center justify-center">
                      <svg className="w-16 h-16 text-green-600" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={3} d="M5 13l4 4L19 7" />
                      </svg>
                    </div>
                  </div>
                  <h3 className="text-xl font-semibold text-gray-900 mb-2">Payment Successful!</h3>
                  <p className="text-sm text-gray-600 max-w-md">
                    Your payment has been approved and your balance has been updated.
                  </p>
                </div>
              )}

              {moolrePaymentStatus === 'failed' && (
                <div className="text-center">
                  <div className="relative w-32 h-32 mx-auto mb-6">
                    <div className="absolute inset-0 bg-red-100 rounded-full flex items-center justify-center">
                      <svg className="w-16 h-16 text-red-600" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={3} d="M6 18L18 6M6 6l12 12" />
                      </svg>
                    </div>
                  </div>
                  <h3 className="text-xl font-semibold text-gray-900 mb-2">Payment Failed</h3>
                  <p className="text-sm text-gray-600 max-w-md mb-4">
                    The payment was not approved. Please try again.
                  </p>
                  <Button
                    type="button"
                    onClick={() => {
                      // Reset form to allow retry
                      window.location.reload();
                    }}
                    className="bg-indigo-600 hover:bg-indigo-700 text-white font-medium rounded-lg px-6 py-2"
                  >
                    Try Again
                  </Button>
                </div>
              )}
            </div>
          ) : moolreRequiresOtp ? (
            <>
              <div className="p-4 bg-blue-50 border border-blue-200 rounded-lg">
                <p className="text-sm text-blue-800 font-medium mb-2">
                  OTP Verification Required
                </p>
                <p className="text-xs text-blue-700">
                  An OTP code has been sent to your phone. Please enter it below to continue with the payment.
                </p>
              </div>

              {/* OTP Verification Status Indicators */}
              {moolreOtpVerifying && !moolreOtpVerified && (
                <div className="p-4 bg-yellow-50 border border-yellow-200 rounded-lg animate-pulse">
                  <div className="flex items-center gap-3">
                    <div className="flex-shrink-0">
                      <div className="w-5 h-5 border-2 border-yellow-600 border-t-transparent rounded-full animate-spin"></div>
                    </div>
                    <div className="flex-1">
                      <p className="text-sm text-yellow-800 font-medium">
                        Verifying OTP...
                      </p>
                      <p className="text-xs text-yellow-700 mt-1">
                        Please wait while we verify your OTP code.
                      </p>
                    </div>
                  </div>
                </div>
              )}

              {moolreOtpVerified && (
                <div className="p-4 bg-green-50 border border-green-200 rounded-lg">
                  <div className="flex items-center gap-3">
                    <div className="flex-shrink-0">
                      <svg className="w-5 h-5 text-green-600" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 13l4 4L19 7" />
                      </svg>
                    </div>
                    <div className="flex-1">
                      <p className="text-sm text-green-800 font-medium">
                        OTP Verified Successfully!
                      </p>
                      <p className="text-xs text-green-700 mt-1">
                        Initiating payment request...
                      </p>
                    </div>
                  </div>
                </div>
              )}

              {moolreOtpError && (
                <div className="p-4 bg-red-50 border border-red-200 rounded-lg">
                  <div className="flex items-center gap-3">
                    <div className="flex-shrink-0">
                      <svg className="w-5 h-5 text-red-600" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                      </svg>
                    </div>
                    <div className="flex-1">
                      <p className="text-sm text-red-800 font-medium">
                        Verification Failed
                      </p>
                      <p className="text-xs text-red-700 mt-1">
                        {moolreOtpError}
                      </p>
                    </div>
                  </div>
                </div>
              )}

              <div>
                <Label htmlFor="moolre-otp" className="text-sm font-medium text-gray-700 mb-2 block">
                  OTP Code <span className="text-red-500">*</span>
                </Label>
                <Input
                  id="moolre-otp"
                  type="text"
                  placeholder="Enter 6-digit OTP"
                  value={moolreOtpCode}
                  onChange={(e) => setMoolreOtpCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                  className={`w-full h-11 rounded-lg border-gray-300 focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500 text-center text-lg tracking-widest ${moolreOtpError ? 'border-red-300 focus:border-red-500 focus:ring-red-500' : ''
                    }`}
                  maxLength={6}
                  required
                  autoFocus
                  disabled={moolreOtpVerifying}
                />
                <p className="text-xs text-gray-500 mt-1">Enter the 6-digit code sent to your phone</p>
              </div>
              <Button
                type="submit"
                disabled={loading || moolreOtpVerifying || !moolreOtpCode || moolreOtpCode.length !== 6}
                className="w-full h-11 bg-indigo-600 hover:bg-indigo-700 text-white font-medium rounded-lg transition-colors duration-200 focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:ring-offset-2 disabled:opacity-50 disabled:cursor-not-allowed"
              >
                {moolreOtpVerifying ? (
                  <span className="flex items-center justify-center gap-2">
                    <div className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin"></div>
                    {moolreOtpVerified ? 'Initiating Payment...' : 'Verifying OTP...'}
                  </span>
                ) : (
                  'Verify OTP & Continue Payment'
                )}
              </Button>
            </>
          ) : (
            <>
              <div>
                <Label htmlFor="moolre-amount" className="text-sm font-medium text-gray-700 mb-2 block">Amount (GHS)</Label>
                <Input
                  id="moolre-amount"
                  type="number"
                  step="0.01"
                  min="1"
                  placeholder="type the amount you want to deposit"
                  value={depositAmount}
                  onChange={(e) => setDepositAmount(e.target.value)}
                  className="w-full h-11 rounded-lg border-gray-300 focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500"
                  required
                />
                {renderQuickAmounts('₵')}
                {renderChargedNotice('GH₵')}
              </div>
              <div>
                <Label htmlFor="moolre-phone" className="text-sm font-medium text-gray-700 mb-2 block">
                  Mobile Money Number <span className="text-red-500">*</span>
                </Label>
                <Input
                  id="moolre-phone"
                  type="tel"
                  placeholder="enter your momo number"
                  value={moolrePhoneNumber}
                  onChange={(e) => setMoolrePhoneNumber(e.target.value)}
                  className="w-full h-11 rounded-lg border-gray-300 focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500"
                  required
                />
                <p className="text-xs text-gray-500 mt-1">Enter your Mobile Money number</p>
              </div>
              <div>
                <Label htmlFor="moolre-channel" className="text-sm font-medium text-gray-700 mb-2 block">
                  Network <span className="text-red-500">*</span>
                </Label>
                <Select value={moolreChannel} onValueChange={setMoolreChannel}>
                  <SelectTrigger id="moolre-channel" className="w-full h-11">
                    <SelectValue placeholder="Select network" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="13">MTN</SelectItem>
                    <SelectItem value="14">Vodafone</SelectItem>
                    <SelectItem value="15">AirtelTigo</SelectItem>
                  </SelectContent>
                </Select>
                <p className="text-xs text-gray-500 mt-1">Select your Mobile Money network</p>
              </div>
              <Button
                type="submit"
                disabled={loading || !depositAmount || !moolrePhoneNumber || !moolreChannel}
                className="w-full h-11 bg-indigo-600 hover:bg-indigo-700 text-white font-medium rounded-lg transition-colors duration-200 focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:ring-offset-2 disabled:opacity-50 disabled:cursor-not-allowed"
              >
                {loading ? 'Processing...' : 'Pay with Moolre'}
              </Button>
            </>
          )}
          <p className="text-xs sm:text-sm text-gray-600 text-center">
            Secure payment via Moolre Mobile Money. A payment prompt will be sent to your phone. Please approve the payment on your device.
          </p>
          <div className="mt-4 p-3 bg-blue-50 border border-blue-200 rounded-lg">
            <p className="text-xs sm:text-sm text-blue-800 text-center">
              <span className="font-semibold">Having issues with deposits?</span>
              <br />
              <span className="mt-1 block">Text us on WhatsApp: </span>
              <a
                href={whatsappLink}
                target="_blank"
                rel="noopener noreferrer"
                className="font-semibold text-blue-600 hover:text-blue-800 underline focus:outline-none focus:ring-2 focus:blue-500 rounded"
              >
                {displayWhatsappNumber}
              </a>
            </p>
          </div>
          <div className="mt-6">
            <Accordion type="single" collapsible className="w-full">
              <AccordionItem value="tutorial" className="border border-gray-200 rounded-lg overflow-hidden">
                <AccordionTrigger className="px-4 py-3 hover:no-underline focus:outline-none focus:ring-2 focus:ring-indigo-500 rounded-lg">
                  <span className="text-sm font-semibold text-gray-900">📹 How to Deposit - Video Tutorial</span>
                </AccordionTrigger>
                <AccordionContent className="px-4 pb-4">
                  <div className="rounded-lg overflow-hidden bg-gray-100">
                    <video
                      controls
                      playsInline
                      webkit-playsinline="true"
                      x5-playsinline="true"
                      className="w-full h-auto"
                      preload="none"
                      style={{ maxHeight: '500px' }}
                    >
                      <source
                        src="/howtodeposit.mp4"
                        type="video/mp4"
                      />
                      Your browser does not support the video tag.
                    </video>
                  </div>
                </AccordionContent>
              </AccordionItem>
            </Accordion>
          </div>
        </form>
      ) : depositMethod === 'moolre_web' && paymentMethodSettings.moolre_web_enabled ? (
        <form onSubmit={handleMoolreWebDeposit} className="space-y-4">
          <div>
            <Label htmlFor="moolre-web-amount" className="text-sm font-medium text-gray-700 mb-2 block">Amount (GHS)</Label>
            <Input
              id="moolre-web-amount"
              type="number"
              step="0.01"
              min="1"
              placeholder="type the amount you want to deposit"
              value={depositAmount}
              onChange={(e) => setDepositAmount(e.target.value)}
              className="w-full h-11 rounded-lg border-gray-300 focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500"
              required
            />
            {renderQuickAmounts('₵')}
            {renderChargedNotice('GH₵')}
          </div>
          <Button
            type="submit"
            disabled={loading || !depositAmount}
            className="w-full h-11 bg-indigo-600 hover:bg-indigo-700 text-white font-medium rounded-lg transition-colors duration-200 focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:ring-offset-2 disabled:opacity-50 disabled:cursor-not-allowed"
          >
            {loading ? 'Processing...' : 'Pay with MoMo'}
          </Button>
          <p className="text-xs sm:text-sm text-gray-600 text-center">
            Secure payment via MoMo. You will be redirected to complete your payment.
          </p>
          <div className="mt-4 p-3 bg-blue-50 border border-blue-200 rounded-lg">
            <p className="text-xs sm:text-sm text-blue-800 text-center">
              <span className="font-semibold">Having issues with deposits?</span>
              <br />
              <span className="mt-1 block">Text us on WhatsApp: </span>
              <a
                href={whatsappLink}
                target="_blank"
                rel="noopener noreferrer"
                className="font-semibold text-blue-600 hover:text-blue-800 underline focus:outline-none focus:ring-2 focus:blue-500 rounded"
              >
                {displayWhatsappNumber}
              </a>
            </p>
          </div>
          <div className="mt-6">
            <Accordion type="single" collapsible className="w-full">
              <AccordionItem value="tutorial" className="border border-gray-200 rounded-lg overflow-hidden">
                <AccordionTrigger className="px-4 py-3 hover:no-underline focus:outline-none focus:ring-2 focus:ring-indigo-500 rounded-lg">
                  <span className="text-sm font-semibold text-gray-900">📹 How to Deposit - Video Tutorial</span>
                </AccordionTrigger>
                <AccordionContent className="px-4 pb-4">
                  <div className="rounded-lg overflow-hidden bg-gray-100">
                    <video
                      controls
                      playsInline
                      webkit-playsinline="true"
                      x5-playsinline="true"
                      className="w-full h-auto"
                      preload="none"
                      style={{ maxHeight: '500px' }}
                    >
                      <source
                        src="/howtodeposit.mp4"
                        type="video/mp4"
                      />
                      Your browser does not support the video tag.
                    </video>
                  </div>
                </AccordionContent>
              </AccordionItem>
            </Accordion>
          </div>
        </form>
      ) : depositMethod === 'bachs' && paymentMethodSettings.bachs_enabled ? (
        <form onSubmit={handleBachsDeposit} className="space-y-4">
          <div>
            <Label htmlFor="bachs-amount" className="text-sm font-medium text-gray-700 mb-2 block">Amount (GHS)</Label>
            <Input
              id="bachs-amount"
              type="number"
              step="0.01"
              min="1"
              placeholder="type the amount you want to deposit"
              value={depositAmount}
              onChange={(e) => setDepositAmount(e.target.value)}
              className="w-full h-11 rounded-lg border-gray-300 focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500"
              required
            />
            {renderQuickAmounts('₵')}
            {renderChargedNotice('GH₵')}
          </div>
          <Button
            type="submit"
            disabled={loading || !depositAmount}
            className="w-full h-11 bg-indigo-600 hover:bg-indigo-700 text-white font-medium rounded-lg transition-colors duration-200 focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:ring-offset-2 disabled:opacity-50 disabled:cursor-not-allowed"
          >
            {loading ? 'Processing...' : 'Pay with Bachs'}
          </Button>
          <div className="flex flex-wrap items-center justify-center gap-1.5 pt-2">
            <span className="text-xs text-gray-500 font-medium mr-1">Supported:</span>
            <span className="text-[11px] bg-yellow-100 text-yellow-800 font-semibold px-2 py-0.5 rounded">MTN MoMo</span>
            <span className="text-[11px] bg-red-100 text-red-800 font-semibold px-2 py-0.5 rounded">Telecel Cash</span>
            <span className="text-[11px] bg-blue-100 text-blue-800 font-semibold px-2 py-0.5 rounded">AT Money</span>
            <span className="text-[11px] bg-purple-100 text-purple-800 font-semibold px-2 py-0.5 rounded">Visa / Mastercard</span>
          </div>
          <p className="text-xs sm:text-sm text-gray-600 text-center">
            Secure hosted checkout by Bachs. You will be redirected to complete your payment securely.
          </p>
          <div className="mt-4 p-3 bg-blue-50 border border-blue-200 rounded-lg">
            <p className="text-xs sm:text-sm text-blue-800 text-center">
              <span className="font-semibold">Having issues with deposits?</span>
              <br />
              <span className="mt-1 block">Text us on WhatsApp: </span>
              <a
                href={whatsappLink}
                target="_blank"
                rel="noopener noreferrer"
                className="font-semibold text-blue-600 hover:text-blue-800 underline focus:outline-none focus:ring-2 focus:blue-500 rounded"
              >
                {displayWhatsappNumber}
              </a>
            </p>
          </div>
        </form>
      ) : depositMethod === 'expresspay' && paymentMethodSettings.expresspay_enabled ? (
        <form onSubmit={handleExpressPayDeposit} className="space-y-4">
          <div>
            <Label htmlFor="expresspay-amount" className="text-sm font-medium text-gray-700 mb-2 block">Amount (GHS)</Label>
            <Input
              id="expresspay-amount"
              type="number"
              step="0.01"
              min="1"
              placeholder="type the amount you want to deposit"
              value={depositAmount}
              onChange={(e) => setDepositAmount(e.target.value)}
              className="w-full h-11 rounded-lg border-gray-300 focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500"
              required
            />
            {renderQuickAmounts('₵')}
            {renderChargedNotice('GH₵')}
          </div>
          <Button
            type="submit"
            disabled={loading || !depositAmount}
            className="w-full h-11 bg-indigo-600 hover:bg-indigo-700 text-white font-medium rounded-lg transition-colors duration-200 focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:ring-offset-2 disabled:opacity-50 disabled:cursor-not-allowed"
          >
            {loading ? 'Processing...' : 'Pay with Credit card'}
          </Button>
          <div className="flex flex-wrap items-center justify-center gap-1.5 pt-2">
            <span className="text-xs text-gray-500 font-medium mr-1">Accepted:</span>
            <span className="text-[11px] bg-purple-100 text-purple-800 font-semibold px-2 py-0.5 rounded">Visa / Mastercard</span>
          </div>
          <p className="text-xs sm:text-sm text-gray-600 text-center">
            Secure payment via expressPay Ghana. You will be redirected to the secure expressPay payment gateway to complete your transaction.
          </p>
          <div className="mt-4 p-3 bg-blue-50 border border-blue-200 rounded-lg">
            <p className="text-xs sm:text-sm text-blue-800 text-center">
              <span className="font-semibold">Having issues with deposits?</span>
              <br />
              <span className="mt-1 block">Text us on WhatsApp: </span>
              <a
                href={whatsappLink}
                target="_blank"
                rel="noopener noreferrer"
                className="font-semibold text-blue-600 hover:text-blue-800 underline focus:outline-none focus:ring-2 focus:blue-500 rounded"
              >
                {displayWhatsappNumber}
              </a>
            </p>
          </div>
        </form>
      ) : null}
    </div>
  );
});

DashboardDeposit.displayName = 'DashboardDeposit';

export default DashboardDeposit;

