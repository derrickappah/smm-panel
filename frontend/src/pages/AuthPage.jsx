import React, { useState, useEffect } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { Checkbox } from '@/components/ui/checkbox';
import { toast } from 'sonner';
import { supabase, isConfigured } from '@/lib/supabase';
import { logLoginAttempt } from '@/lib/activityLogger';
import SEO from '@/components/SEO';
import TermsDialog from '@/components/TermsDialog';

import { Turnstile } from '@/components/ui/turnstile';
import { usePaymentMethods } from '@/hooks/usePaymentMethods';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from '@/components/ui/dialog';
import { InputOTP, InputOTPGroup, InputOTPSlot } from '@/components/ui/input-otp';
import { ShieldCheck, Mail, RefreshCw, Eye, EyeOff, ChevronRight } from 'lucide-react';
import { trackMetaEvent } from '@/lib/metaPixel';
import { initDeviceSession, checkDeviceAllowed, checkLoginAllowed } from '@/lib/deviceSession';
import posthog from '@/lib/posthog';
import posthogLogger from '@/lib/posthogLogger';
import {
  savePostAuthRedirect,
  peekPostAuthRedirect,
  consumePostAuthRedirect,
  isSafeRedirectPath,
} from '@/lib/serviceLinks';

// Email validation function with TLD validation
const isValidEmail = (email) => {
  // Basic email format validation
  const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  if (!emailRegex.test(email)) {
    return false;
  }

  // Extract TLD (top-level domain) from email
  const parts = email.split('@');
  if (parts.length !== 2) return false;

  const domain = parts[1];
  const domainParts = domain.split('.');
  if (domainParts.length < 2) return false;

  // Get the TLD (last part after the last dot)
  const tld = domainParts[domainParts.length - 1].toLowerCase();

  // Comprehensive list of valid TLDs (common and country codes)
  const validTlds = [
    // Generic TLDs
    'com', 'org', 'net', 'edu', 'gov', 'mil', 'int',
    // New generic TLDs
    'io', 'co', 'ai', 'app', 'dev', 'tech', 'online', 'site', 'website', 'store', 'shop',
    'blog', 'info', 'xyz', 'me', 'tv', 'cc', 'ws', 'biz', 'name', 'pro', 'mobi',
    // Country code TLDs (most common)
    'uk', 'us', 'ca', 'au', 'de', 'fr', 'it', 'es', 'nl', 'be', 'ch', 'at', 'se', 'no', 'dk', 'fi',
    'pl', 'cz', 'ie', 'pt', 'gr', 'ro', 'hu', 'bg', 'hr', 'sk', 'si', 'lt', 'lv', 'ee',
    'jp', 'cn', 'kr', 'in', 'sg', 'hk', 'tw', 'my', 'th', 'ph', 'id', 'vn', 'nz',
    'br', 'mx', 'ar', 'cl', 'co', 'pe', 've', 'ec', 'uy', 'py', 'bo', 'cr', 'pa', 'do',
    'za', 'eg', 'ma', 'ng', 'ke', 'gh', 'tz', 'et', 'ug', 'zm', 'zw', 'mw', 'rw',
    'ru', 'ua', 'by', 'kz', 'ge', 'am', 'az', 'md', 'tj', 'kg', 'uz', 'tm',
    'il', 'ae', 'sa', 'jo', 'kw', 'qa', 'bh', 'om', 'ye', 'iq', 'sy', 'lb', 'ps',
    'tr', 'ir', 'pk', 'bd', 'lk', 'np', 'mm', 'kh', 'la', 'mn',
    // Additional common TLDs
    'ac', 'ad', 'ae', 'af', 'ag', 'ai', 'al', 'am', 'ao', 'aq', 'ar', 'as', 'at', 'au', 'aw', 'ax', 'az',
    'ba', 'bb', 'bd', 'be', 'bf', 'bg', 'bh', 'bi', 'bj', 'bl', 'bm', 'bn', 'bo', 'bq', 'br', 'bs', 'bt', 'bv', 'bw', 'by', 'bz',
    'ca', 'cc', 'cd', 'cf', 'cg', 'ch', 'ci', 'ck', 'cl', 'cm', 'cn', 'co', 'cr', 'cu', 'cv', 'cw', 'cx', 'cy', 'cz',
    'de', 'dj', 'dk', 'dm', 'do', 'dz',
    'ec', 'ee', 'eg', 'eh', 'er', 'es', 'et',
    'fi', 'fj', 'fk', 'fm', 'fo', 'fr',
    'ga', 'gb', 'gd', 'ge', 'gf', 'gg', 'gh', 'gi', 'gl', 'gm', 'gn', 'gp', 'gq', 'gr', 'gs', 'gt', 'gu', 'gw', 'gy',
    'hk', 'hm', 'hn', 'hr', 'ht', 'hu',
    'id', 'ie', 'il', 'im', 'in', 'io', 'iq', 'ir', 'is', 'it',
    'je', 'jm', 'jo', 'jp',
    'ke', 'kg', 'kh', 'ki', 'km', 'kn', 'kp', 'kr', 'kw', 'ky', 'kz',
    'la', 'lb', 'lc', 'li', 'lk', 'lr', 'ls', 'lt', 'lu', 'lv', 'ly',
    'ma', 'mc', 'md', 'me', 'mf', 'mg', 'mh', 'mk', 'ml', 'mm', 'mn', 'mo', 'mp', 'mq', 'mr', 'ms', 'mt', 'mu', 'mv', 'mw', 'mx', 'my', 'mz',
    'na', 'nc', 'ne', 'nf', 'ng', 'ni', 'nl', 'no', 'np', 'nr', 'nu', 'nz',
    'om',
    'pa', 'pe', 'pf', 'pg', 'ph', 'pk', 'pl', 'pm', 'pn', 'pr', 'ps', 'pt', 'pw', 'py',
    'qa',
    're', 'ro', 'rs', 'ru', 'rw',
    'sa', 'sb', 'sc', 'sd', 'se', 'sg', 'sh', 'si', 'sj', 'sk', 'sl', 'sm', 'sn', 'so', 'sr', 'ss', 'st', 'sv', 'sx', 'sy', 'sz',
    'tc', 'td', 'tf', 'tg', 'th', 'tj', 'tk', 'tl', 'tm', 'tn', 'to', 'tr', 'tt', 'tv', 'tw', 'tz',
    'ua', 'ug', 'um', 'us', 'uy', 'uz',
    'va', 'vc', 've', 'vg', 'vi', 'vn', 'vu',
    'wf', 'ws',
    'ye', 'yt',
    'za', 'zm', 'zw'
  ];

  // Check if TLD is valid
  return validTlds.includes(tld);
};

// Phone number validation - accepts exactly 10 digits
const isValidGhanaPhone = (phone) => {
  const cleaned = phone.replace(/\D/g, '');
  return cleaned.length === 10;
};

const formatGhanaPhone = (value) => {
  // Allow digits, spaces, plus signs, dashes, parentheses
  return value.replace(/[^\d+\s().-]/g, '');
};

const AuthPage = () => {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  // Check if referral code exists in URL or localStorage - if so, default to signup form
  const hasReferralCode = searchParams.get('ref') || localStorage.getItem('referral_code');
  const [isLogin, setIsLogin] = useState(!hasReferralCode); // Show signup if referral code exists
  const [loading, setLoading] = useState(false);
  const [emailError, setEmailError] = useState('');
  const [phoneError, setPhoneError] = useState('');
  const [referralCode, setReferralCode] = useState('');
  const [manualReferralCode, setManualReferralCode] = useState('');
  const [showReferralCode, setShowReferralCode] = useState(false);
  const [termsAccepted, setTermsAccepted] = useState(true);
  const [termsDialogOpen, setTermsDialogOpen] = useState(false);
  const [captchaToken, setCaptchaToken] = useState('');
  const { requireCaptcha, requireOtp, requirePhoneVerification } = usePaymentMethods();
  const [showOtpModal, setShowOtpModal] = useState(false);
  const [otpValue, setOtpValue] = useState('');
  const [verifyingOtp, setVerifyingOtp] = useState(false);
  const [sendingOtp, setSendingOtp] = useState(false);
  const [otpVerified, setOtpVerified] = useState(false);
  const [formData, setFormData] = useState({
    email: '',
    password: '',
    name: '',
    phone_number: '',
  });
  const [showPassword, setShowPassword] = useState(false);
  const [googleLoading, setGoogleLoading] = useState(false);

  // Surface OAuth errors or session expiration if returning from failed redirect / session timeout
  useEffect(() => {
    const errorParam = searchParams.get('error_description') || searchParams.get('error');
    if (errorParam) {
      toast.error(decodeURIComponent(errorParam.replace(/\+/g, ' ')));
    }
    const reason = searchParams.get('reason');
    if (reason === 'session_expired' || searchParams.get('expired') === 'true') {
      toast.error('Your session has expired. Please log in again to continue.');
    }
  }, [searchParams]);

  const handleGoogleSignIn = async () => {
    if (!isConfigured) {
      toast.error('Authentication service is temporarily unavailable. Please try again shortly.');
      return;
    }

    try {
      setGoogleLoading(true);

      const activeRef = getActiveReferralCode() || localStorage.getItem('referral_code') || searchParams.get('ref');
      if (activeRef) {
        localStorage.setItem('referral_code', activeRef.trim());
      }

      posthog?.capture?.('auth_google_clicked', {
        mode: isLogin ? 'login' : 'signup',
        referral_applied: Boolean(activeRef),
      });

      const nextParam = searchParams.get('next');
      const targetPath = isSafeRedirectPath(nextParam)
        ? nextParam
        : peekPostAuthRedirect() || '/dashboard';
      const redirectUrl = `${window.location.origin}${targetPath}`;

      const options = {
        redirectTo: redirectUrl,
        queryParams: {
          access_type: 'offline',
          prompt: 'select_account',
        },
      };

      if (activeRef) {
        options.data = {
          referral_code: activeRef.trim(),
        };
      }

      const { error } = await supabase.auth.signInWithOAuth({
        provider: 'google',
        options,
      });

      if (error) {
        console.error('Google sign-in error:', error);
        toast.error(error.message || 'Failed to initialize Google login');
        setGoogleLoading(false);
      }
    } catch (err) {
      console.error('Google sign-in exception:', err);
      toast.error('An unexpected error occurred during Google sign in.');
      setGoogleLoading(false);
    }
  };

  // Preserve ?next= redirect target across auth flows (login, signup, OAuth)
  useEffect(() => {
    const nextParam = searchParams.get('next');
    if (isSafeRedirectPath(nextParam)) {
      savePostAuthRedirect(nextParam);
    }
  }, [searchParams]);

  // Read referral code from URL query params or localStorage and pre-fill input
  useEffect(() => {
    const refFromUrl = searchParams.get('ref');
    const refFromStorage = localStorage.getItem('referral_code');
    const ref = refFromUrl || refFromStorage;

    if (ref) {
      const trimmedRef = ref.trim();
      setReferralCode(trimmedRef);
      setManualReferralCode(trimmedRef); // Pre-fill the input field
      setShowReferralCode(true); // Enable the referral toggle when code exists
      
      // If we're not in login mode already (from hasReferralCode logic), switch to signup
      if (!isLogin) {
        setIsLogin(false);
      }
    }
  }, [searchParams, isLogin]);


  // Get the active referral code (manual input takes precedence over URL param)
  // Only returns a code if the toggle is enabled
  const getActiveReferralCode = () => {
    if (!showReferralCode) {
      return '';
    }
    return manualReferralCode.trim() || referralCode.trim();
  };

  const sendOtpCode = async (email, phone, requestedProvider = null) => {
    setSendingOtp(true);
    try {
      const response = await fetch('/api/auth/send-otp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email,
          phone_number: phone,
          requested_provider: requestedProvider || undefined
        })
      });
      const data = await response.json();
      if (response.ok && data.success) {
        if (data.demo_otp) {
          toast.success(`OTP verification code sent! (Demo Code: ${data.demo_otp})`);
        } else {
          toast.success(`OTP verification code sent to your phone number${data.provider_used ? ` via ${data.provider_used.toUpperCase()}` : ''}.`);
        }
        setShowOtpModal(true);
        return true;
      } else {
        toast.error(data.error || data.message || 'Failed to send OTP code. Please try again.');
        return false;
      }
    } catch (err) {
      console.error('Error sending OTP:', err);
      toast.error('Failed to send OTP verification code.');
      return false;
    } finally {
      setSendingOtp(false);
      setLoading(false);
    }
  };

  const handleVerifyOtp = async () => {
    if (!otpValue || otpValue.length < 6) {
      toast.error('Please enter the complete 6-digit OTP code');
      return;
    }
    setVerifyingOtp(true);
    try {
      const response = await fetch('/api/auth/verify-otp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: formData.email,
          phone_number: formData.phone_number,
          code: otpValue
        })
      });
      const data = await response.json();
      if (response.ok && data.success) {
        toast.success('OTP verified successfully!');
        setOtpVerified(true);
        setShowOtpModal(false);
        // Continue signup automatically with verified flag
        await completeSignup(true);
      } else {
        toast.error(data.error || 'Invalid OTP verification code.');
      }
    } catch (err) {
      console.error('Error verifying OTP:', err);
      toast.error('Failed to verify OTP code.');
    } finally {
      setVerifyingOtp(false);
    }
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setLoading(true);

    try {
      // Check if Supabase is configured
      if (!isConfigured) {
        toast.error('Service is temporarily undergoing maintenance. Please try again shortly.');
        console.error('Supabase configuration check failed. REACT_APP_SUPABASE_URL and REACT_APP_SUPABASE_ANON_KEY must be set.');
        setLoading(false);
        return;
      }

      const loginIdentifier = formData.email.trim();
      const isEmail = loginIdentifier.includes('@');
      let cleanPhone = '';
      let isPhone = false;

      if (!isEmail) {
        cleanPhone = loginIdentifier.replace(/\D/g, '');
        if (cleanPhone.length === 12 && cleanPhone.startsWith('233')) {
          cleanPhone = '0' + cleanPhone.substring(3);
        } else if (cleanPhone.length === 9) {
          cleanPhone = '0' + cleanPhone;
        }
        isPhone = cleanPhone.length === 10;
      }

      // Pre-check device & account restriction
      if (isLogin) {
        const isAllowed = await checkLoginAllowed(isPhone ? cleanPhone : loginIdentifier);
        if (!isAllowed) {
          toast.error('Access to this service is currently unavailable.');
          setLoading(false);
          return;
        }
      } else {
        const isAllowed = await checkDeviceAllowed();
        if (!isAllowed) {
          toast.error('Access to this service is currently unavailable.');
          setLoading(false);
          return;
        }
      }

      // Validate inputs
      if (!loginIdentifier) {
        toast.error(isLogin ? 'Please enter your email or WhatsApp number' : 'Please enter your email');
        setLoading(false);
        return;
      }

      if (isLogin) {
        if (!isEmail && !isPhone) {
          toast.error('Please enter a valid email address or 10-digit WhatsApp number');
          setLoading(false);
          return;
        }
        if (isEmail && !isValidEmail(loginIdentifier)) {
          toast.error('Please enter a valid email address');
          setLoading(false);
          return;
        }
      } else {
        if (!isValidEmail(loginIdentifier)) {
          toast.error('Please enter a valid email address');
          setLoading(false);
          return;
        }
      }

      if (!formData.password || formData.password.length < 6) {
        toast.error('Password must be at least 6 characters');
        setLoading(false);
        return;
      }

      if (!isLogin) {
        if (formData.password.length < 8) {
          toast.error('Registration password must be at least 8 characters long');
          setLoading(false);
          return;
        }
        const hasNumber = /\d/.test(formData.password);
        const hasLetter = /[a-zA-Z]/.test(formData.password);
        if (!hasNumber || !hasLetter) {
          toast.error('Password must contain both letters and numbers for account security');
          setLoading(false);
          return;
        }
      }

      if (!isLogin && !formData.name.trim()) {
        toast.error('Please enter your name');
        setLoading(false);
        return;
      }

      if (!isLogin && !formData.phone_number.trim()) {
        toast.error('Please enter your WhatsApp number');
        setLoading(false);
        return;
      }

      if (!isLogin && !formData.name.trim()) {
        toast.error('Name is required');
        setLoading(false);
        return;
      }

      if (!isLogin && formData.name.trim().length > 25) {
        toast.error('Name must not exceed 25 characters');
        setLoading(false);
        return;
      }

      if (!isLogin && !isValidGhanaPhone(formData.phone_number.trim())) {
        toast.error('WhatsApp number must be exactly 10 digits');
        setPhoneError('WhatsApp number must be exactly 10 digits');
        setLoading(false);
        return;
      }

      // Check if WhatsApp number is already registered to another account
      if (!isLogin) {
        try {
          const { data: isRegistered, error: phoneRpcErr } = await supabase.rpc('check_phone_registered', {
            p_phone: formData.phone_number.trim()
          });
          if (!phoneRpcErr && isRegistered) {
            toast.error('Failed to send OTP verification code, number already registered');
            setPhoneError('Number already registered');
            setLoading(false);
            return;
          }
        } catch (phoneCheckErr) {
          console.warn('Phone check warning:', phoneCheckErr);
        }
      }

      if (!isLogin && !termsAccepted) {
        toast.error('Please accept the Terms and Conditions to continue');
        setLoading(false);
        return;
      }

      if (requireCaptcha && !captchaToken) {
        toast.error('Please complete the CAPTCHA verification');
        setLoading(false);
        return;
      }

      if (isLogin) {
        // LOGIN
        let authUser = null;
        let authSession = null;

        if (isPhone) {
          // PHONE NUMBER LOGIN
          const res = await fetch('/api/auth/login-phone', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              phone_number: cleanPhone,
              password: formData.password,
              captchaToken: requireCaptcha ? (captchaToken || undefined) : undefined,
              captcha_token: requireCaptcha ? (captchaToken || undefined) : undefined,
            })
          });

          const data = await res.json();

          if (!res.ok) {
            if (window.turnstile) {
              try {
                window.turnstile.reset();
              } catch (e) {}
            }
            setCaptchaToken('');
            const errorMsg = data.error || 'Login failed. Please check your credentials.';

            toast.error(errorMsg);
            setLoading(false);
            return;
          }

          // Set Supabase session in browser client
          const { error: sessionError } = await supabase.auth.setSession({
            access_token: data.session.access_token,
            refresh_token: data.session.refresh_token,
            user: data.user
          });

          if (sessionError) {
            console.error('Failed to set session:', sessionError);
            toast.error('Failed to initialize session. Please try logging in again.');
            setLoading(false);
            return;
          }

          authUser = data.user;
          authSession = data.session;
        } else {
          // EMAIL LOGIN
          const { data, error } = await supabase.auth.signInWithPassword({
            email: loginIdentifier,
            password: formData.password,
            options: {
              captchaToken: requireCaptcha ? (captchaToken || undefined) : undefined,
              captcha_token: requireCaptcha ? (captchaToken || undefined) : undefined,
            }
          });

          if (error) {
            if (window.turnstile) {
              try {
                window.turnstile.reset();
              } catch (e) {}
            }
            setCaptchaToken('');
            let errorMsg = 'Login failed';

            if (error.message?.includes('Invalid login credentials') || error.message?.includes('invalid_credentials')) {
              errorMsg = 'Invalid email or password';
            } else if (error.message?.includes('Email not confirmed')) {
              errorMsg = 'Please check your email and confirm your account';
            } else {
              errorMsg = error.message || 'Login failed. Please try again.';
            }

            // Log failed login attempt
            await logLoginAttempt({
              success: false,
              email: loginIdentifier,
              error: errorMsg
            });

            toast.error(errorMsg);
            setLoading(false);
            return;
          }

          authUser = data.user;
          authSession = data.session;
        }

        if (authUser) {
          posthogLogger.info('authentication completed', {
            authentication_flow: 'login',
            login_method: isPhone ? 'phone' : 'email'
          });
          posthog?.capture?.('login_completed', {
            login_method: isPhone ? 'phone' : 'email'
          });

          // Log successful login (non-blocking; phone login already logs server-side in /api/auth/login-phone)
          if (!isPhone) {
            logLoginAttempt({
              success: true,
              email: authUser.email || loginIdentifier
            }).catch(() => {});
          }

          toast.success('Welcome back!');

          // Create profile only if it doesn't exist (non-blocking fallback for legacy accounts)
          supabase.from('profiles').select('id').eq('id', authUser.id).maybeSingle().then(({ data: existingProfile }) => {
            if (!existingProfile) {
              supabase.from('profiles').insert({
                id: authUser.id,
                email: authUser.email,
                name: (authUser.email || 'user').split('@')[0],
                balance: 0.0,
                role: 'user',
              }).catch(() => {});
            }
          }).catch(() => {});

          // Synchronize device session with authenticated user
          const accessToken = authSession?.access_token;
          initDeviceSession(accessToken).then(async (syncResult) => {
            if (syncResult?.isBanned) {
              await supabase.auth.signOut();
              toast.error('Access to this service is currently unavailable.');
            }
          }).catch(() => {});

          setLoading(false);
          // Navigate - auth state change will handle user loading
          const postAuthTarget = consumePostAuthRedirect() || '/dashboard';
          navigate(postAuthTarget, { replace: true });
        }
      } else {
        // SIGNUP
        const needsOtp = (requirePhoneVerification || requireOtp) && !otpVerified;
        if (needsOtp) {
          const sent = await sendOtpCode(formData.email.trim(), formData.phone_number.trim());
          setLoading(false);
          return;
        }
        await completeSignup(otpVerified);
      }
    } catch (error) {
      console.error('Auth error:', error);
      toast.error(error.message || 'An error occurred. Please try again.');
    } finally {
      setLoading(false);
    }
  };

  const completeSignup = async (isVerified = false) => {
    setLoading(true);
    try {
      const normalizedPhone = formData.phone_number.trim().replace(/\D/g, '');

      const signupMetadata = {
        name: formData.name.trim(),
        phone_number: normalizedPhone,
        terms_accepted_at: new Date().toISOString(),
      };

      const activeReferralCode = getActiveReferralCode();
      if (activeReferralCode) {
        signupMetadata.referral_code = activeReferralCode;
      }

      // If CAPTCHA is required but has expired during OTP step, omit expired token if user is already SMS verified
      const useCaptchaToken = (requireCaptcha && captchaToken) ? captchaToken : undefined;

      const { data, error } = await supabase.auth.signUp({
        email: formData.email.trim(),
        password: formData.password,
        options: {
          data: signupMetadata,
          captchaToken: useCaptchaToken,
          captcha_token: useCaptchaToken,
        },
      });

          if (error) {
            console.error('Supabase signup error:', error);
            if (window.turnstile) {
              try {
                window.turnstile.reset();
              } catch (e) {}
            }
            setCaptchaToken('');
            let errorMsg = 'Signup failed';

            // Handle specific error cases
            if (error.message?.includes('phone') || error.message?.includes('registered to another account')) {
              errorMsg = 'This WhatsApp number is already registered to another account. Please log in instead.';
            } else if (error.status === 422) {
              // 422 Unprocessable Content - usually means validation failed
              if (error.message?.includes('already registered') || error.message?.includes('User already registered') || error.message?.includes('already exists')) {
                errorMsg = 'Email already registered. Please try logging in instead.';
              } else if (error.message?.includes('Password') || error.message?.includes('password')) {
                errorMsg = 'Password does not meet requirements. Please use at least 6 characters.';
              } else if (error.message?.includes('email')) {
                errorMsg = 'Invalid email address. Please check and try again.';
              } else {
                // Log the full error for debugging
                console.error('422 Error details:', {
                  message: error.message,
                  status: error.status,
                  name: error.name
                });
                errorMsg = 'Signup failed. Please check your email and password, or try logging in if you already have an account.';
              }
            } else if (error.message?.includes('already registered') || error.message?.includes('User already registered')) {
              errorMsg = 'Email already registered. Please try logging in instead.';
            } else if (error.message?.includes('Password') || error.message?.includes('password')) {
              errorMsg = 'Password does not meet requirements. Please use at least 6 characters.';
            } else if (error.message?.includes('Email not confirmed')) {
              errorMsg = 'Please check your email and confirm your account before signing in.';
            } else {
              errorMsg = error.message || 'Signup failed. Please try again.';
            }

            toast.error(errorMsg);
            setLoading(false);
            return;
          }

          if (data.user) {
            posthogLogger.info('authentication completed', {
              authentication_flow: 'signup',
              requires_email_confirmation: !data.session,
              referral_applied: Boolean(getActiveReferralCode())
            });
            posthog?.capture?.('signup_completed', {
              requires_email_confirmation: !data.session,
              referral_applied: Boolean(getActiveReferralCode())
            });

            // Track Meta Pixel CompleteRegistration event
            trackMetaEvent('CompleteRegistration', {
              content_name: 'Sign Up',
              status: data.session ? 'completed' : 'pending_confirmation',
              referral: !!getActiveReferralCode()
            });

            // Profile is automatically created by database trigger (handle_new_user)
            // No need to manually create it - this prevents 409 conflicts
            // The trigger also handles referral code and referral relationship creation

            // Synchronize device session with authenticated user
            initDeviceSession().catch(() => {});

            if (data.session) {
              // User is automatically logged in
              const activeReferralCode = getActiveReferralCode();
              if (activeReferralCode) {
                toast.success('Account created successfully! You signed up with a referral code.');
              } else {
                toast.success('Account created successfully!');
              }
              const postAuthTarget = consumePostAuthRedirect() || '/dashboard';
              navigate(postAuthTarget, { replace: true });
            } else {
              // Email confirmation required
              const activeReferralCode = getActiveReferralCode();
              if (activeReferralCode) {
                toast.success('Account created! Please check your email to confirm your account. You signed up with a referral code.');
              } else {
                toast.success('Account created! Please check your email to confirm your account.');
              }
              navigate('/auth');
            }
          } else {
            toast.error('Signup failed. Please try again.');
          }
        } catch (signupError) {
          // Catch any errors that might occur during signup
          console.error('Signup exception:', signupError);
          toast.error('An unexpected error occurred during signup. Please try again.');
        } finally {
          setLoading(false);
        }
      };

  return (
    <div className="min-h-screen bg-gray-50 flex items-center justify-center px-4 sm:px-6 py-8 sm:py-12">
      <SEO
        title="Login or Sign Up - BoostUp GH"
        description="Create your BoostUp GH account to start growing your social media presence. Login or sign up to access our SMM panel services for Instagram, TikTok, YouTube, Facebook, and Twitter."
        keywords="BoostUp GH login, sign up, create account, SMM panel account, social media marketing account"
        canonical="/auth"
      />
      <div className="w-full max-w-md">

        {/* Header: Guide Pill, Logo & Social Proof */}
        <div className="relative mx-auto w-full max-w-[360px] mb-4 animate-fadeIn">
          <style>{`
            @keyframes youtube-preview-pulse {
              0% {
                box-shadow: 0 0 0 0 rgba(220, 38, 38, 0.55), 0 2px 8px -2px rgba(220, 38, 38, 0.25);
                transform: scale(1);
              }
              50% {
                box-shadow: 0 0 0 6px rgba(220, 38, 38, 0.16), 0 6px 16px -2px rgba(220, 38, 38, 0.35);
                transform: scale(1.06);
              }
              100% {
                box-shadow: 0 0 0 11px rgba(220, 38, 38, 0), 0 2px 8px -2px rgba(220, 38, 38, 0.2);
                transform: scale(1);
              }
            }
            .youtube-preview-pulse {
              animation: youtube-preview-pulse 1.8s ease-in-out infinite;
              will-change: transform, box-shadow;
            }
            .youtube-preview-pulse:hover,
            .youtube-preview-pulse:focus-visible {
              animation-play-state: paused;
            }
            @media (prefers-reduced-motion: reduce) {
              .youtube-preview-pulse {
                animation: none;
              }
            }
          `}</style>
          {/* How to Register & Use the Site Pill */}
          <div className="flex justify-center pr-8 sm:pr-10 mb-5">
            <a
              href="https://youtu.be/QopnbFUUvdM?si=Y1k_Xlc7OvLrvyqX"
              target="_blank"
              rel="noopener noreferrer"
              className="group inline-flex items-center gap-2.5 sm:gap-3 pl-2 pr-4 py-1.5 sm:pl-2.5 sm:pr-5 sm:py-2 rounded-full bg-[#eef0ff] hover:bg-[#e4e7ff] border border-indigo-200/90 shadow-sm hover:shadow transition-all duration-200 max-w-full"
            >
              <span className="w-8 h-8 sm:w-9 sm:h-9 rounded-full bg-gradient-to-br from-indigo-600 to-indigo-800 flex items-center justify-center shrink-0 shadow-sm group-hover:scale-105 transition-transform duration-200">
                <svg className="w-3.5 h-3.5 text-white ml-0.5" fill="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                  <path d="M8 5v14l11-7z" />
                </svg>
              </span>
              <span className="flex flex-col text-left leading-tight min-w-0">
                <span className="text-[12.5px] sm:text-sm font-bold text-gray-900 whitespace-nowrap">
                  How to Register &amp; Use the Site
                </span>
                <span className="inline-flex items-center gap-0.5 text-[11.5px] sm:text-xs font-semibold text-indigo-600 mt-0.5">
                  Watch Video
                  <ChevronRight className="w-3.5 h-3.5 transition-transform duration-200 group-hover:translate-x-0.5" strokeWidth={2.4} />
                </span>
              </span>
            </a>
          </div>

          {/* Curved Arrow pointing from guide pill to YouTube preview */}
          <svg
            className="pointer-events-none absolute top-[22px] right-0.5 sm:right-1 w-[56px] sm:w-[62px] h-[112px] sm:h-[124px] text-indigo-600"
            viewBox="0 0 64 120"
            fill="none"
            aria-hidden="true"
          >
            <path
              d="M 10 8 C 54 14, 62 66, 12 108"
              stroke="currentColor"
              strokeWidth="3.2"
              strokeLinecap="round"
            />
            <path
              d="M 16 96 L 11 108 L 23 106"
              stroke="currentColor"
              strokeWidth="3.2"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>

          {/* Logo */}
          <div className="text-center mb-4">
            <div className="inline-flex items-center justify-center mb-1">
              <img
                src="/download.png"
                alt="BoostUp GH Logo"
                className="h-8 sm:h-10 max-w-full"
              />
            </div>
            <p className="text-sm sm:text-base text-gray-600">Grow your social media presence</p>
          </div>

          {/* Trust Banner */}
          <div>
            {/* Social Proof Row */}
            <div className="flex items-center justify-center gap-4">
              {/* Avatars + User Count */}
              <div className="flex items-center gap-2">
                <div className="flex -space-x-1.5">
                  <img src="/avatar_user_1_1771801032120.png" alt="User" className="w-6 h-6 rounded-full border-2 border-white object-cover" />
                  <img src="/avatar_user_2_1771801048478.png" alt="User" className="w-6 h-6 rounded-full border-2 border-white object-cover" />
                  <img src="/avatar_user_3_1771801061535.png" alt="User" className="w-6 h-6 rounded-full border-2 border-white object-cover" />
                </div>
                <div className="flex flex-col">
                  {/* Stars */}
                  <div className="flex gap-0">
                    <span className="text-red-500 text-xs">★</span>
                    <span className="text-orange-400 text-xs">★</span>
                    <span className="text-yellow-400 text-xs">★</span>
                    <span className="text-green-500 text-xs">★</span>
                    <span className="text-green-600 text-xs">★</span>
                  </div>
                  <p className="text-xs text-gray-600" style={{ fontSize: '10px' }}>
                    Trusted by <span className="font-bold text-gray-800">174K+</span> users
                  </p>
                </div>
              </div>

              {/* YouTube Preview Link - opens video on click */}
              <a
                href="https://youtu.be/QopnbFUUvdM?si=Y1k_Xlc7OvLrvyqX"
                target="_blank"
                rel="noopener noreferrer"
                className="youtube-preview-pulse relative block rounded-lg overflow-hidden shadow-sm border border-red-300/80 group cursor-pointer bg-black"
                style={{ width: 70, height: 40 }}
                title="Watch BoostUp GH Demo"
              >
                <img
                  src="https://img.youtube.com/vi/QopnbFUUvdM/mqdefault.jpg"
                  alt="BoostUp GH Demo"
                  className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-200"
                  loading="lazy"
                />
                <div className="absolute inset-0 flex items-center justify-center bg-black/20 group-hover:bg-black/30 transition-colors">
                  <span className="relative flex items-center justify-center w-5 h-5">
                    <span className="absolute inset-0 rounded-full bg-red-500 opacity-60 animate-ping motion-reduce:animate-none" />
                    <span className="relative w-5 h-5 rounded-full bg-red-600/95 flex items-center justify-center shadow-sm">
                      <svg className="w-2.5 h-2.5 text-white ml-0.5" fill="currentColor" viewBox="0 0 24 24">
                        <path d="M8 5v14l11-7z" />
                      </svg>
                    </span>
                  </span>
                </div>
              </a>
            </div>
          </div>
        </div>


        {/* Auth Form */}
        <div className="bg-white border border-gray-200 rounded-lg p-6 sm:p-8 shadow-sm animate-slideUp">
          <div className="flex gap-2 mb-6">
            <Button
              type="button"
              onClick={() => {
                setIsLogin(true);
                setEmailError('');
                setCaptchaToken('');
              }}
              className={`flex-1 h-10 rounded-lg transition-colors duration-200 focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:ring-offset-2 ${isLogin
                ? 'bg-indigo-600 text-white hover:bg-indigo-700'
                : 'bg-white text-gray-700 hover:bg-gray-50 border border-gray-300'
                }`}
            >
              Login
            </Button>
            <Button
              type="button"
              onClick={() => {
                setIsLogin(false);
                setEmailError('');
                setCaptchaToken('');
              }}
              className={`flex-1 h-10 rounded-lg transition-colors duration-200 focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:ring-offset-2 ${!isLogin
                ? 'bg-indigo-600 text-white hover:bg-indigo-700'
                : 'bg-white text-gray-700 hover:bg-gray-50 border border-gray-300'
                }`}
            >
              Register
            </Button>
          </div>

          {/* Google Sign In Button */}
          <div className="mb-6">
            <button
              type="button"
              onClick={handleGoogleSignIn}
              disabled={loading || googleLoading}
              className="w-full h-11 px-4 bg-white hover:bg-gray-50 text-gray-700 font-medium text-sm rounded-lg border border-gray-300 shadow-sm flex items-center justify-center gap-3 transition-colors duration-200 focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:ring-offset-2 disabled:opacity-60 disabled:cursor-not-allowed"
            >
              {googleLoading ? (
                <RefreshCw className="w-4 h-4 animate-spin text-gray-500" />
              ) : (
                <svg className="w-5 h-5 flex-shrink-0" viewBox="0 0 24 24">
                  <path
                    fill="#4285F4"
                    d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"
                  />
                  <path
                    fill="#34A853"
                    d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
                  />
                  <path
                    fill="#FBBC05"
                    d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.06H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.94l2.85-2.22.81-.63z"
                  />
                  <path
                    fill="#EA4335"
                    d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.06l3.66 2.84c.87-2.6 3.3-4.52 6.16-4.52z"
                  />
                </svg>
              )}
              <span>
                {googleLoading
                  ? 'Connecting to Google...'
                  : isLogin
                  ? 'Sign in with Google'
                  : 'Sign up with Google'}
              </span>
            </button>

            {/* Divider */}
            <div className="relative flex items-center justify-center mt-5">
              <div className="border-t border-gray-200 w-full" />
              <div className="bg-white px-3 text-xs uppercase tracking-wider text-gray-500 font-medium absolute">
                or continue with {isLogin ? 'credentials' : 'email'}
              </div>
            </div>
          </div>

          <form onSubmit={handleSubmit} className="space-y-4">
            {!isLogin && (
              <>
                <div>
                  <Label htmlFor="name" className="text-sm font-medium text-gray-700 mb-2 block">
                    Full Name
                  </Label>
                  <Input
                    id="name"
                    type="text"
                    placeholder="John Doe (max 25 chars)"
                    maxLength={25}
                    value={formData.name}
                    onChange={(e) => setFormData({ ...formData, name: e.target.value.slice(0, 25) })}
                    required={!isLogin}
                    className="w-full h-11 rounded-lg border-gray-300 focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500"
                  />
                </div>
                <div>
                  <Label htmlFor="phone_number" className="text-sm font-medium text-gray-700 mb-2 block">
                    WhatsApp Number
                  </Label>
                  <Input
                    id="phone_number"
                    type="tel"
                    placeholder="e.g. 0559272762"
                    value={formData.phone_number}
                    onChange={(e) => {
                      const cleaned = e.target.value.replace(/\D/g, '').slice(0, 10);
                      setFormData({ ...formData, phone_number: cleaned });
                      // Clear error when user starts typing
                      if (phoneError) {
                        setPhoneError('');
                      }
                    }}
                    onBlur={(e) => {
                      // Validate phone when user leaves the field
                      const phoneValue = e.target.value.trim();
                      if (!phoneValue) {
                        setPhoneError('WhatsApp number is required');
                      } else if (!isValidGhanaPhone(phoneValue)) {
                        setPhoneError('WhatsApp number must be exactly 10 digits');
                      } else {
                        setPhoneError('');
                      }
                    }}
                    required={!isLogin}
                    className={`w-full h-11 rounded-lg focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500 ${phoneError
                      ? 'border-red-500 focus:border-red-500 focus:ring-red-500'
                      : 'border-gray-300'
                      }`}
                  />
                  {phoneError && (
                    <p className="mt-1 text-sm text-red-600">{phoneError}</p>
                  )}
                  <p className="mt-1 text-xs text-gray-500">Compulsory. Must be exactly 10 digits.</p>
                </div>
              </>
            )}

            <div>
              <Label htmlFor="email" className="text-sm font-medium text-gray-700 mb-2 block">
                {isLogin ? 'Email or WhatsApp Number' : 'Email'}
              </Label>
              <Input
                id="email"
                type={isLogin ? 'text' : 'email'}
                placeholder={isLogin ? 'e.g. 0559272762 or you@example.com' : 'you@example.com'}
                value={formData.email}
                onChange={(e) => {
                  setFormData({ ...formData, email: e.target.value });
                  // Clear error when user starts typing
                  if (emailError) {
                    setEmailError('');
                  }
                }}
                onBlur={(e) => {
                  // Validate identifier when user leaves the field
                  const val = e.target.value.trim();
                  if (!val) {
                    setEmailError(isLogin ? 'Email or WhatsApp number is required' : 'Email is required');
                  } else if (isLogin) {
                    const isEmail = val.includes('@');
                    let cleanPhone = val.replace(/\D/g, '');
                    if (cleanPhone.length === 12 && cleanPhone.startsWith('233')) cleanPhone = '0' + cleanPhone.substring(3);
                    else if (cleanPhone.length === 9) cleanPhone = '0' + cleanPhone;
                    const isPhone = cleanPhone.length === 10;
                    if (!isEmail && !isPhone) {
                      setEmailError('Please enter a valid email or 10-digit WhatsApp number');
                    } else if (isEmail && !isValidEmail(val)) {
                      setEmailError('Please enter a valid email address');
                    } else {
                      setEmailError('');
                    }
                  } else {
                    if (!isValidEmail(val)) {
                      setEmailError('Please enter a valid email address');
                    } else {
                      setEmailError('');
                    }
                  }
                }}
                required
                className={`w-full h-11 rounded-lg focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500 ${emailError
                  ? 'border-red-500 focus:border-red-500 focus:ring-red-500'
                  : 'border-gray-300'
                  }`}
              />
              {emailError && (
                <p className="mt-1 text-sm text-red-600">{emailError}</p>
              )}
              {isLogin && !emailError && (
                <p className="mt-1 text-xs text-gray-500">Log in with your email or 10-digit WhatsApp number.</p>
              )}
            </div>

            <div>
              <div className="flex items-center justify-between mb-2">
                <Label htmlFor="password" className="text-sm font-medium text-gray-700 block">
                  Password
                </Label>
                {isLogin && (
                  <button
                    type="button"
                    onClick={() => navigate('/reset-password')}
                    className="text-sm text-indigo-600 hover:text-indigo-700 font-medium focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:ring-offset-2 rounded-lg px-2 py-1 transition-colors duration-200"
                  >
                    Forgot Password?
                  </button>
                )}
              </div>
              <div className="relative">
                <Input
                  id="password"
                  type={showPassword ? 'text' : 'password'}
                  placeholder="••••••••"
                  value={formData.password}
                  onChange={(e) => setFormData({ ...formData, password: e.target.value })}
                  required
                  className="w-full h-11 pr-10 rounded-lg border-gray-300 focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword(!showPassword)}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-600 focus:outline-none transition-colors"
                  aria-label={showPassword ? 'Hide password' : 'Show password'}
                >
                  {showPassword ? <EyeOff className="w-5 h-5" /> : <Eye className="w-5 h-5" />}
                </button>
              </div>
            </div>

            {!isLogin && (
              <div>
                <div className="flex items-center justify-between mb-3">
                  <Label htmlFor="referral_toggle" className="text-sm font-medium text-gray-700 cursor-pointer">
                    I have a referral code
                  </Label>
                  <Switch
                    id="referral_toggle"
                    checked={showReferralCode}
                    onCheckedChange={(checked) => {
                      setShowReferralCode(checked);
                      if (!checked) {
                        // Clear referral code when toggle is turned off
                        setManualReferralCode('');
                        setReferralCode('');
                      }
                    }}
                  />
                </div>
                {showReferralCode && (
                  <div className="mt-2">
                    <Label htmlFor="referral_code" className="text-sm font-medium text-gray-700 mb-2 block">
                      Referral Code
                    </Label>
                    <Input
                      id="referral_code"
                      type="text"
                      placeholder="Enter referral code (e.g., REFABC123)"
                      value={manualReferralCode}
                      onChange={(e) => setManualReferralCode(e.target.value.toUpperCase().trim())}
                      className="w-full h-11 rounded-lg border-gray-300 focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500 font-mono"
                    />
                  </div>
                )}
              </div>
            )}

            {!isLogin && (
              <div className="flex items-start space-x-3">
                <Checkbox
                  id="terms"
                  checked={termsAccepted}
                  onCheckedChange={(checked) => setTermsAccepted(checked)}
                  className="mt-1"
                />
                <div className="flex-1">
                  <Label
                    htmlFor="terms"
                    className="text-sm text-gray-700 cursor-pointer"
                  >
                    I agree to the{' '}
                    <button
                      type="button"
                      onClick={(e) => {
                        e.preventDefault();
                        setTermsDialogOpen(true);
                      }}
                      className="text-indigo-600 hover:text-indigo-700 underline font-medium focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:ring-offset-2 rounded"
                    >
                      Terms and Conditions
                    </button>
                  </Label>
                </div>
              </div>
            )}

            {requireCaptcha && <Turnstile onSuccess={setCaptchaToken} />}

            <Button
              type="submit"
              disabled={loading}
              className="w-full h-11 bg-indigo-600 hover:bg-indigo-700 text-white rounded-lg text-base font-medium focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:ring-offset-2 disabled:opacity-50 disabled:cursor-not-allowed transition-colors duration-200"
            >
              {loading ? 'Processing...' : isLogin ? 'Login' : 'Create Account'}
            </Button>
          </form>
        </div>


      </div>

      <TermsDialog
        open={termsDialogOpen}
        onOpenChange={setTermsDialogOpen}
        onAccept={() => setTermsAccepted(true)}
      />

      {/* OTP Verification Modal */}
      <Dialog open={showOtpModal} onOpenChange={setShowOtpModal}>
        <DialogContent className="sm:max-w-md border-2 border-indigo-100 shadow-2xl">
          <DialogHeader className="text-center space-y-2">
            <div className="mx-auto w-12 h-12 rounded-full bg-indigo-100 flex items-center justify-center text-indigo-600 mb-2">
              <ShieldCheck className="w-6 h-6" />
            </div>
            <DialogTitle className="text-xl font-bold text-gray-900">
              Phone / Security Verification Code
            </DialogTitle>
            <DialogDescription className="text-sm text-gray-600">
              An OTP verification code was sent via SMS to <span className="font-semibold text-gray-900">{formData.phone_number || formData.email}</span>. Please enter the 6-digit code below to complete your sign up.
            </DialogDescription>
          </DialogHeader>

          <div className="flex flex-col items-center justify-center py-6 space-y-6">
            <InputOTP
              maxLength={6}
              value={otpValue}
              onChange={(val) => setOtpValue(val)}
            >
              <InputOTPGroup>
                <InputOTPSlot index={0} />
                <InputOTPSlot index={1} />
                <InputOTPSlot index={2} />
                <InputOTPSlot index={3} />
                <InputOTPSlot index={4} />
                <InputOTPSlot index={5} />
              </InputOTPGroup>
            </InputOTP>

            <div className="flex flex-col items-center gap-2 text-xs text-muted-foreground">
              <span>Didn't receive the code?</span>
              <div className="flex items-center gap-3">
                <button
                  type="button"
                  onClick={() => sendOtpCode(formData.email.trim(), formData.phone_number.trim())}
                  disabled={sendingOtp}
                  className="text-indigo-600 hover:underline font-medium inline-flex items-center gap-1"
                >
                  <RefreshCw className={`w-3 h-3 ${sendingOtp ? 'animate-spin' : ''}`} />
                  Resend Code
                </button>
                <span>•</span>
                <button
                  type="button"
                  onClick={() => sendOtpCode(formData.email.trim(), formData.phone_number.trim(), 'hubtel')}
                  disabled={sendingOtp}
                  className="text-emerald-600 hover:underline font-medium inline-flex items-center gap-1"
                >
                  Resend via Hubtel (Backup)
                </button>
              </div>
            </div>

            <Button
              type="button"
              onClick={handleVerifyOtp}
              disabled={verifyingOtp || otpValue.length < 6}
              className="w-full bg-indigo-600 hover:bg-indigo-700 text-white font-semibold h-11"
            >
              {verifyingOtp ? 'Verifying OTP...' : 'Verify OTP & Complete Sign Up'}
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
};

export default AuthPage;
