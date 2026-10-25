# PostHog error tracking

## What error tracking does now

The Express server now sends errors to PostHog through both `posthog-node` mechanisms:

- `enableExceptionAutocapture: true` captures uncaught Node.js exceptions and unhandled promise rejections.
- `setupExpressErrorHandler(posthog, app)` captures errors handled by Express, including request context and the final response status, before the existing safe 500 response handler runs.

The implementation is in `server.js`. The PostHog client is initialized from `POSTHOG_PROJECT_TOKEN` and `POSTHOG_HOST`; the configured values are stored in `.env`, and `.env.example` documents the required variables. The SDK dependency is installed in `package.json` and locked in `package-lock.json`.

This project did not have PostHog before this setup; the Node SDK is now installed and initialized in the long-running Express server started by `npm start`.

## Build and verification

There is no production build script in this project, and source-map upload or release linking was not wired. The build command was therefore left untouched. No build or live event-delivery test was run: the project has no build/typecheck script, and the available validation could not execute `node --check server.js` in the wizard shell.

## How to verify

Trigger an error in the running application, then inspect:

- Errors: https://us.posthog.com/project/686202/error_tracking
- Uploaded symbol sets: https://us.posthog.com/project/686202/error_tracking/configuration

Because source-map upload and release linking were not configured, errors will be available with the runtime information the server provides, but there is no uploaded release symbol set or release ID to verify.
