# LIPS Apparel implementation

Development branch: feat/lips-apparel. The existing Event, Customer, Order and Ticket models are unchanged. Apparel has separate orders, checkout, carts, reporting, emails and fulfillment jobs.

## Implementation plan and files

| Phase                               | Implemented files and behavior                                                                                                                                                                                                                                                                                                                                                             |
| ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 1 — Storefront                      | app/(store), components/merch/store.tsx and shop.module.css, lib/merch/catalog.ts/types.ts/mock.ts, public/merch. Shop navigation and home promotion; collections, category/price/date filters, image switching, variant/size/quantity controls, persistent bag and mobile drawer, checkout, tracking and bilingual customer controls.                                                     |
| 2 — Catalog                         | Additive Prisma models and migration; lib/merch/printful.ts/sync.ts; admin/products; authenticated /api/admin/merch. Imports configured Sync Products and previews, stock and catalog details. Editorial fields and retail prices survive synchronization. New products are drafts and new variants are inactive.                                                                          |
| 3 — Payments and fulfillment        | lib/merch/checkout.ts/stripe-events.ts/fulfillment.ts/email.ts/access.ts/http.ts; api/shop, api/printful/webhook, api/merch/jobs; existing Stripe webhook dispatch. Server pricing, shipping/cost quotes, Stripe Checkout, transactional payment/job/outbox updates, leases/retries, external-ID reconciliation, guarded production confirmation, guest tracking and refund notifications. |
| 4 — Administration and verification | admin/merch-orders, analytics.ts, scripts/tests/merch-commerce.cjs. Apparel-only revenue, costs, fees, refunds, product/collection units; manual recovery, cancellation/full refund and email review. Existing ticket regression tests retained.                                                                                                                                           |
| 5 — Release preparation             | .env.example, production configuration checks, OPERATIONS.md. Live service configuration, seller policies, sample garment inspection, migration execution, live payment and deployment require owner action/approval.                                                                                                                                                                      |

## Database design

Collection → Product → ProductVariant / ProductImage. MerchOrder → immutable MerchOrderItem snapshots, Shipment, one FulfillmentJob and an email outbox (MerchNotification). WebhookEvent has a unique provider/event key. MerchRateLimit uses a bounded number of shared database buckets.

All monetary columns are integer CAD cents. Retail price and reference Printful cost are separate. Order recipient, product/collection names, variation identifiers, quantities and prices are snapshots. approvedProductionTotal is the immutable manufacturing ceiling from the accepted quote; productionTotal stores the latest authoritative manufacturing total. Provider costs can include digitization or other charges beyond item/ship/tax components.

Payment state and manufacturing/delivery state are separate enums. Successful refunds never revert to paid during late Checkout webhook delivery. Only succeeded Stripe refunds count toward refunded amounts. Pending/failed refunds stop unsubmitted manufacturing and raise an administrative notification.

Tracking uses an HMAC capability derived from order ID and a dedicated secret; only its SHA-256 hash is stored. A session ID, order number or customer email alone does not authorize tracking. Tracking responses omit delivery addresses, email and manufacturing costs. Print file identities, hashes, placement and production options are fingerprinted at quote time and rechecked before checkout and manufacturing.

## Provider contracts

Printful REST API **v1**, checked against https://developers.printful.com/docs/ on December 7, 2026. Manual/API Store Sync Products use /store/products and /store/variants. Catalog details and sizes use /products/variant and /products/{id}/sizes. /shipping/rates provides service choices; /orders/estimate-costs provides the authoritative store-configured shipping and cost estimate.

Orders use a stable, 32-character external_id and immutable Sync Variant IDs. Before creation/retry the worker retrieves /orders/@external_id. Creation explicitly sets confirm=false and update_existing=false. A draft is checked for identity, store, recipient, items, shipping method, currency and costs before /orders/{id}/confirm. Timeouts are reconciled before another mutation.

Sync Variant IDs use PostgreSQL BIGINT in both the catalog and immutable order items. Printful API requests convert them to checked, positive JavaScript safe integers before JSON serialization. This supports real IDs above 2,147,483,647 without truncation; values above JavaScript's safe integer range are rejected.

Printful v1 callbacks lack Stripe-style signatures. A high-entropy secret URL and matching store are required, then the full order and shipments are fetched from the authenticated API. Callback delivery data is never accepted as authoritative. The scheduled worker also polls active orders as a fallback. A carrier-delivered state is not fabricated when the v1 response only confirms shipment; the carrier link supplies subsequent delivery information.

Stripe signature verification remains in the existing endpoint. New sessions use metadata.orderType = event_ticket or apparel. Legacy ticket sessions without a marker keep their existing path. Apparel sessions and PaymentIntents must match server amounts, currency, identity and paid state. Shipping comes from the validated, immutable recipient; Checkout collects billing information without changing the fulfillment destination.

Tax mode is explicitly selected by the seller: configured Stripe automatic tax or no collection. No provincial rates are invented. Automatic tax is finalized by Stripe; the storefront labels its quote as before tax.

## Verification and practical limits

Automated tests exercise actual TypeScript service functions with isolated provider/database mocks, including server pricing, invalid variations, duplicate payments, early refunds, idempotent checkout recovery, fulfillment failures and blocked test manufacturing. They do not replace testing against a disposable PostgreSQL database and Stripe test account.

Preview garment graphics are local SVG concepts, never real Printful listings. Real fit, materials, care, prices, front/back/model photographs and available garments must be reviewed after importing the owner's configured Printful products. No production product IDs are invented.

Administrative revenue by product/collection is gross item-price revenue before discount/refund allocation. Overall profit is an estimate, including recorded provider costs. Refund tax adjustments, unknown fees, manufacturing refunds and accounting reconciliation require seller review. This dashboard is operational reporting, not a tax ledger.

The 200-product admin overview and 1,000-product bulk import have explicit bounds. Larger stores can sync individual products; catalog pagination and background import would be a separate scale-up.

## December 9 reliability changes

Checkout completion stores a quote-scoped bag snapshot, verifies the Checkout Session against the signed order link on the server, and consumes only purchased line quantities once. Payment webhooks and success-return recovery share validation and idempotent job/outbox writes. Webhook request completion wakes the worker immediately; authenticated GET/POST scheduling or the supervised worker script remains required for recovery.

Fulfillment completion and its notification commit atomically. Printful review states are recognized, failure/hold alerts are deduplicated, and stale final-attempt leases become visible review work. Cancellation uses persistent refund intent separate from manufacturing-blocking refund flags, leased jobs, remote cancellation verification, complete Stripe refund history and a fixed amount/idempotency key. External full refunds also schedule remote cancellation; partial refunds do not authorize refunding the remaining balance.

`MerchReturn` adds one reviewed case per order. Authenticated, same-origin administrative actions record approval, receipt or a return waiver and an explicit refund amount. Carrier return callbacks open review only. Approved refund attempts survive crashes before submission and after provider success; scheduled polling completes both the case and order ledger. Failed or ambiguous old attempts require operator review, with no automatic replacement manufacturing or policy decisions. Apply `20261209000000_add_merch_returns` before running the regenerated client.
