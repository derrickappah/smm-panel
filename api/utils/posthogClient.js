import { PostHog } from 'posthog-node';

const projectToken = process.env.POSTHOG_PROJECT_TOKEN || process.env.POSTHOG_KEY;
const host = process.env.POSTHOG_HOST || 'https://us.i.posthog.com';

let posthogClient = null;

if (projectToken) {
  posthogClient = new PostHog(projectToken, {
    host,
    flushAt: 1,
    flushInterval: 0
  });
}

export default posthogClient;
