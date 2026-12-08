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

1. Inspect prisma/migrations/20261207000000_add_apparel/migration.sql, 20261207010000_snapshot_printful_configuration/migration.sql and 20261208000000_widen_printful_sync_variant_ids/migration.sql. They create only apparel tables/enums/constraints, two collections and an artwork configuration snapshot column, then widen the two Sync Variant ID columns to BIGINT. They do not alter ticket tables or seed saleable sample products. Existing installations also need the widening migration: real Printful Sync Variant IDs exceed the 32-bit integer limit. Regenerate Prisma Client and restart the app after applying it.
2. Create and verify a restorable database backup using the existing backup procedure. Apply the migration to a disposable development/staging PostgreSQL database first. Regenerate Prisma Client and inspect migration status.
3. **Obtain explicit owner approval before applying production migrations.** Once approved, use the existing npm run db:deploy procedure against the intended database. Never run migrate dev or db push against production.
4. Create a Printful Manual/API Store and configure its store currency to CAD. Prepare actual product artwork and Sync Products in Printful. Use a server-only private token with sync_products/read and orders permissions; add webhooks permissions only if configuring webhooks through the API.
5. Fill the new variables in .env.example in the deployment secret store. Use three independent random secrets of at least 32 characters for tracking, Printful callbacks and the worker. Keep MERCH_CATALOG_ENABLED=false until the migration exists.
6. Enable the catalog, import through /admin/products and review every variation. Imported products are unpublished; variants are inactive. Set independently chosen CAD retail prices, collection, category, description, material/fit, care, preview/model images, ordering and publication.

## Checkout release gates

Configure MERCH_SHIPPING_COUNTRIES (default CA), a verified email sender, MERCH_ADMIN_EMAIL, and MERCH_TAX_MODE. The seller must confirm Stripe Tax registrations before choosing automatic. Choose none only when the seller intentionally approves no sales tax collection. Review and set MERCH_SHIPPING_POLICY and MERCH_RETURNS_POLICY, then MERCH_POLICIES_CONFIRMED=true.

MERCH_CHECKOUT_ENABLED=true allows configured test checkout with sk_test credentials. MERCH_DEMO_MODE must be false and products must exist in the database. When using sk_live credentials, production runtime and MERCH_LIVE_PAYMENTS=true are also required.

After accepting orders, leave MERCH_CATALOG_ENABLED=true so refund events, order administration and recovery remain available. Use MERCH_CHECKOUT_ENABLED=false to stop new purchases.

Manufacturing has independent gates: production runtime, a verified **live-mode** successful Stripe payment, MERCH_LIVE_FULFILLMENT=true and PRINTFUL_AUTO_CONFIRM=true. With the fulfillment flag off, the worker holds the job without contacting Printful to create an order. With live fulfillment on and auto-confirm off, it can create only a draft and holds it for review. Historical Stripe test payments remain held even if the flags are later enabled.

The worker requires a confirmed CAD Stripe processing fee before production. The complete manufacturing cost must fit both the immutable quote ceiling (plus MERCH_MAX_COST_INCREASE_CENTS, default 0) and the amount paid less customer tax and Stripe fees. Unknown currency, unavailable variants, mismatched order contents and unexpected costs stop manufacturing.

**Explicit owner approval is required before enabling live payments, enabling manufacturing, placing a test/live production order or deploying.** Review a physical sample and all product representations first.

## Webhooks and scheduled worker

Keep the existing Stripe destination /api/stripe/webhook and signing secret. Subscribe to checkout.session.completed, checkout.session.async_payment_succeeded, checkout.session.async_payment_failed, checkout.session.expired, charge.refunded, refund.created, refund.updated and refund.failed. Preserve all existing ticket subscriptions. A raw body and valid stripe-signature are required.

Configure Printful callbacks to the HTTPS origin plus /api/printful/webhook?secret=YOUR_RANDOM_SECRET. Subscribe at least to package_shipped, package_returned, order_failed, order_canceled, order_updated, order_put_hold and order_remove_hold where supported by the store. Check the supported event names in the Printful account. Do not overwrite an existing store webhook without checking its purpose; v1 supports one URL per store.

Disable or redact callback URL query strings in hosting/access logs so the secret is not exposed. Never record webhook bodies, authorization headers, delivery addresses or guest tracking tokens in logs.

Set an external scheduler to POST /api/merch/jobs every minute with Authorization: Bearer MERCH_JOB_SECRET. No scheduler is created automatically. Jobs are durable; delivery of a Stripe webhook only commits paid state plus a job/outbox item. The host must support the route's maxDuration=300 or use a compatible worker host. Monitor oldest READY job, FAILED/HELD jobs, outbox REVIEW records and callback failures.

## Recovery

- Open /admin/merch-orders for fulfillment errors, pending jobs, shipments and apparel reporting. Open an order for snapshots and provider IDs.
- When Printful creation/confirmation times out, do not create a new manual order. Retry the existing job; it looks up the stable external_id first. Check Printful if a response is ambiguous.
- HELD test orders cannot be released into manufacturing. HELD live drafts can be retried after approved production settings are enabled.
- Fix a provider/configuration error, then use the authenticated manual retry control. A running lease cannot be claimed by another worker. Automatic retries use bounded exponential delays and stop after eight attempts.
- Use Printful refresh to reconcile an order with authoritative API data. Shipments are upserted by provider shipment ID and generate deduplicated notifications.
- To cancel and fully refund, type the displayed confirmation phrase in the order. This saves a cancellation request before doing remote work. A current worker blocks the refund; retry after it stops. Draft orders are cancelled remotely first. Orders already submitted/in production require direct Printful cancellation and reconciliation before proceeding.
- Stripe refund creation is a request. Only authoritative succeeded refunds change refunded amounts. Pending/failed refunds stop unsubmitted fulfillment and notify an administrator. Refunds issued directly in Stripe can require manual Printful cancellation; the system flags this for review.
- Emails use a durable outbox, stable Resend idempotency keys and persisted message content. Uncertain deliveries older than 23 hours enter REVIEW. Check Resend history before typing RESEND; the provider's idempotency window is finite and duplicates are possible after it expires.
- Fees can be unavailable at the first paid webhook. The fulfillment worker retrieves the payment and balance transaction again before manufacturing.
- If a print file, placement or production option changes after a quote, checkout/confirmation stops. Review the real Printful draft against the approved artwork rather than bypassing this guard. Provider normalization can also cause a mismatch and must be verified with actual store products during staging.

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
