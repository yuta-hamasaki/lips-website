# Verification — December 7, 2026

Branch: feat/lips-apparel. Runtime: Node 22.23.5. Disposable database: PostgreSQL 17.4 in /tmp, with network listening disabled and a dedicated lips_merch_test database. No production database was used.

| Check | Result |
| --- | --- |
| Prisma schema validation/client generation | Passed |
| All five repository migrations, including the two apparel migrations | Applied successfully to disposable PostgreSQL |
| Automated tests | 60 passed, 0 failed, 0 skipped, using the disposable DB |
| Type generation / TypeScript | Passed |
| ESLint | Passed |
| Optimized Next.js production build | Passed with catalog demo enabled and checkout disabled |
| Git whitespace/error check | Passed |

Automated coverage includes existing ticket quantities, issuance, QR/check-in, refunds, email deduplication and administrator authentication. Apparel coverage includes integer money, cart/address validation, server prices, availability and catalog mapping, print-file/configuration snapshots, checkout idempotency and DB-persistence recovery, unpaid/mismatched/duplicate payments, early refunds, pending/partial/full refunds, invalid signatures, forged callbacks, tracking access, cost limits, test-payment holds, ambiguous Printful create/confirm recovery and production-order refund refusal.

The real PostgreSQL test verifies twenty concurrent job claims yield one owner, stale lease writes fail, item snapshots survive product edits, duplicate webhook transactions roll back, quantity constraints reject invalid values, and full-refund sales reporting avoids subtracting refunded tax twice.

Chrome verification used an isolated temporary profile:

- Desktop 1440px and mobile 390px layouts, with no horizontal overflow.
- Product selection, bag drawer, persistence across navigation and preview checkout blocking.
- English/Japanese switching, collections, size guide, tracking entry, policies and missing-product behavior.
- Test-only administrator login and unauthenticated redirect.
- Product name and CAD price edits persisted through the real form endpoint into the disposable DB.
- Order analytics and detail rendered from local fixtures.
- Authenticated writes with a foreign Origin returned 403.

Local fixtures were removed after browser checks. Actual .env contents were not changed. Real credentials were not copied into source or test fixtures.

## Outstanding external verification

Printful token/store ID, new secrets and seller-approved delivery/return terms were not configured in the existing .env. Provider calls in automated tests were mocked. Actual Printful product import, live shipping/cost responses, Stripe test Checkout, webhook delivery, Resend delivery and physical samples still require the owner's accounts and setup.

No real payment, refund, manufacturing order, production migration, production backup/restore or deployment was performed. Live payments and manufacturing remain disabled by default. Follow OPERATIONS.md for account setup, staging verification and the separate production approvals.

## December 8, 2026 — Printful import ID correction

Read-only provider checks now authenticate successfully and retrieve the configured store's products. The previous credential note above describes the December 7 run. The reported import failure was reproduced with Sync Variant ID 5701868184: both the catalog and order snapshot columns used PostgreSQL INTEGER, whose maximum is 2147483647. A read-only Prisma lookup reproduced the integer conversion error in the configured database; no application rows were changed.

Both columns now use BIGINT, with a separate widening migration that retains existing values. Checkout and fulfillment convert IDs to validated JSON numbers at the Printful boundary. The admin view renders the ID as text. Import errors retain a safe first failure reason without exposing raw database errors.

Verification used Node 22.22.2 and a disposable PostgreSQL 15 instance under /private/tmp, with network listening disabled:

- All six migrations applied successfully to the dedicated lips_merch_test database.
- All 62 automated tests passed, including actual BIGINT catalog/order snapshot persistence and large-ID quote, checkout and fulfillment cases.
- Prisma Client generation, TypeScript, ESLint and Git whitespace checks passed.
- The real Printful catalog was read through the corrected import service into the disposable database: all 9 products and 87 variants imported successfully; all 87 Sync Variant IDs exceeded the INTEGER limit. Products remained unpublished and variants inactive.

The initial isolated run left the connected Neon database unchanged. The approved production follow-up below completes the widening migration and connected catalog import. Real shipping estimates, payment, callback delivery and production fulfillment remain separate verification work.

## December 8, 2026 — Approved production migration and import

The owner explicitly approved applying the two-column INTEGER-to-BIGINT migration to the connected Neon production database. Its PostgreSQL 18 schema and migration history confirmed that the new migration was the only pending one.

- Created the pre-change Neon snapshot `snap-rough-union-axymz0jd` (`before-printful-bigint-20261208`).
- Restored that snapshot into a separate verification branch, without replacing production. Verified the restored INTEGER columns and successfully applied the repository migration there. The verification compute was suspended after use; the snapshot and verification branch remain available.
- Applied `20261208000000_widen_printful_sync_variant_ids` to production through Prisma Migrate using the direct connection. Both columns now report BIGINT.
- Imported all 9 Printful products and 87 variants into the connected database. A repeated single-product sync kept the same product ID and left the counts at 9 products and 87 variants.
- Started a fresh local Next.js development server with Node 22. Authenticated HTTP checks on localhost rendered the product list and product detail successfully, including the large Sync Variant ID, and exercised the actual admin sync endpoint.

Imported products remain unpublished and their variants inactive. No Printful orders, payments, customer emails, fulfillment settings or .env values were changed.

## December 8, 2026 — Product publication feedback

A read-only catalog check confirmed that all nine products have images and descriptions, while material/fit, care instructions and active variant selections still need owner input. The publication guard now reports only the missing fields in Japanese. The editor labels the fields required for publication and explains selecting at least one size/color for sale. A client-side check stops incomplete publication before navigation so entered text remains in the form; drafts can still be saved without those publication fields.

TypeScript and ESLint passed. An authenticated, isolated Chrome check waited for form hydration, attempted incomplete publication and verified that no save request was sent, the specific missing fields were announced and unsaved material text remained present. Bypassing the client check with a direct form POST also produced the expected server rejection before any product update. No product was published or populated with guessed garment details.

## December 8, 2026 — Ready Printful artwork with null checksums

Read-only Printful checks reproduced the checkout error: generated artwork can have a valid file ID and `status: "ok"` while its `hash` is null. Both the Sync Variant endpoint and File Library endpoint returned this shape. Requiring a string checksum incorrectly rejected these ready files.

Configuration snapshots now accept a missing checksum only when Printful explicitly reports the file ready. They still retain the file ID, print area, position and options, plus any supplied checksum. Invalid identities, processing/failed files and preview-only configurations remain blocked. Existing snapshots containing string checksums retain their original fingerprint; saved order snapshots are not rewritten. A later checksum change still requires order review.

- The corrected function passed against all 8 products and 76 variants currently returned by the configured store, including a direct null-checksum Sync Variant response. These checks used GET requests only.
- All 27 commerce tests passed, including null-checksum quote creation and mocked fulfillment comparisons, identity/placement/option changes, unready-file rejection and existing fingerprint compatibility.
- TypeScript, ESLint and Git whitespace checks passed.

No database migration, real order, payment or manufacturing operation was performed for this correction. Actual shipping/cost estimates and live fulfillment were not exercised by these checks.

## December 9, 2026 — Purchase completion, fulfillment recovery, cancellation and returns

Implemented quote-scoped cart settlement, authenticated Checkout-return recovery, immediate worker wake-ups backed by durable scheduled work, cancellation recovery and an explicit reviewed return workflow. The new migration `20261209000000_add_merch_returns` adds one return table and four nullable cancellation/refund recovery columns without rewriting existing orders.

Verification used Node 22.22.2 and a new disposable PostgreSQL 17 instance under `/private/tmp`, with TCP listening disabled and the dedicated `lips_merch_test` database:

- All seven migrations applied successfully. The final complete suite passed 124 tests, including actual PostgreSQL persistence/concurrency/rollback tests, with zero failures. One provider sandbox test is opt-in and was run separately as described below.
- Actual service-function tests cover twelve competing fulfillment workers producing one provider order/confirmation, completion/notification transaction rollback, cancellation intent surviving an active lease, pending/partial refunds, ambiguous create/confirm/delete/refund outcomes, old idempotency-window review, missing remote orders, external Stripe refunds, Printful failure/hold alerts and pending return recovery.
- The real Stripe sandbox API test passed: one CAD 58 test payment, CAD 10 partial test refund, then the application's cancellation worker refunded only the remaining CAD 48. Repeating cancellation produced no additional refund. The order/notification records were verified in the disposable database and removed afterward. Stripe test-mode records remain in the provider's test history. No live charge or refund occurred.
- Isolated Chrome verified eight cart/checkout paths: unpaid/fabricated/cancelled return preserves the bag, snapshot persistence before redirect, paid settlement, reload, old success link, new quantities/variants and removed/re-added lines. Browser provider responses were mocked, with zero external calls.
- Authenticated Chrome/native-form checks verified return intake, CAD 12.34 partial approval with a required return, and receipt persistence against the disposable database. Incorrect receipt/refund confirmation phrases were rejected before any refund attempt; unauthenticated requests returned 401 and foreign-origin writes returned 403. All browser fixtures were removed, and temporary servers/profiles/build output were cleaned up.
- A draft confirmation response leaves the fulfillment job retryable without sending a confirmation email. The regression test verifies the retry confirms the same provider draft once, with no duplicate order or notification.
- The standalone worker's single-batch request, authentication header, HTTP failure exit and rejection of short secrets before any request passed against a local stub server.
- TypeScript, ESLint, Git whitespace checks and the optimized Next.js build passed. The build used demo/catalog-disabled settings; existing homepage CMS fetches were unavailable in the restricted build environment and used their fallback behavior.

At the end of the isolated checks, read-only production migration history confirmed this was the only pending migration. The owner subsequently approved the production follow-up below. Production deployment, live fulfillment, provider webhook registration and a continuously running scheduler remain release steps; passing local tests does not assert those external services are configured. No Printful order or physical manufacturing operation was created during this verification, and no real customer email was sent. Return cases support one reviewed partial/full refund per order; exchanges/reprints and additional completed-case returns remain operator-managed.

## December 9, 2026 — Approved production return/cancellation migration

The owner initially chose code/tests only, then explicitly requested applying the database change. Only `20261209000000_add_merch_returns` was pending, and it was applied through Prisma Migrate using the existing direct production connection.

- Neon rejected creation of a new snapshot because the snapshot quota was already full. Existing snapshots were retained. Created the unmodified, compute-free backup branch `br-calm-rain-ax9wnsgu` (`backup-before-merch-returns-20261209`) from production at LSN `0/35C15D0`.
- Created `br-cool-butterfly-axcfgkpt` (`verify-merch-returns-20261209`) from that backup. The cloned data matched the pre-migration baseline, and the same repository migration applied successfully there. The backup branch retains the old schema; the verification compute was suspended after use. Neither branch was swapped into production.
- Applied the migration to production successfully. The return table and all four nullable recovery columns are present; all existing recovery values remain null. Existing 3 orders, CAD 254.52 aggregate order total, zero recorded refunds, 9 products and 87 variants were unchanged.
- Regenerated Prisma Client and verified read-only access through the new fields and `returnCase` relation. No production order, refund, email, manufacturing operation or deployment was triggered.

The backup and verification branches remain available for review and recovery. Running an old development process may require restarting it to load the regenerated client.

## December 25, 2026 — Automatic-tax Checkout creation

The reported failure after “Continue to Stripe” was reproduced against the Stripe test API: sending `automatic_tax.enabled=true` together with `payment_intent_data.shipping` returns HTTP 400 (`StripeInvalidRequestError`). The public API handler masks that exception with the generic shop-unavailable message. The shipping/returns policy text is a static notice, not the error.

Automatic-tax Checkout now omits the incompatible PaymentIntent shipping parameter. The Customer retains the quote's saved shipping address for Stripe Tax, and fulfillment continues to use the saved order recipient. PaymentIntent metadata and the existing nonautomatic-tax shipping behavior are retained. See [Stripe's address selection rules](https://docs.stripe.com/tax/checkout/page).

- A new regression reproduces the rejected parameter combination and covers both automatic and nonautomatic tax modes, saved delivery details, metadata and shipping charges.
- All 127 enabled automated tests, TypeScript and ESLint passed; four opt-in database/Stripe integration tests were skipped.
- The optimized Next.js build passed with the demo catalog enabled and checkout disabled.
- A separate Stripe test API check accepted the corrected parameter combination and created an unpaid, automatic-tax Checkout Session. The session was immediately expired and the diagnostic customers were deleted.

No payment was completed. Production settings, the application database, Printful orders and customer email were not changed. This code correction still requires deployment to reach the production site.
