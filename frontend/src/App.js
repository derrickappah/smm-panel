import { useState, useEffect, Suspense, useCallback, useRef } from "react";
import { lazyWithRetry } from "@/lib/chunkRecovery";
import "@/App.css";
import { BrowserRouter, Routes, Route, Navigate } from "react-router-dom";
import { HelmetProvider } from "react-helmet-async";
import { QueryClientProvider } from "@tanstack/react-query";
import { SpeedInsights } from "@vercel/speed-insights/react";
import { Analytics } from "@vercel/analytics/react";
import SupabaseSetup from "@/components/SupabaseSetup";
import { Toaster } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import { useNavigate, useLocation } from "react-router-dom";
import WhatsAppButton from "@/components/WhatsAppButton";
import { supabase, isConfigured } from "@/lib/supabase";
import { isJwtAuthError } from "@/lib/sessionExpiry";
import { queryClient } from "@/lib/queryClient";
import { prefetchPaymentSettings } from "@/hooks/usePaymentMethods";
import { initDeviceSession } from "@/lib/deviceSession";
import posthog from "@/lib/posthog";
import * as serviceWorkerRegistration from "./serviceWorkerRegistration";
import ReferralTracker from "@/components/ReferralTracker";
import UserPresenceTracker from "@/components/UserPresenceTracker";
import MetaPixelTracker from "@/components/MetaPixelTracker";
import PostHogTracker from "@/components/PostHogTracker";
import {
  savePostAuthRedirect,
  consumePostAuthRedirect,
  isSafeRedirectPath,
} from "@/lib/serviceLinks";

// Identifies which account the persisted React Query cache belongs to.
const CACHE_OWNER_KEY = "boostup_query_cache_owner";


// Eagerly import AuthPage so logging out or session expiry after a deploy never hits a stale chunk 404.
import AuthPage from "@/pages/AuthPage";
import RewardPage from "@/pages/RewardPage";
import DashboardSkeleton from "@/components/dashboard/DashboardSkeleton";
import AdminSkeleton from "@/components/admin/AdminSkeleton";

// Lazy load secondary page components for code splitting with chunk-error retry & cache recovery
const LandingPage = lazyWithRetry(() => import("@/pages/LandingPage"));
const ResetPasswordPage = lazyWithRetry(() => import("@/pages/ResetPasswordPage"));
const Dashboard = lazyWithRetry(() => import("@/pages/Dashboard"));
const ServicesPage = lazyWithRetry(() => import("@/pages/ServicesPage"));
const OrderHistory = lazyWithRetry(() => import("@/pages/OrderHistory"));
const AdminDashboard = lazyWithRetry(() => import("@/pages/AdminDashboard"));
const SupportPage = lazyWithRetry(() => import("@/pages/SupportPage"));
const AdminSupport = lazyWithRetry(() => import("@/pages/admin/AdminSupport"));
const AdminSupportAnalytics = lazyWithRetry(() => import("@/pages/admin/AdminSupportAnalytics"));
const TransactionsPage = lazyWithRetry(() => import("@/pages/TransactionsPage"));
const PaymentCallback = lazyWithRetry(() => import("@/pages/PaymentCallback"));
const ServiceLandingPage = lazyWithRetry(() => import("@/pages/ServiceLandingPage"));
const PlatformLandingPage = lazyWithRetry(() => import("@/pages/PlatformLandingPage"));
const BlogListPage = lazyWithRetry(() => import("@/pages/blog/BlogListPage"));
const BlogPostPage = lazyWithRetry(() => import("@/pages/blog/BlogPostPage"));
const GuidePage = lazyWithRetry(() => import("@/pages/guides/GuidePage"));
const AboutPage = lazyWithRetry(() => import("@/pages/AboutPage"));
const PricingPage = lazyWithRetry(() => import("@/pages/PricingPage"));
const TermsPage = lazyWithRetry(() => import("@/pages/TermsPage"));
const FAQPage = lazyWithRetry(() => import("@/pages/FAQPage"));
const DevDashboard = lazyWithRetry(() => import("@/pages/admin/DevDashboard"));
const AdminMonitoringDashboard = lazyWithRetry(() => import("@/pages/admin/AdminMonitoringDashboard"));
const HubtelSuccess = lazyWithRetry(() => import("@/pages/payment/Success"));
const HubtelCancelled = lazyWithRetry(() => import("@/pages/payment/Cancelled"));
const ApiDocsPage = lazyWithRetry(() => import("@/pages/ApiDocsPage"));
const ReferralsPage = lazyWithRetry(() => import("@/pages/ReferralsPage"));

// Loading fallback component - Skeleton loader
const PageLoader = () => {
  if (typeof window !== 'undefined' && window.location.pathname.startsWith('/admin')) {
    return <AdminSkeleton />;
  }
  return <DashboardSkeleton />;
};


const InitialRedirect = () => {
  return <Navigate to="/dashboard" replace />;
};

const RedirectToAuthWithReturn = () => {
  const location = useLocation();
  const target = `${location.pathname}${location.search || ''}`;
  if (isSafeRedirectPath(target)) {
    savePostAuthRedirect(target);
    return <Navigate to={`/auth?next=${encodeURIComponent(target)}`} replace />;
  }
  return <Navigate to="/auth" replace />;
};

const AuthenticatedAuthRedirect = () => {
  const location = useLocation();
  const params = new URLSearchParams(location.search);
  const nextParam = params.get('next');
  const savedRedirect = consumePostAuthRedirect();
  const destination = isSafeRedirectPath(nextParam)
    ? nextParam
    : savedRedirect || '/dashboard';
  return <Navigate to={destination} replace />;
};

const ConditionalWhatsAppButton = ({ user }) => {
  const location = useLocation();
  if (location.pathname === '/support') return null;
  return <WhatsAppButton user={user} />;
};

function App() {
  const identifiedUserId = useRef(null);
  const [user, setUser] = useState(() => {
    try {
      const cached = sessionStorage.getItem('boostup_cached_user_profile');
      return cached ? JSON.parse(cached) : null;
    } catch {
      return null;
    }
  });
  const [loading, setLoading] = useState(() => {
    try {
      return !sessionStorage.getItem('boostup_cached_user_profile');
    } catch {
      return true;
    }
  });

  useEffect(() => {
    // Pre-fetch payment settings as early as possible
    prefetchPaymentSettings();

    // Safety fallback timeout: ensure loading state resolves within 3.5s max
    const fallbackTimeout = setTimeout(() => {
      setLoading((prev) => {
        if (prev) {
          console.warn('[App] Auth resolution fallback timeout triggered');
          return false;
        }
        return false;
      });
    }, 3500);

    // Skip if Supabase is not configured
    if (!isConfigured) {
      console.warn("Supabase not configured, skipping auth setup");
      setLoading(false);
      clearTimeout(fallbackTimeout);
      return;
    }

    let deviceInitializedForToken = undefined;
    let loadedProfileUserId = null;

    // Listen for auth state changes
    // This listener handles INITIAL_SESSION, SIGNED_IN, SIGNED_OUT, etc.
    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange(async (event, session) => {
      // Handle password recovery event
      if (event === 'PASSWORD_RECOVERY') {
        try {
          sessionStorage.setItem('supabase_recovery_mode', 'true');
        } catch (e) {}
        if (window.location.pathname !== '/reset-password') {
          window.location.href = '/reset-password?type=recovery';
        }
        clearTimeout(fallbackTimeout);
        setLoading(false);
        return;
      }

      if (session?.user) {
        // Drop cached query data when a DIFFERENT account signs in on this
        // browser. Catalog queries are role-scoped and the persisted cache would
        // otherwise serve the previous account's catalog (and role) for minutes.
        try {
          const cacheOwner = localStorage.getItem(CACHE_OWNER_KEY);
          if (cacheOwner !== session.user.id) {
            queryClient.clear();
            localStorage.setItem(CACHE_OWNER_KEY, session.user.id);
          }
        } catch {}

        if (identifiedUserId.current && identifiedUserId.current !== session.user.id) {
          posthog?.reset?.();
          identifiedUserId.current = null;
        }

        if (identifiedUserId.current !== session.user.id) {
          const personProperties = {};
          if (session.user.email) personProperties.email = session.user.email;
          if (session.user.user_metadata?.name) personProperties.name = session.user.user_metadata.name;

          posthog?.identify?.(session.user.id, personProperties);
          identifiedUserId.current = session.user.id;
        }

        // Load user profile only when user changes or is explicitly updated (skip redundant DB hits on TOKEN_REFRESHED)
        if (loadedProfileUserId !== session.user.id || event === 'USER_UPDATED') {
          loadedProfileUserId = session.user.id;
          // Ensure loading is true if user is not yet populated (e.g. fresh login from /auth)
          // so protected routes like /dashboard don't redirect back to /auth before loadUserProfile finishes.
          setUser((currentUser) => {
            if (!currentUser || currentUser.id !== session.user.id) {
              setLoading(true);
            }
            return currentUser;
          });
          loadUserProfile(session.user.id, 0, session.user);
        } else {
          // Only clear loading if loadUserProfile has already populated user;
          // otherwise a rapid TOKEN_REFRESHED event right after SIGNED_IN would clear loading
          // while loadUserProfile is still in flight, bouncing /dashboard back to /auth!
          setUser((currentUser) => {
            if (currentUser && currentUser.id === session.user.id) {
              clearTimeout(fallbackTimeout);
              setLoading(false);
            }
            return currentUser;
          });
        }

        // Verify device session only when token changes (avoids duplicate calls on mount/token refresh)
        const tokenKey = session.user.id;
        if (deviceInitializedForToken !== tokenKey) {
          deviceInitializedForToken = tokenKey;
          initDeviceSession(session.access_token).then((deviceResult) => {
            if (deviceResult?.isBanned) {
              console.warn('[SECURITY] Device is restricted, signing out');
              supabase.auth.signOut();
              setUser(null);
            }
          }).catch(() => {});
        }
      } else {
        if (identifiedUserId.current) {
          posthog?.reset?.();
          identifiedUserId.current = null;
        }

        // Signed out: never let the next visitor read the previous account's data.
        try {
          if (localStorage.getItem(CACHE_OWNER_KEY)) {
            queryClient.clear();
            localStorage.removeItem(CACHE_OWNER_KEY);
          }
        } catch {}

        loadedProfileUserId = null;
        setUser(null);
        try {
          sessionStorage.removeItem('boostup_cached_user_profile');
        } catch {}
        clearTimeout(fallbackTimeout);
        setLoading(false);
        if (deviceInitializedForToken !== null) {
          deviceInitializedForToken = null;
          initDeviceSession().catch(() => {});
        }
      }
    });

    return () => {
      clearTimeout(fallbackTimeout);
      if (subscription) {
        console.log('Unsubscribing from auth listener');
        subscription.unsubscribe();
      }
    };
  }, []);

  const loadUserProfile = useCallback(async (userId, retryCount = 0, sessionUser = null) => {
    if (!userId) return;

    const handleTerminalFailure = async (failureError) => {
      if (isJwtAuthError(failureError)) {
        try {
          await supabase.auth.signOut();
        } catch {}
        setUser(null);
        try {
          sessionStorage.removeItem('boostup_cached_user_profile');
        } catch {}
        return;
      }

      if (sessionUser && sessionUser.id === userId) {
        const fallbackName = sessionUser.user_metadata?.full_name ||
                             sessionUser.user_metadata?.name ||
                             (sessionUser.email ? sessionUser.email.split('@')[0] : 'User');
        setUser((prev) => prev?.id === userId ? prev : {
          id: sessionUser.id,
          email: sessionUser.email,
          name: fallbackName,
          role: 'user',
          balance: 0.0,
          phone_number: sessionUser.user_metadata?.phone_number || null,
          _isFallback: true,
        });
      } else {
        setUser(null);
        try {
          sessionStorage.removeItem('boostup_cached_user_profile');
        } catch {}
      }
    };

    const scheduleRetry = async (failureError) => {
      let nextSessionUser = sessionUser;
      if (isJwtAuthError(failureError)) {
        try {
          const { data: refreshData } = await supabase.auth.refreshSession();
          nextSessionUser = refreshData?.session?.user || nextSessionUser;
        } catch {}
      }
      setTimeout(() => {
        loadUserProfile(userId, retryCount + 1, nextSessionUser);
      }, 500);
    };

    console.log(`[PROFILE] Loading profile for: ${userId} (attempt ${retryCount + 1})`);
    let isRetrying = false;
    try {
      const { data: profile, error } = await supabase
        .from("profiles")
        .select("id, name, email, role, balance, phone_number, created_at, updated_at")
        .eq("id", userId)
        .maybeSingle();

      if (error) {
        console.error("[PROFILE] Error loading profile:", error.message || error);
        if (retryCount < 2) {
          isRetrying = true;
          await scheduleRetry(error);
          return;
        }
        await handleTerminalFailure(error);
      } else if (profile) {
        console.log(`[PROFILE] Profile loaded successfully for ${profile.email} (Role: ${profile.role})`);
        setUser(profile);
        try {
          sessionStorage.setItem('boostup_cached_user_profile', JSON.stringify(profile));
          sessionStorage.setItem(
            `user_presence_profile_${userId}`,
            JSON.stringify({ name: profile.name || 'User', role: profile.role || 'user' })
          );
        } catch {
          // Ignore storage errors
        }
      } else if (retryCount < 3) {
        // Retry shortly in case trigger on auth.users is slightly delayed during OAuth or initial signup
        console.log(`[PROFILE] Profile not yet found, retrying in 600ms (attempt ${retryCount + 1})...`);
        isRetrying = true;
        setTimeout(() => {
          loadUserProfile(userId, retryCount + 1, sessionUser);
        }, 600);
        return;
      } else {
        console.warn("[PROFILE] No profile found for user ID after retries, attempting fallback creation...");
        try {
          const authUser = (sessionUser && sessionUser.id === userId)
            ? sessionUser
            : (await supabase.auth.getUser())?.data?.user;
          if (authUser && authUser.id === userId) {
            const userName = authUser.user_metadata?.full_name ||
                             authUser.user_metadata?.name ||
                             (authUser.email ? authUser.email.split('@')[0] : 'User');
            const { data: newProfile, error: insertError } = await supabase
              .from('profiles')
              .insert({
                id: authUser.id,
                email: authUser.email,
                name: userName,
                balance: 0.0,
                role: 'user',
              })
              .select('id, name, email, role, balance, phone_number, created_at, updated_at')
              .maybeSingle();

            if (!insertError && newProfile) {
              console.log("[PROFILE] Fallback profile created:", newProfile.email);
              setUser(newProfile);
              sessionStorage.setItem('boostup_cached_user_profile', JSON.stringify(newProfile));
              return;
            }
          }
        } catch (fbErr) {
          console.warn("[PROFILE] Fallback profile creation error:", fbErr);
        }

        setUser(null);
        try {
          sessionStorage.removeItem('boostup_cached_user_profile');
        } catch {}
      }
    } catch (error) {
      console.error("[PROFILE] Exception in loadUserProfile:", error);
      if (retryCount < 2) {
        isRetrying = true;
        await scheduleRetry(error);
        return;
      }
      await handleTerminalFailure(error);
    } finally {
      if (!isRetrying) {
        setLoading(false);
      }
    }
  }, []);

  const refreshUser = useCallback(async () => {
    const { data: { session } } = await supabase.auth.getSession();
    if (session?.user) {
      await loadUserProfile(session.user.id, 0, session.user);
    }
  }, [loadUserProfile]);

  const logout = useCallback(async (isManualOrEvent) => {
    console.log('[Auth] Logging out user and clearing cached state...');
    try {
      await supabase.auth.signOut();
    } catch (err) {
      console.warn('[Auth] SignOut error (ignored):', err);
    }
    setUser(null);
    try {
      sessionStorage.removeItem('boostup_cached_user_profile');
      queryClient.clear();
      localStorage.removeItem(CACHE_OWNER_KEY);
    } catch {}
  }, []);

  if (loading) {
    return <PageLoader />;
  }

  return (
    <HelmetProvider>
      <QueryClientProvider client={queryClient}>
        <TooltipProvider>
          <BrowserRouter>

            <div className="min-h-screen bg-background">
              <PostHogTracker />
              <MetaPixelTracker />
              <ReferralTracker />
              <UserPresenceTracker />
              {!isConfigured && <SupabaseSetup />}
              {process.env.NODE_ENV === 'development' && (
                <button
                  type="button"
                  onClick={() => posthog.captureException(new Error("PostHog source maps test"))}
                  className="fixed bottom-4 left-4 z-[100] rounded bg-red-600 px-4 py-2 font-semibold text-white shadow-lg hover:bg-red-700"
                >
                  Test PostHog Error Tracking
                </button>
              )}

              <Suspense fallback={<PageLoader />}>
                <Routes>
                  {/* Public Routes */}
                  <Route path="/" element={<InitialRedirect />} />
                  <Route path="/services" element={<ServicesPage user={user} onLogout={logout} />} />
                  <Route path="/api-docs" element={<ApiDocsPage user={user} onLogout={logout} />} />
                  <Route path="/account" element={<ApiDocsPage user={user} onLogout={logout} />} />
                  <Route path="/api" element={<ApiDocsPage user={user} onLogout={logout} />} />
                  <Route path="/pricing" element={<PricingPage />} />
                  <Route path="/about" element={<AboutPage />} />
                  <Route path="/terms" element={<TermsPage />} />
                  <Route path="/faq" element={<FAQPage />} />
                  <Route path="/blog" element={<BlogListPage />} />
                  <Route path="/blog/:id" element={<BlogPostPage />} />
                  <Route path="/guides/:id" element={<GuidePage />} />
                  <Route path="/s/:slug" element={<ServiceLandingPage />} />
                  <Route path="/p/:slug" element={<PlatformLandingPage />} />

                  <Route
                    path="/auth"
                    element={user ? <AuthenticatedAuthRedirect /> : <AuthPage />}
                  />
                  <Route path="/reset-password" element={<ResetPasswordPage />} />

                  {/* Protected Routes */}
                  <Route
                    path="/dashboard"
                    element={
                      user ? (
                        <Dashboard user={user} onLogout={logout} onUpdateUser={refreshUser} />
                      ) : (
                        <RedirectToAuthWithReturn />
                      )
                    }
                  />
                  <Route
                    path="/buy/package/:packageId"
                    element={
                      user ? (
                        <Dashboard user={user} onLogout={logout} onUpdateUser={refreshUser} />
                      ) : (
                        <RedirectToAuthWithReturn />
                      )
                    }
                  />
                  <Route
                    path="/buy/:serviceId"
                    element={
                      user ? (
                        <Dashboard user={user} onLogout={logout} onUpdateUser={refreshUser} />
                      ) : (
                        <RedirectToAuthWithReturn />
                      )
                    }
                  />
                  <Route
                    path="/orders"
                    element={
                      user ? (
                        <OrderHistory user={user} onLogout={logout} />
                      ) : (
                        <Navigate to="/auth" replace />
                      )
                    }
                  />
                  <Route
                    path="/transactions"
                    element={
                      user ? (
                        <TransactionsPage user={user} onLogout={logout} />
                      ) : (
                        <Navigate to="/auth" replace />
                      )
                    }
                  />
                  <Route
                    path="/support"
                    element={
                      user ? (
                        <SupportPage user={user} onLogout={logout} />
                      ) : (
                        <Navigate to="/auth" replace />
                      )
                    }
                  />
                  <Route
                    path="/reward"
                    element={<Navigate to="/dashboard" replace />}
                  />
                  <Route
                    path="/referrals"
                    element={
                      user ? (
                        <ReferralsPage user={user} onLogout={logout} />
                      ) : (
                        <Navigate to="/auth" replace />
                      )
                    }
                  />
                  <Route path="/payment/callback" element={<PaymentCallback onUpdateUser={refreshUser} />} />
                  <Route path="/payment/success" element={<HubtelSuccess onUpdateUser={refreshUser} />} />
                  <Route path="/payment/cancelled" element={<HubtelCancelled />} />


                  {/* Admin Routes */}
                  <Route
                    path="/admin/*"
                    element={
                      user?.role === 'admin' ? (
                        <AdminDashboard user={user} onLogout={logout} />
                      ) : user ? (
                        <Navigate to="/dashboard" replace />
                      ) : (
                        <Navigate to="/auth" replace />
                      )
                    }
                  />
                  <Route
                    path="/admin/dev"
                    element={
                      user?.role === 'admin' ? (
                        <DevDashboard user={user} onLogout={logout} />
                      ) : user ? (
                        <Navigate to="/dashboard" replace />
                      ) : (
                        <Navigate to="/auth" replace />
                      )
                    }
                  />
                  <Route
                    path="/admin/monitoring"
                    element={
                      user?.role === 'admin' ? (
                        <AdminMonitoringDashboard user={user} onLogout={logout} />
                      ) : user ? (
                        <Navigate to="/dashboard" replace />
                      ) : (
                        <Navigate to="/auth" replace />
                      )
                    }
                  />
                  <Route
                    path="/admin/system-monitor"
                    element={<Navigate to="/admin/monitoring" replace />}
                  />

                  {/* Catch-all route */}
                  <Route path="*" element={<Navigate to="/" replace />} />
                </Routes>
              </Suspense>
              <Toaster position="top-right" closeButton richColors />
              <ConditionalWhatsAppButton user={user} />
            </div>
            {process.env.REACT_APP_VERCEL_ANALYTICS_ENABLED === 'true' && (
              <>
                <SpeedInsights scriptSrc="https://va.vercel-scripts.com/v1/speed-insights/script.js" />
                <Analytics scriptSrc="https://va.vercel-scripts.com/v1/script.js" />
              </>
            )}
          </BrowserRouter>
        </TooltipProvider>
      </QueryClientProvider>
    </HelmetProvider>
  );
}

export default App;

// Register the service worker in production so returning visitors
// serve static assets from browser cache instead of hitting the CDN.
if (process.env.NODE_ENV === 'production') {
  serviceWorkerRegistration.register();
}
