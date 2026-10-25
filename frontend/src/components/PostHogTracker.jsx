import { useEffect } from "react";
import { useLocation } from "react-router-dom";
import posthog from "@/lib/posthog";

export default function PostHogTracker() {
  const location = useLocation();

  useEffect(() => {
    if (typeof window !== "undefined" && posthog?.capture) {
      posthog.capture("$pageview", {
        $current_url: window.location.href,
        path: location.pathname + location.search
      });
    }
  }, [location.pathname, location.search]);

  return null;
}
