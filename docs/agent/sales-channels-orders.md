# Sales channels & orders (agent)

**Audience:** coding agents  
**Date:** 2026-07-21  
**Deeper Korean notes (local, often gitignored):** `docs/sales-channel-integration.md`, `docs/order-status-sync.md`, `docs/cafe24-oauth-setup.md`  
**Offline POS Open API (multi-region):** `docs/agent/pos-openapi-integrations.md` (KR/JP/US catalog).  
**Toss Place detail (KR):** `docs/agent/toss-place-integration.md` — `toss_place`, not Toss Payments.

---

## Purpose

Canonical order data lives in Supabase (`orders`, `order_lines`). The desktop app **never** talks to Naver / Shopify / Cafe24 APIs directly. Edge Functions own credentials, pull/push, and platform dispatch.

---

## Primary trees

| Layer | Paths |
|-------|--------|
| Entities | `src/entities/order/`, `src/entities/order-dispatch/`, `src/entities/sales-channel/`, `src/entities/product/` |
| Features | `src/features/fulfill-order/`, `src/features/cancel-order/`, `src/features/dispatch-order/`, `src/features/shipping-sheet/` |
| UI | `src/views/orders/Orders.tsx`, `src/widgets/add-order-modal/`, `src/widgets/connect-channel-modal/` |
| Edge | `supabase/functions/channel-connect/`, `channel-disconnect/`, `cafe24-oauth-start/`, `cafe24-oauth-callback/`, `order-sync/`, `order-webhook/`, `order-dispatch/`, `order-shipping-recipients/` |
| Shared EF | `supabase/functions/_shared/channels/*` (adapters, normalize, status-map, dispatch, recipients) |

### Channel registry

Each side keeps one list of connected channels and what each can do: `src/shared/lib/sales-channels.ts` (`SALES_CHANNELS`: match key prefix, `labelSheet`, `multiTracking`) in the app and `_shared/channels/platforms.ts` (`PLATFORM_FEATURES`, also `webhooks` and `outboundDispatch`) on the server. Adapter `capabilities` come from `PLATFORM_FEATURES`. Screens, filters, the label sheet and dispatch read these lists instead of naming channels. `platforms.test.ts` checks that the two lists match and that every carrier has a code for every channel.

Adding a channel: add it to both lists; write its adapter and register it in `adapters.ts`; add its carrier codes, status map, connect flow (`channel-connect` credentials or OAuth, connect modal fields) and webhook verification if it has webhooks; add a migration for the `platform` CHECK constraints on `sales_channel_connections`, `orders` and `product_channel_skus`; add i18n labels.

---

## Connect flows

```
User → connect channel
  Naver/Shopify → channel-connect EF (validate + store)
  Cafe24 → cafe24-oauth-start → browser consent → cafe24-oauth-callback
  → sales_channel_connections (client-readable metadata)
  → sales_channel_secrets (service-role only; no authenticated policies)
```

| Platform | Client input | Auth model | Outbound ship API |
|----------|--------------|------------|-------------------|
| Naver | Client ID + secret | client_credentials + signed requests | product-orders dispatch |
| Shopify | shop domain + Admin token + *optional* webhook signing secret | custom app token header | `fulfillmentCreateV2` — **deprecated** since API 2024-10; migrate to `fulfillmentCreate` + `FulfillmentInput` |
| Cafe24 | Mall ID only (OAuth) | Bearer + refresh via app env `CAFE24_CLIENT_*` | shipments |

**Invariant:** Cafe24 must not accept pasted access tokens. Client must not store or re-display platform secrets.

`channel-connect` runs the body through a per-platform key allow-list
(`_shared/channels/connect-credentials.ts`) before anything reaches
`sales_channel_secrets` — clients cannot inject adapter-managed keys. The target
connection id is always derived from `(user_id, platform, shop_identifier)`;
**never** accept a connection id from the request body (issue #122).

**Row ownership = workspace owner, not `auth.uid()`.** RLS on
`sales_channel_connections` is `has_workspace_access(user_id)`, so a row inserted
under the acting user is invisible to a member's workspace-scoped list.
`channel-connect` and `cafe24-oauth-start` accept an optional `workspaceOwnerId`
and resolve it through `resolveWorkspaceOwner` (`_shared/auth.ts`), which runs the
**same** `has_workspace_access` predicate on the user's client — a client-supplied
owner id is verified, never trusted. Cafe24's callback is a public redirect with no
JWT, so the verified owner rides in the HMAC-signed OAuth state
(`CAFE24_OAUTH_STATE_SECRET`); it must never be re-read from the query string.
`channel-disconnect` therefore filters by id + RLS only — an `auth.uid()` filter
there silently deleted nothing for members.

---

## Inbound order sync

1. Manual "Sync now" (user JWT) or 15m pg_cron (`x-cron-secret` on `order-sync`)
2. Adapter pulls platform orders → normalize product candidates → `sync_channel_orders_batch` atomically writes orders, lines, and stock effects in chunks of 100
3. Webhooks: `order-webhook` (Shopify HMAC / Cafe24 shared secret) — fail closed on bad signature
4. App reads tables only via `orderApi.list(workspaceOwnerId)`

`order-webhook` specifics (deploy with `--no-verify-jwt`; see `supabase/config.toml`):

- Shopify HMAC uses the **per-connection** `webhook_secret`; `SHOPIFY_WEBHOOK_SECRET`
  env is a single-tenant fallback — with 2+ stores each needs its own secret.
- `X-Shopify-Topic` is routed by `classifyShopifyTopic` (fail closed): only order
  topics are parsed, `app/uninstalled` disables the connection, GDPR /
  `orders/delete` / unknown topics are acked with 200 and never parsed.
- Idempotency: `X-Shopify-Webhook-Id` → `order_sync_runs.external_event_id`
  (partial unique index with `connection_id`). Replays return 200 `duplicate delivery`;
  a failed run releases the key so the platform retry is processed.
- Duplicate `(platform, shop_identifier)` rows across tenants are rejected explicitly
  (`ambiguous shop`) instead of resolving to an arbitrary tenant.
- Cafe24 authenticates with **`X-API-Key`** (issue #132 C1). The old
  `x-cafe24-webhook-secret` / `x-webhook-secret` names are a manual-relay fallback
  only — Cafe24 never sends them, so reading them alone rejected every delivery.
  The value is compared against the connection's `webhook_secret` in
  `sales_channel_secrets`, falling back to the app-wide `CAFE24_WEBHOOK_SECRET` env.
  Set that secret to Cafe24's **webhook verification code**, not the OAuth client
  secret ([official verification docs](https://developers.cafe24.com/en/app/front/app/develop/webhook/manage)).
  Cafe24 connects via OAuth, so nothing writes the per-connection slot yet.
- Cafe24 retries still call the batch RPC; the delivery itself is not deduplicated.
  `20261010054324_channel_orders_batch.sql` locks by owner/platform/order, upserts
  orders on `(user_id, platform, platform_order_id)` and lines on
  `(order_id, platform_line_id)`, and gates stock deductions on `fulfilled_at`.
  Replaying a delivery updates the same order/lines without another deduction;
  `external_event_id` is not synthesized from an order id (later updates must run).

`order-sync` returns HTTP 500 if any connection fails, including cursor/run persistence;
the response retains each connection's result. Dispatch keeps HTTP 200 plus `fulfillError`
when platform shipping succeeds but internal fulfillment fails.

**Cron activation** (`20260801000002_order_sync_cron.sql`): the job is scheduled but no-ops until
`vault.create_secret('<ORDER_SYNC_CRON_SECRET>', 'order_sync_cron_secret')` exists. It also needs
`ORDER_SYNC_CRON_SECRET` in the function env and `verify_jwt = false` (config.toml) at deploy.

**Run lock:** one `order_sync_runs` row per connection may sit on `status='running'` (partial unique
index). `order-sync` reclaims rows older than 10 min, caps connections per invocation, and stops at a
wall-clock budget — a hard kill must never strand a connection.

**Watermark:** every adapter returns its cursor through `_shared/channels/poll-cursor.ts`. Hitting a
page cap means `complete: false` and the watermark stays put; advancing it drops unread orders for good.

**Token rotation:** adapters that mint credentials mid-call must hand them to the
`SecretsRotationSink` they are given. `_shared/channels/secrets-session.ts` is the only writer of
rotated `sales_channel_secrets` — Cafe24 revokes the previous refresh_token immediately, so a
rotation that never reaches the DB permanently breaks the connection.

SKU mapping (`_shared/channels/normalize.ts`, `lineMatchKeys` / `buildProductMap`): candidate keys per
line are — in priority order — the platform **variant id**, the platform **product id**, and the line's
merchant **SKU** (Shopify only; Naver/Cafe24 report none). Each key is looked up first in
`product_channel_skus` (#164: one product ↔ N `(platform, external_key)` rows, scoped to the order's
platform), then as an exact match on `products.sku` (legacy fallback, still valid). A failed table read logs
and degrades to the fallback so a lagging migration never stops a sync. Unmatched ⇒ `product_id = null`,
which makes `fulfill_order` deduct nothing for that line and drops it from roasting requirements.

Mapping UI (#131): Products → **Channels** opens `MapChannelProductModal` (`src/features/map-channel-product`),
which lists the platform catalog through EF `channel-products` (adapter `listProducts`; secrets stay
server-side; Naver returns `[]` → manual key entry) and writes `product_channel_skus`. An unmapped order line
offers **Link**: it saves the line's own variant/product id as a mapping and binds the line immediately
(`orderApi.setLineProduct`). Both the direct bind and the sync-time re-resolution refuse lines of an order
that is already fulfilled — such a line was never deducted, and a later cancel would restore stock that
never left (`sync_channel_orders_batch` gates mapping and restores on `fulfilled_at`).

---

## Fulfill vs dispatch vs cancel

| Action | What it means | Writer | Stock |
|--------|---------------|--------|-------|
| **Fulfill** | Internal: goods left inventory; stamp `fulfilled_at` | RPC `fulfill_order` via `src/entities/order/api.ts` + `src/features/fulfill-order` | product `order_fulfillment` − per line |
| **Dispatch** | External: mark shipped on marketplace with carrier/tracking | EF `order-dispatch` via `src/features/dispatch-order` | no stock by itself |
| **Cancel** | Cancel order; restore stock if already fulfilled | RPC `cancel_order` | product restore via cancel path |

**Do not** equate `fulfilled_at` with platform "shipped".  
**Do not** flip `orders.status` with ad-hoc updates — inbound status merge is owned by `sync_channel_orders_batch`. The header becomes `cancelled` or `refunded` only when every line is. One Naver product-order cancel updates that line and leaves the order open, so the remaining lines can still be fulfilled, dispatched, and counted in roasting demand. A local `cancel_order` stays cancelled: it does not mark lines terminal, and a later snapshot reopens the header only when stored lines are mixed. `orders.total_amount` is the original gross and never shrinks. Net sales subtract `unit_price * quantity` of `cancelled` and `refunded` lines; those line amounts are kept when the line cancels. Outbound dispatch still uses `_shared/channels/status-map.ts`.

Inbound persistence is service-role-only RPC `sync_channel_orders_batch`. It verifies the connection owner/platform, reads the latest `auto_fulfill_on_shipped`, serializes concurrent writes for the same external order, and preserves input order when an adapter repeats an external order ID. The RPC owns inbound status merge, earliest `ordered_at`, line diffs, stock idempotency, and dispatch confirmation; `normalize.ts` owns adapter payload validation and product candidate mapping.

`order_dispatches` lifecycle: pending → sent → confirmed (via poll/webhook).

Optional: inbound shipped + `auto_fulfill_on_shipped` can auto-run fulfill (default treat as opt-in; do not assume on). An order with an active unmapped line is never fulfilled, by the button (`fulfill_order` raises `order_has_unmapped_lines`) or by auto-fulfil (`insert_product_stock_events_batch` reports it in `skipped` and deducts nothing). It stays shipped and unfulfilled until the line is linked and fulfilled by hand; auto-fulfil does not retry it.

### Parcel label sheet and bulk tracking import

For carriers without an API link, the roastery prints labels from the carrier's own program and brings the tracking numbers back as a file.

- **Label sheet:** select Smart Store, Cafe24 or Shopify orders in the orders tab (`isSheetEligible`: connected, not cancelled or refunded, dispatch absent, pending or failed). EF `order-shipping-recipients` reads the recipient name, phones, zip, address and shipping memo from the platform on demand (Naver `product-orders/query` `shippingAddress`, Cafe24 `GET /orders/{id}/receivers`, covered by the existing `mall.read_order` scope; Shopify `Order.shippingAddress` and `note` via `nodes`, under `read_orders`). Shopify name, phone and address are protected customer data: the custom app needs level 2 access for those fields, and admin-created custom apps get it only on plans that include it. Without it Shopify returns `null` and the order is listed as `no_recipient`. It takes the per-connection dispatch run lock and rotates tokens like `order-dispatch`. The client writes one common xlsx (`src/shared/lib/shipping-sheet/sheet.ts`), one row per order (one parcel), every cell text. Its first column is a match key `NV-` / `C24-` / `SH-` + platform order number: the prefix separates equal order numbers across channels and keeps carrier programs from turning a long number into a rounded float.
- **Recipients are never stored.** They are not written to `orders`, `raw`, logs or Sentry; the EF reports failures with the HTTP status only. Do not add a cache or table for them without a product decision on keeping personal data.
- **Tracking import:** the carrier's result file (.xlsx, .csv, or .xls in the desktop app via `decode_cropster_workbook`) is matched by the match key (or a bare order number when only one channel has it) and a tracking column alias. Unknown, cancelled and ambiguous (bare number in two channels) orders are skipped and shown. Several rows with different tracking numbers for one order are a split shipment (one row per box): they are grouped in row order, a repeated number counts once, and more than 20 boxes are skipped.
- **Split shipments:** `order-dispatch` takes `trackingNumbers` (main box first, at most 20) besides `trackingNumber`. `order_dispatches.tracking_number` stays the main box and `tracking_numbers` keeps every box. Shopify gets the whole list on one fulfillment (`FulfillmentTrackingInput.numbers`). Smart Store dispatch takes one `trackingNumber` per `productOrderId`, and Cafe24 shipments take one `tracking_no` per shipment (its admin's quantity split "멀티 송장" is not documented for the API), so those channels get the main box on every line and the rest are kept in the app only. The import preview says so before sending. The matched orders go through the existing `order-dispatch` EF one by one after a confirm dialog, so dispatch rules and stock side effects are unchanged.
- Carrier column layouts are not published as a spec; carrier programs map columns on upload. Keep the sheet generic rather than per-carrier unless a carrier requires a fixed layout.

---

## Manual orders

`orderApi.create` inserts order + lines; on line failure it best-effort deletes the orphan order (`src/entities/order/api.ts`). Still uses workspace `user_id` = owner.

Roasting needs: RPC `get_roasting_requirements` / `orderKeys.requirements(userId)`.

---

## Secrets & forbidden client paths

| Secret / table | Allowed writer |
|----------------|----------------|
| `sales_channel_secrets` | Edge Functions with service role only |
| `CAFE24_CLIENT_ID/SECRET`, `ORDER_SYNC_CRON_SECRET`, webhook secrets | Function env — never `VITE_*` |
| R2 | unrelated to channels; still EF-only (see `supabase/AGENTS.md`) |

Client may read `sales_channel_connections` metadata only.

Client grants on `sales_channel_connections` (migration `20260801000000_*`):
`SELECT`, `DELETE`, and `UPDATE (auto_fulfill_on_shipped, updated_at)` — nothing else.
`poll_cursor` / `shop_identifier` / `status` / `consecutive_failures` /
`webhook_registered` are Edge-Function-owned; a client write there would rewind the
sync window or repoint webhook routing.

---

## Agent invariants

1. App → Supabase tables / RPCs / order EFs only — no platform SDKs in `src/`.
2. Stock for orders only through `fulfill_order` / `cancel_order` (or documented inbound EF paths) — not raw `product_stock_events` inserts from UI.
3. Dispatch after (or independent of) fulfill is a product choice; do not merge the two code paths.
4. Invalidate `orderKeys.*` and product stock keys after fulfill/cancel (`query-keys.ts`).
5. New marketplace = new adapter under `_shared/channels` + connect/sync/dispatch paths — do not bolt secrets into the desktop bundle.
