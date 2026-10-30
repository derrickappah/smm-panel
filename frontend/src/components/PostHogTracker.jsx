import { useEffect, useRef } from "react";
import { useLocation } from "react-router-dom";
import posthog, { triggerHighValueRecording } from "@/lib/posthog";

const HIGH_VALUE_ROUTES = [
  "/dashboard",
  "/auth",
  "/order",
  "/order-history",
  "/payment-callback",
  "/reward",
  "/referrals",
  "/support",
  "/admin"
];

// 25% sampling for non-high-value browsing sessions (consistent per session)
function shouldSampleGeneralSession() {
  if (typeof window === "undefined") return false;
  try {
    const cached = sessionStorage.getItem("ph_replay_sample_25");
    if (cached !== null) return cached === "true";
    const isSampled = Math.random() < 0.25;
    sessionStorage.setItem("ph_replay_sample_25", String(isSampled));
    return isSampled;
  } catch {
    return Math.random() < 0.25;
  }
}

export default function PostHogTracker() {
  const location = useLocation();
  const sessionStartTime = useRef(Date.now());

  useEffect(() => {
    if (typeof window === "undefined" || !posthog?.capture) return;

    // 1. Capture Pageview
    posthog.capture("$pageview", {
      $current_url: window.location.href,
      path: location.pathname + location.search
    });

    // 2. High-value route trigger
    const isHighValueRoute = HIGH_VALUE_ROUTES.some((route) =>
      location.pathname.startsWith(route)
    );

    if (isHighValueRoute) {
      triggerHighValueRecording(`route_${location.pathname}`);
    } else if (shouldSampleGeneralSession()) {
      triggerHighValueRecording("sampled_general_session_25");
    }
  }, [location.pathname, location.search]);

  // Error-triggered replay: record 100% of sessions where errors or unhandled rejections happen
  useEffect(() => {
    // Trigger once per page load: a burst of errors must not call startSessionRecording again and again
    let errorRecordingTriggered = false;

    const handleError = (event) => {
      if (errorRecordingTriggered) return;
      errorRecordingTriggered = true;
      triggerHighValueRecording(`error_${event?.message || "unhandled_error"}`);
    };

    const handleRejection = (event) => {
      if (errorRecordingTriggered) return;
      errorRecordingTriggered = true;
      triggerHighValueRecording(
        `rejection_${event?.reason?.message || event?.reason || "unhandled_rejection"}`
      );
    };

    // Filter sessions shorter than 4 seconds on immediate bounce
    const handleBeforeUnload = () => {
      const durationMs = Date.now() - sessionStartTime.current;
      if (durationMs < 4000 && posthog?.sessionRecordingStarted?.()) {
        try {
          posthog.stopSessionRecording?.();
        } catch {}
      }
    };

    window.addEventListener("error", handleError);
    window.addEventListener("unhandledrejection", handleRejection);
    window.addEventListener("beforeunload", handleBeforeUnload);

    return () => {
      window.removeEventListener("error", handleError);
      window.removeEventListener("unhandledrejection", handleRejection);
      window.removeEventListener("beforeunload", handleBeforeUnload);
    };
  }, []);

  return null;
}
