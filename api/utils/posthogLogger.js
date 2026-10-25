import { logs } from '@opentelemetry/api-logs';
import { OTLPLogExporter } from '@opentelemetry/exporter-logs-otlp-http';
import { resourceFromAttributes } from '@opentelemetry/resources';
import { BatchLogRecordProcessor } from '@opentelemetry/sdk-logs';
import { NodeSDK } from '@opentelemetry/sdk-node';

const projectToken = process.env.POSTHOG_PROJECT_TOKEN;
const posthogHost = process.env.POSTHOG_HOST;
const isDevelopment = process.env.NODE_ENV === 'development' || process.env.VERCEL_ENV === 'development';

if (!projectToken && isDevelopment) {
  console.error('POSTHOG_PROJECT_TOKEN variable required by PostHog is missing or un-configured, this causes events to be silently missed. This error stops appearing once POSTHOG_PROJECT_TOKEN is configured');
}

if (!posthogHost && isDevelopment) {
  console.error('POSTHOG_HOST variable required by PostHog is missing or un-configured, this causes events to be silently missed. This error stops appearing once POSTHOG_HOST is configured');
}

if (projectToken && posthogHost) {
  const exporter = new OTLPLogExporter({
    url: new URL('/i/v1/logs', posthogHost).toString(),
    headers: { Authorization: `Bearer ${projectToken}` }
  });
  const sdk = new NodeSDK({
    resource: resourceFromAttributes({
      'service.name': 'boostup-gh-api',
      'deployment.environment': process.env.VERCEL_ENV || process.env.NODE_ENV || 'production'
    }),
    logRecordProcessors: [new BatchLogRecordProcessor(exporter)]
  });

  sdk.start();
}

const logger = logs.getLogger('boostup-gh-posthog');

const posthogLogger = {
  info(body, attributes = {}) {
    logger.emit({ severityText: 'info', body, attributes });
  },

  error(body, attributes = {}) {
    logger.emit({ severityText: 'error', body, attributes });
  }
};

export default posthogLogger;
