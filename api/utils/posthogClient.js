import { PostHog } from 'posthog-node';

const projectToken = process.env.POSTHOG_PROJECT_TOKEN || process.env.POSTHOG_KEY;
const host = process.env.POSTHOG_HOST;

let posthogClient = null;

if (!projectToken || !host) {
  if (process.env.NODE_ENV !== 'production' && process.env.VERCEL_ENV !== 'production') {
    const missingPostHogVariable = projectToken ? 'POSTHOG_HOST' : 'POSTHOG_PROJECT_TOKEN';
    throw new Error(`${missingPostHogVariable} variable required by PostHog is missing or un-configured, this causes events to be silently missed. This error stops appearing once ${missingPostHogVariable} is configured`);
  }
} else {
  posthogClient = new PostHog(projectToken, {
    host,
    flushAt: 1,
    flushInterval: 0,
    enableExceptionAutocapture: true
  });
}

export default posthogClient;
