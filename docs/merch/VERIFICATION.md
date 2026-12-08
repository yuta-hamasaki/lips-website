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
