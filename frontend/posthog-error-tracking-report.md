# PostHog error tracking

> ⚠️ **Needs your attention**
> - In Vercel Settings → Environment Variables, add `POSTHOG_API_KEY` as a Sensitive Production value, plus `POSTHOG_PROJECT_ID` and `POSTHOG_HOST`; also add them to Preview if preview builds should upload source maps.
> - Keep the Vercel project Git-connected and expose its provider Git metadata so release identity can be resolved during builds.

## What you still need to do

1. In the Vercel project, open **Settings → Environment Variables**.
2. Add `POSTHOG_API_KEY` as a Sensitive variable for **Production**. Add `POSTHOG_PROJECT_ID` and `POSTHOG_HOST` for **Production** as well. Use the established PostHog project credentials; do not put the personal API key in source control. Add the same variables for **Preview** only if preview deployments should upload source maps.
3. Keep the Vercel project connected to its Git repository and ensure Vercel's Git environment variables are available during the build, so the uploader can resolve release identity from commit metadata.
4. After the next production deployment, verify the result at https://us.posthog.com/project/686202/error_tracking and view uploaded symbol sets at https://us.posthog.com/project/686202/error_tracking/configuration.

## What is wired now

Uncaught browser errors reach PostHog through the existing `posthog-js` initialization in `src/lib/posthog.js`, with `capture_exceptions.capture_unhandled_errors: true` and `capture_unhandled_rejections: true`. React render errors are forwarded by the SDK-supported handler in `src/components/ErrorBoundary.jsx`, and the app-wide boundary is mounted by `src/index.js`. No duplicate global listeners or additional boundary were added.

The project already had PostHog initialized; this work did not need to install or initialize the runtime SDK. The static CRA app has no server runtime requiring `posthog-node`.

Source-map upload is wired in `craco.config.js` using the PostHog Webpack plugin. The supporting dependency/config changes are in `package.json` and `yarn.lock`; credentials are documented in `.env.example` and stored locally in `.env`. The exact production command is:

```text
yarn build
```

Every production build is configured to upload source maps when `POSTHOG_API_KEY`, `POSTHOG_PROJECT_ID`, and `POSTHOG_HOST` are available in the build environment. Vercel still needs those variables configured before its builds can upload. Uploaded maps are removed from the deployable artifact.

## Verification

The verification task ran `yarn install` and then `yarn build`; the build passed in 58.80 seconds. It injected release `01a17164-1b6d-0000-92b1-968fcc748c5b` and PostHog chunk metadata into the output, produced 74 JavaScript artifacts, and left no `.map` files in `build/static/js`, consistent with post-upload cleanup. The exact uploader summary/file count was not visible in the retained build-log excerpt, so no unseen upload count is claimed. Known non-fatal dependency source-map warnings remained.

CI/deploy wiring was not added because this project contains only `vercel.json` and no local CI or container layer to patch. Vercel's production build runs the existing `craco build` command directly. The deploy path must expose the three upload variables in Vercel and preserve its Git metadata; no runtime release-ID injection was wired for this static app, and local runs, tests, and pull-request builds remain unchanged.

To verify end to end, trigger an error and inspect https://us.posthog.com/project/686202/error_tracking. After the next production deployment, confirm that the uploaded symbol set appears at https://us.posthog.com/project/686202/error_tracking/configuration and that errors are symbolicated. Because release linking was not separately wired, the report does not claim release IDs are attached to runtime exceptions.
