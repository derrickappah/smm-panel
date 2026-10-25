# PostHog Error Tracking

> ⚠️ **Needs your attention**
> - In Vercel project settings, add `POSTHOG_API_KEY` (a personal API key created with the “Source map upload” preset) for every deployment environment where uploads are wanted, at minimum Production and Preview.
> - In the same Vercel environments, add `POSTHOG_PROJECT_ID=686202` and `POSTHOG_HOST` with the project’s PostHog host so source-map uploads can run during deployment.
> - In Vercel runtime environments, add `POSTHOG_PROJECT_TOKEN` and `POSTHOG_HOST` so serverless exception capture is configured.

## What error tracking does now

Uncaught browser exceptions and unhandled promise rejections are captured by the existing browser PostHog setup, React errors are handled by the root `ErrorBoundary`, and Express/serverless exceptions are captured through PostHog’s exception autocapture and Express error handler. The serverless initialization now enables `enableExceptionAutocapture: true` in `api/utils/posthogClient.js`. The relevant frontend files are `frontend/src/lib/posthog.js`, `frontend/src/components/ErrorBoundary.jsx`, and `frontend/src/index.js`; the server files are `api/utils/posthogClient.js` and `backend/server.js`.

PostHog was already present in the application, and this run completed the exception-capture setup without adding a new SDK dependency. Runtime configuration uses `POSTHOG_PROJECT_TOKEN` and `POSTHOG_HOST` from the root `.env`.

## Source-map uploads

The existing source-map integration is wired in:

- `frontend/craco.config.js`
- `frontend/package.json`
- `frontend/.env`
- `vercel.json`

The exact production build command is:

```bash
npm run build
```

Run it from the repository root. Vercel runs the equivalent build from `frontend` through its configured build command. The production build is set up to upload source maps when `POSTHOG_API_KEY`, `POSTHOG_PROJECT_ID`, and `POSTHOG_HOST` are present where the build runs; uploaded maps are deleted from the deploy artifact afterward. Vercel supplies `VERCEL_GIT_REPO_SLUG` and `VERCEL_GIT_COMMIT_SHA`, which the uploader uses for release name and version when both are available.

The verification build ran `npm run build` from the repository root and passed with “The build folder is ready to be deployed.” JavaScript bundles were generated and no `.map` files remained in `frontend/build`, consistent with the credentialed uploader path and `deleteAfterUpload: true`. The retained verification output did not record an explicit release name or uploaded-file count, so those details are not available in this report. Non-fatal CRA dependency source-map warnings did not fail the build.

## What you still need to do

1. Create a personal API key with the “Source map upload” preset at https://us.posthog.com/settings/user-api-keys. This preset provides the error-tracking write scope required for source-map uploads.
2. In the Vercel project’s Settings → Environment Variables, add the key as `POSTHOG_API_KEY`, and add `POSTHOG_PROJECT_ID` with value `686202` plus `POSTHOG_HOST`. Scope them to each Vercel environment whose builds should upload maps, at minimum Production and Preview. Do not create `VERCEL_GIT_REPO_SLUG` or `VERCEL_GIT_COMMIT_SHA`; Vercel provides those automatically.
3. In the Vercel runtime environments, add `POSTHOG_PROJECT_TOKEN` and `POSTHOG_HOST` for serverless exception capture. The frontend runtime initializer can also use `REACT_APP_POSTHOG_KEY` and `REACT_APP_POSTHOG_HOST`; it currently has configured public fallbacks, so this is not a deployment blocker.
4. After the next deployment, trigger an error and verify that the resulting stack trace is readable. If source maps were not uploaded, confirm the three build variables are present in the Vercel environment that performed the build.

## How to verify in PostHog

Trigger any uncaught error, then open https://us.posthog.com/project/686202/error_tracking. Uploaded symbol sets appear at https://us.posthog.com/project/686202/error_tracking/configuration.

No release-linking step was wired in this run, so there is no separate release ID injected into the app. Local runs, tests, and pull-request builds remain unchanged with respect to release IDs.
