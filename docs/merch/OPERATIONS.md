# Apparel setup and operations

Nothing in this change runs a live migration, takes a payment, confirms a manufacturing order, sends a real customer email or deploys production.

## Local review

Use the repository's Node 22 runtime (see .nvmrc). Install from the lockfile if needed, then run npm run db:generate. For storefront-only review, start with MERCH_DEMO_MODE=true and MERCH_CATALOG_ENABLED=false. Demo assets have explicit preview labels and cannot obtain a checkout quote. The actual .env is not modified by this implementation.

Validation commands:

- npm run lint
- npm test
- npm run typecheck
- npm run build

For an isolated production build during local review, set LIPS_BUILD_DIR=.next-release, MERCH_DEMO_MODE=true, MERCH_CATALOG_ENABLED=false and MERCH_CHECKOUT_ENABLED=false. No database is required for preview pages. Connected admin and order functions need the approved schema and provider configuration.

For the opt-in database test, use an empty disposable database named exactly lips_merch_test, apply the migrations to that database, then run npm test with MERCH_TEST_DATABASE_URL set to its connection URL. The test refuses the application's DATABASE_URL and removes its own fixture rows. Without MERCH_TEST_DATABASE_URL, this one integration test is skipped. See VERIFICATION.md for the completed local run.

## Database and provider setup

1. Inspect the apparel migrations, including `20261209000000_add_merch_returns`. The latest adds a reviewed return case and four nullable cancellation/refund recovery fields; existing order values are retained. They do not alter ticket tables or seed saleable sample products. Existing installations also need the BIGINT migration: real Printful Sync Variant IDs exceed the 32-bit integer limit. Regenerate Prisma Client and restart the app after applying migrations. Do not run the new client against a database missing the new columns.
2. Create and verify a restorable database backup using the existing backup procedure. Apply the migration to a disposable development/staging PostgreSQL database first. Regenerate Prisma Client and inspect migration status.
3. **Obtain explicit owner approval before applying production migrations.** Once approved, use the existing npm run db:deploy procedure against the intended database. Never run migrate dev or db push against production.
4. Create a Printful Manual/API Store and configure its store currency to CAD. Prepare actual product artwork and Sync Products in Printful. Use a server-only private token with sync_products/read and orders permissions; add webhooks permissions only if configuring webhooks through the API.
5. Fill the new variables in .env.example in the deployment secret store. Use three independent random secrets of at least 32 characters for tracking, Printful callbacks and the worker. Keep MERCH_CATALOG_ENABLED=false until the migration exists.
6. Enable the catalog, import through /admin/products and review every variation. Imported products are unpublished; variants are inactive. Set independently chosen CAD retail prices, collection, category, description, material/fit, care, preview/model images, ordering and publication.

Both bulk import and individual resync retain saved LIPS product information, images, retail prices, publication settings and variant sale selections. Printful mappings, size/color details, reference costs and availability are refreshed. Missing products or variants become unavailable without clearing their sale selections; when the same Printful IDs return, availability is restored according to Printful and the product's sales-stop setting. New variants remain inactive until reviewed and enabled.

## Checkout release gates

Configure MERCH_SHIPPING_COUNTRIES (default CA), a verified email sender, MERCH_ADMIN_EMAIL, and MERCH_TAX_MODE. The seller must confirm Stripe Tax registrations before choosing automatic. Choose none only when the seller intentionally approves no sales tax collection. Review and set MERCH_SHIPPING_POLICY and MERCH_RETURNS_POLICY, then MERCH_POLICIES_CONFIRMED=true.

MERCH_CHECKOUT_ENABLED=true allows configured test checkout with sk_test credentials. MERCH_DEMO_MODE must be false and products must exist in the database. When using sk_live credentials, production runtime and MERCH_LIVE_PAYMENTS=true are also required.

After accepting orders, leave MERCH_CATALOG_ENABLED=true so refund events, order administration and recovery remain available. Use MERCH_CHECKOUT_ENABLED=false to stop new purchases.

Manufacturing has independent gates: production runtime, a verified **live-mode** successful Stripe payment, MERCH_LIVE_FULFILLMENT=true and PRINTFUL_AUTO_CONFIRM=true. With the fulfillment flag off, the worker holds the job without contacting Printful to create an order. With live fulfillment on and auto-confirm off, it can create only a draft and holds it for review. Historical Stripe test payments remain held even if the flags are later enabled.

The worker requires a confirmed CAD Stripe processing fee before production. The complete manufacturing cost must fit both the immutable quote ceiling (plus MERCH_MAX_COST_INCREASE_CENTS, default 0) and the amount paid less customer tax and Stripe fees. Unknown currency, unavailable variants, mismatched order contents and unexpected costs stop manufacturing.

**Explicit owner approval is required before enabling live payments, enabling manufacturing, placing a test/live production order or deploying.** Review a physical sample and all product representations first.

## Netlify secret scanning and non-secret settings

`MERCH_TAX_MODE` is a non-secret setting whose allowed values are `automatic` and `none`. The quote response intentionally includes this mode so the storefront can explain whether tax is calculated at Stripe Checkout. If Netlify treats this variable as a secret, its value `automatic` also matches ordinary source text such as "automatically" and "automatic refund", as well as generated dependency files. These matches do not require rewriting the storefront or removing the tax-mode documentation.

`MICROCMS_EVENTS_ENDPOINT` is also non-secret: it identifies the microCMS list API and defaults to `events` in `lib/events/get-event.ts`. The separate `MICROCMS_API_KEY` authorizes access and remains secret. If the endpoint variable is marked secret, `events` matches ordinary identifiers, routes, documentation and dependency filenames. A deploy log with matches in `TICKETING.md`, the Prisma query in `app/admin/check-in/page.tsx`, and filenames such as `pointer-****.js` strongly suggests this false positive; check the scanner's reported environment-variable name to confirm it. These locations do not contain hardcoded credentials that need to be replaced with environment references.

`MICROCMS_SERVICE_DOMAIN` identifies the microCMS service, and `MICROCMS_ARTISTS_ENDPOINT` identifies the artists list API (default `artists`). Both select API locations; authentication still requires `MICROCMS_API_KEY`. `MERCH_ADMIN_EMAIL` is the recipient address for apparel error notifications, not an authentication credential. These three settings are also excluded from scanning. Their values remain out of plugin logs.

The repository's `netlify.toml` loads the local `netlify/plugins/merch-tax-scan` build plugin. Its `onPreBuild` hook appends only these five keys to the resolved `SECRETS_SCAN_OMIT_KEYS` list: `MERCH_TAX_MODE`, `MICROCMS_EVENTS_ENDPOINT`, `MICROCMS_SERVICE_DOMAIN`, `MICROCMS_ARTISTS_ENDPOINT`, and `MERCH_ADMIN_EMAIL`. It preserves existing entries, including lists whose values are masked in the Netlify UI. It changes the Netlify build configuration consumed by the scanner; setting a variable only inside an npm command or a local `.env` file would not update that configuration. The plugin does not change tax behavior, payment or manufacturing gates, scanning enablement, or path exclusions, and it does not log the existing list or other environment values.

For a deploy log reporting `Secret env var "MERCH_TAX_MODE"'s value detected` or the equivalent for any of the other four keys:

1. Deploy a revision that includes `netlify.toml` and both files in `netlify/plugins/merch-tax-scan`. Netlify must build this repository root or discover this configuration through its configured base/package directory.
2. Before `npm run build`, confirm the log contains `[merch-tax-scan] Non-secret configuration keys excluded; existing omit keys and scan settings preserved.` If this line is absent, check the deployed revision and configuration-file location before retrying.
3. After the build, confirm the scanner no longer reports these five keys. The scanner's own omit-key log may remain masked. Review any other reported key separately.

For manual configuration without the plugin, open **Project configuration > Environment variables** and append `MERCH_TAX_MODE,MICROCMS_EVENTS_ENDPOINT,MICROCMS_SERVICE_DOMAIN,MICROCMS_ARTISTS_ENDPOINT,MERCH_ADMIN_EMAIL` to the existing comma-separated `SECRETS_SCAN_OMIT_KEYS` value, preserving existing entries. Include the **Builds** scope and the deploy context that failed. Enter the variable names, not their values. If the list is masked, the plugin avoids having to replace it with a new static list.

Keep secret scanning enabled and keep credentials such as Stripe keys, database credentials and webhook secrets out of the omit list. Future non-secret configuration variables should not be marked **Contains secret values**. An already-secret variable does not need to be deleted or recreated for this fix. Do not add a fixed `SECRETS_SCAN_OMIT_KEYS` value to `[build.environment]`: it would replace the UI's existing list rather than append to it.

References: [Netlify secret scanning configuration](https://docs.netlify.com/build/environment-variables/secrets-controller/#configure-secret-scanning), [local build plugins and configuration changes](https://docs.netlify.com/extend/develop-and-share/develop-build-plugins/).

## Webhooks and scheduled worker

Keep the existing Stripe destination /api/stripe/webhook and signing secret. Subscribe to checkout.session.completed, checkout.session.async_payment_succeeded, checkout.session.async_payment_failed, checkout.session.expired, charge.refunded, refund.created, refund.updated and refund.failed. Preserve all existing ticket subscriptions. A raw body and valid stripe-signature are required.

Configure Printful callbacks to the HTTPS origin plus /api/printful/webhook?secret=YOUR_RANDOM_SECRET. Subscribe at least to package_shipped, package_returned, order_failed, order_canceled, order_updated, order_put_hold and order_remove_hold where supported by the store. Check the supported event names in the Printful account. Do not overwrite an existing store webhook without checking its purpose; v1 supports one URL per store.

Disable or redact callback URL query strings in hosting/access logs so the secret is not exposed. Never record webhook bodies, authorization headers, delivery addresses or guest tracking tokens in logs.

Set an external scheduler to GET or POST /api/merch/jobs every minute with Authorization: Bearer MERCH_JOB_SECRET. The route also accepts a separately configured CRON_SECRET, for hosts such as Vercel that supply that header automatically. Protect either secret with at least 32 random characters. Check the host's plan supports the requested cadence and maxDuration=300. No hosted scheduler is created automatically.

Stripe and Printful callbacks now schedule an immediate worker wake-up after the response. A verified Checkout return also recovers delayed payment notifications through the same payment checks and database transaction. The database jobs/outbox remain the durable source of work: request-process interruption is recovered by the scheduled worker, not by relying on the browser staying open. Verify one actual scheduled request and its HTTP 200 response before opening live checkout.

For a host with a process supervisor, `npm run merch:worker` runs the authenticated worker every minute without overlapping requests. Load the deployment environment before starting it, for example `node --env-file=.env.production.local scripts/run-merch-worker.mjs`. `--once` performs a single batch and exits nonzero on failure. Configure process restart and failure monitoring; starting a terminal command alone is not a durable production service. Monitor oldest READY/CANCEL_READY work, FAILED/HELD/CANCEL_REVIEW jobs, pending return refunds, outbox REVIEW records and callback failures.

## Recovery

- Open /admin/merch-orders for fulfillment errors, pending jobs, shipments and apparel reporting. Open an order for snapshots and provider IDs.
- When Printful creation/confirmation times out, do not create a new manual order. Retry the existing job; it looks up the stable external_id first. Check Printful if a response is ambiguous.
- HELD test orders cannot be released into manufacturing. HELD live drafts can be retried after approved production settings are enabled.
- Fix a provider/configuration error, then use the authenticated manual retry control. A running lease cannot be claimed by another worker. Automatic retries use bounded exponential delays and stop after eight attempts.
- Use Printful refresh to reconcile an order with authoritative API data. Shipments are upserted by provider shipment ID and generate deduplicated notifications.
- To cancel and refund the remaining paid amount, type the displayed confirmation phrase in the order. The cancellation intent and job commit together. An active worker observes the request at its next fence; cancellation resumes after its lease releases. Printful draft/pending orders are cancelled and their identity verified before any Stripe refund. Missing expected orders and orders already in review/production require operator review. Never interpret an accepted request as a completed refund.
- Cancellation retries inspect Stripe's complete refund history, wait for pending refunds and retain the original request amount/idempotency key. Unknown outcomes older than 23 hours stop in CANCEL_REVIEW; inspect Stripe before any manual replacement refund. A stale final-attempt job is surfaced for review instead of remaining RUNNING indefinitely.
- Stripe refund creation is a request. Only authoritative succeeded refunds change refunded amounts. Pending/failed refunds stop unsubmitted fulfillment and notify an administrator. A full refund initiated directly in Stripe also queues durable remote cancellation, without requesting another refund. Partial external refunds require review rather than automatically refunding the rest. A reviewed shipped return refund does not attempt to cancel completed production.
- Emails use a durable outbox, stable Resend idempotency keys and persisted message content. Uncertain deliveries older than 23 hours enter REVIEW. Check Resend history before typing RESEND; the provider's idempotency window is finite and duplicates are possible after it expires.
- Fees can be unavailable at the first paid webhook. The fulfillment worker retrieves the payment and balance transaction again before manufacturing.
- If a print file, placement or production option changes after a quote, checkout/confirmation stops. Review the real Printful draft against the approved artwork rather than bypassing this guard. Provider normalization can also cause a mismatch and must be verified with actual store products during staging.

## Returns

Use the return section in `/admin/merch-orders/{id}` for shipped orders. Record the customer's request and the seller's policy/quality review, explicitly approve the amount, and either record receipt of the returned goods or explicitly waive physical return. The refund button requires typing the order-specific confirmation phrase. Recording a carrier return does not approve a customer's refund.

Printful `package_returned` callbacks are checked against the re-fetched order and its shipment IDs, then open a review case and alert the administrator. Callback reasons remain unverified hints requiring review. Repeated callbacks are deduplicated by order/shipment, including changed retry counters. Additional returned shipments are retained in the case notes.

Return refunds persist their approved amount and request identity before contacting Stripe. The worker resumes an already approved interrupted request, polls pending refunds, and recovers the order ledger if the Stripe webhook is delayed. Provider-confirmed refunds remain `REFUND_CONFIRMED` until order/notification reconciliation finishes, then become `REFUNDED`. Failed, mismatched or ambiguous old requests enter REVIEW and require checking provider history.

One durable return case is supported per order, with an approved partial or full refund. Further returns after a completed case, exchanges/reprints, physical return labels and Printful claims require operator coordination. This implementation does not invent return eligibility or automatically create replacement production orders.

## Purchase completion

The bag saves the quote's item identities and quantities before redirecting to Stripe. Only an authenticated server-confirmed PAID order settles that snapshot; failed/cancelled/pending checkouts preserve it. Settlement is persisted with the bag, so reloads and old completion links cannot clear subsequent additions. New quantities, other products and removed/re-added lines are preserved.

For an explicit provider sandbox check, set `MERCH_STRIPE_SANDBOX_TEST=1`, `MERCH_STRIPE_TEST_KEY=sk_test_...` and the dedicated `MERCH_TEST_DATABASE_URL`, then run `node --test scripts/tests/merch-stripe-sandbox.cjs`. It creates one real Stripe TEST payment and TEST refunds, with no Printful mutations or email delivery. Never supply a live key. Run the complete database suite with `--test-concurrency=1` because reporting assertions inspect the dedicated database as a whole.

## Approval checklist

- [ ] Disposable PostgreSQL migration/constraints and concurrent-worker tests pass.
- [ ] Printful token/store scopes, CAD costs, genuine products, sizes and mockups verified.
- [ ] Stripe test purchase, delayed/duplicate webhooks, declined/unpaid sessions, shipping changes and promotion restrictions verified.
- [ ] Pending/failed/full/partial refunds and cancellation races checked in test mode.
- [ ] Resend sender, all customer notifications and administrator alerts verified with owned test addresses.
- [ ] Scheduler authenticated and job/outbox alerts configured.
- [ ] Seller confirms tax registration, destination list, shipping promises, return terms and privacy disclosures.
- [ ] Physical sample quality and product photos approved.
- [ ] Backup restored successfully; production migration and deployment explicitly approved.
- [ ] Live payments and manufacturing individually approved and gates intentionally enabled.
