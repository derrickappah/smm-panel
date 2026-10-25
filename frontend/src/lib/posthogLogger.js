import posthog from '@/lib/posthog';

const posthogLogger = {
  info(message, attributes) {
    posthog?.logger?.info?.(message, attributes);
  }
};

export default posthogLogger;
