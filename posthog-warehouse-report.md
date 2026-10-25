# PostHog Warehouse Setup Report

Created 0 of 6 detected sources in PostHog. Two consecutive credential prompts were cancelled, so all six sources need browser setup.

## Changes made

- No warehouse sources were created in PostHog during this run.
- Cloudflare and Paystack credential entry was declined. Per the setup workflow, the remaining in-CLI sources were converted to browser handoffs.
- No application code or environment configuration was changed.

## Files modified

- `posthog-warehouse-report.md` — updated with this run's outcome and browser setup links.

## Manual steps

Complete each source in PostHog:

- [Cloudflare setup](https://us.i.posthog.com/project/686202/data-warehouse/new-source?kind=Cloudflare&utm_source=wizard&utm_campaign=warehouse-source) — provide a read-capable Cloudflare API token.
- [Google Analytics setup](https://us.i.posthog.com/project/686202/data-warehouse/new-source?kind=GoogleAnalytics&utm_source=wizard&utm_campaign=warehouse-source) — complete OAuth authorization.
- [Paystack setup](https://us.i.posthog.com/project/686202/data-warehouse/new-source?kind=Paystack&utm_source=wizard&utm_campaign=warehouse-source) — provide the Paystack secret API key.
- [Supabase setup](https://us.i.posthog.com/project/686202/data-warehouse/new-source?kind=Supabase&utm_source=wizard&utm_campaign=warehouse-source) — use the Session pooler connection and Supabase database password, not an account password or an `anon`/`service_role` key.
- [Upstash setup](https://us.i.posthog.com/project/686202/data-warehouse/new-source?kind=Upstash&utm_source=wizard&utm_campaign=warehouse-source).
- [Vercel setup](https://us.i.posthog.com/project/686202/data-warehouse/new-source?kind=Vercel&utm_source=wizard&utm_campaign=warehouse-source).

After connecting each source, select the tables and sync methods you want, then confirm that the initial sync finishes. See the [PostHog data warehouse sources documentation](https://posthog.com/docs/data-warehouse/sources).
