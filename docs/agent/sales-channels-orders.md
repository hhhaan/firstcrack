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
| Features | `src/features/fulfill-order/`, `src/features/cancel-order/`, `src/features/dispatch-order/`, `src/features/ship-orders/` (bulk shipping run) |
| UI | `src/views/orders/Orders.tsx`, `src/widgets/add-order-modal/`, `src/widgets/connect-channel-modal/` |
| Edge | `supabase/functions/channel-connect/`, `channel-disconnect/`, `cafe24-oauth-start/`, `cafe24-oauth-callback/`, `order-sync/`, `order-webhook/`, `order-dispatch/`, `order-dispatch-bulk/` |
| Shared EF | `supabase/functions/_shared/channels/*` (adapters, normalize, status-map, dispatch) |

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

`channel-connect` and `cafe24-oauth-callback` write through one helper,
`upsertChannelConnection` (`_shared/channels/connection-upsert.ts`). A reconnect merges
the new secrets over the stored ones, so an omitted `webhook_secret` survives a token
rotation or OAuth re-grant. Clearing a stored secret needs disconnect + reconnect.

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
- Idempotency: both platforms claim the delivery through `_shared/channels/webhook-event-run.ts`
  on `order_sync_runs.external_event_id` (partial unique index with `connection_id`). Shopify keys on
  `X-Shopify-Webhook-Id` (body hash when absent); Cafe24 keys on `cafe24WebhookEventKey`. A replay of a
  succeeded delivery returns 200 `duplicate delivery`, a fresh `running` claim returns 409 so the
  platform retries, and a claim left `running` past `STALE_RUN_MS` is reclaimed. A failed upsert or
  success write releases the key and returns 500 so the platform retry is processed.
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
- An identical Cafe24 retry is answered by the delivery claim above and never reaches the
  batch RPC. Behind the claim, `20261010054324_channel_orders_batch.sql` still locks by
  owner/platform/order, upserts orders on `(user_id, platform, platform_order_id)` and lines on
  `(order_id, platform_line_id)`, and gates stock deductions on `fulfilled_at`, so a released or
  distinct delivery for the same order updates it without another deduction.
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

---

## Bulk shipping run (high volume)

Orders → **Bulk shipping** (`src/features/ship-orders`) is the daily loop for roasteries that ship
hundreds to thousands of parcels a day:

1. **Courier upload sheet.** `orderApi.listShippingQueue` reads every channel order still `paid` /
   `preparing` without a `sent`/`confirmed` dispatch (`pending` = unpaid bank transfer, never labelled), paged by 1000 (cap `SHIPPING_QUEUE_MAX`),
   joined with `order_shipping`. `buildCourierSheet` writes a UTF-8 BOM CSV keyed on `주문번호`
   (= `platform_order_id`). Cells starting with `= + - @` are prefixed with `'` (CSV injection).
2. **Tracking import.** `parseTrackingFile` finds `주문번호` / `운송장번호` / optional `택배사` columns
   by header name; `matchTracking` matches on `platform_order_id` against the queue and reports
   unmatched, blank and duplicate rows. Only CSV is read (save the courier's XLSX as CSV);
   `decodeTrackingFile` reads strict UTF-8 and falls back to CP949/EUC-KR. Numbers Excel rewrote as
   `1.23E+11` are set aside as `mangled`, not reported as unmatched.
3. **Mark shipped.** `runBulkDispatch` sends chunks of 200 to EF `order-dispatch-bulk` one at a time
   and re-sends `deferred` orders at once while a round makes progress; only a round with no progress
   backs off (2 s … 60 s) and counts toward giving up.

Known gaps: a Naver order with a cancel/return request in progress still maps to `paid` and appears
in the queue; Cafe24 `shipping_status=W` (hold) maps to `preparing` and does too. Check those before
labelling.

`order-dispatch-bulk` exists because `order-dispatch` takes the per-connection run lock for every
order: a client fan-out of single calls collides with itself and with `order-sync` (409). The bulk EF
takes the lock and refreshes the token **once per connection**, then `runConnectionDispatch`
(`_shared/channels/bulk-dispatch.ts`) loops the orders within a 100 s budget. Orders it does not reach,
or whose connection lock is busy, come back `deferred` — never dropped. Per-order semantics are the
same as `order-dispatch` (one `order_dispatches` row per order, already-shipped lines not re-sent,
explicit "already shipped" only). `autoFulfill` in the body overrides the connection's
`auto_fulfill_on_shipped`; successful orders are fulfilled through `fulfill_orders(uuid[])` in one RPC,
and refusals (e.g. `order_has_unmapped_lines`) come back per order instead of passing silently.

Throughput is bounded by the platform's own rate limit (each order is one `markShipped` call; the
adapter's throttle/backoff handles 429). A multi-order shipments endpoint would cut calls per order;
it is not used until verified against the platform docs.

### Cafe24 simulation (no live mall needed)

`_shared/channels/testing/cafe24-sim.ts` is an in-memory Cafe24 Admin API: paged `GET /orders` with
`embed`, `POST /orders/{id}/shipments` with payload checks and "already shipped" replies, and a
leaky-bucket limit answering 429 + `X-Cafe24-Call-Remain`. Bucket 40 / 2 calls/s / 250 ms latency are
**assumptions**; replace them once confirmed.

- `cafe24-simulation.test.ts` drives the real adapter, `runConnectionDispatch` and `runBulkDispatch`
  on virtual time: full sync with recipients, `receivers` rejection, a full shipping day, 500 recovery,
  replay, and another app saturating the bucket. Full day: `CAFE24_SIM_ORDERS=2500 pnpm test
  cafe24-simulation` (2,500 orders ≈ 20.6 min virtual, bound by the assumed 2 calls/s).
- `e2e/tests/bulk-shipping.spec.ts` runs the real app UI against the same simulator: courier sheet
  download, CP949 tracking upload, mark shipped and fulfil.

A rate-limit give-up (`RateLimitError`) in the bulk loop returns the order as `deferred`, not
`failed`: the platform refused the call before creating a shipment.

### Recipient data (`order_shipping`)

Adapters return `CanonicalOrder.shipping` (Cafe24 `embed=receivers`, Naver `shippingAddress`;
Shopify not yet). `persistOrderShipping` (`normalize.ts`) upserts `order_shipping` after each batch
RPC with the service role; members read it through `has_workspace_access`. It is personal data:
never log values or attach them to Sentry. Adapters strip it from `raw` (`withoutCafe24Recipient`,
`withoutNaverRecipient`) because `orders.raw` reaches every orders page; the `shipping` key is also
dropped from the batch RPC payload. `embed=receivers` is not yet confirmed against the live Cafe24
API: a 400/422 on it falls back to `items,buyer` for the rest of the sync
(`getWithReceiversFallback`), so orders keep syncing without recipient data. A failed write
is reported once and refilled by the next sync of the same order. No retention purge exists yet.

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
