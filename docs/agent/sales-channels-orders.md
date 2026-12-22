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
| Features | `src/features/fulfill-order/`, `src/features/cancel-order/`, `src/features/dispatch-order/` |
| UI | `src/views/orders/Orders.tsx`, `src/widgets/add-order-modal/`, `src/widgets/connect-channel-modal/` |
| Edge | `supabase/functions/channel-connect/`, `channel-disconnect/`, `cafe24-oauth-start/`, `cafe24-oauth-callback/`, `order-sync/`, `order-webhook/`, `order-dispatch/` |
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

## Manual orders

`orderApi.create` inserts order + lines; on line failure it best-effort deletes the orphan order (`src/entities/order/api.ts`). Still uses workspace `user_id` = owner.

Roasting needs: RPC `get_roasting_requirements` / `orderKeys.requirements(userId)`.

---

## Order production plans

Orders → **Roasting needs** card → **Plan production** (`src/features/production-plan`, widget
`roasting-requirements-card`). Migration `20261221120000_order_production_plans.sql`.

1. `get_roasting_requirements` keeps the demand, product stock and roasted bulk math (#895) and then
   subtracts the remaining output of open **order batches** (`roast_plan_batches.source = 'orders'`,
   status pending/in-progress, not batch-deducted): `(batch_count − linked sessions) × size × yield`.
   `roasted_grams_needed` / `green_grams_needed` are what is still unplanned; `open_*` is the demand
   before planned batches; `planned[]` lists planned output even when its demand vanished (cancel);
   `unmapped` counts open lines without a product, which count nowhere. Blend demand is planned as
   component beans (post-roast blending), so single-bean bulk left after single-origin products covers
   blend components; roasting the planned components keeps the blend order covered until blending.
2. The modal drafts one row per (bean, profile) with `splitIntoBatches` (`src/shared/lib/production-batches.ts`):
   equal batches at the profile `batch_size_kg` (default 5 kg), rounded up to 100 g, never a small last batch.
3. `create_order_production_plan(p_user_id, p_date, p_batches, p_request_id)` writes the day plan, one
   one-off batch row per group (`batch_count` slots) and `production_allocations` in one transaction under
   a per-workspace advisory lock. It re-reads requirements inside the lock and raises
   `production_already_planned` when nothing is left, `production_plan_exceeds_need` when one batch fewer
   would cover the need, `feature_not_available` outside Enterprise-class plans
   (`order_integration_allowed`, mirrors `ORDER_INTEGRATION_PLANS`). `production_plan_runs` stores the result
   per request id: a retry returns it with `replayed: true`. The client keys the id to the payload
   (`createPayloadOpIdSlot`).
4. Allocations walk open lines oldest order first: the stock-covered share is skipped, then the
   still-unroasted share of earlier allocations (remaining slots of open, undeducted batches), then this
   plan's output. Roasted output already sits in stock, so it is not subtracted twice: a batch weighed
   short reopens its line in the requirements and a top-up batch is allocated to the same line. They are
   traceability data only (`get_order_production_trace`).

Nothing here writes a stock ledger or starts a roaster. Batches deduct through the existing complete-batch
and roast-save paths. A cancelled order leaves its batch in place; the card reports the surplus. Plan batch
writes invalidate requirements (`scheduledBatchInvalidationKeys` includes `roastingRequirementsRoot`).

SQL checks (local, roll back): `supabase/tests/order_production_plans.sql` and
`supabase/tests/order_production_plans_concurrent.sh`. Without the hosted baseline they run on
`supabase/tests/fixtures/order_production_stub.sql` + the migration in a bare `supabase/postgres` container.

---

## Packaging work orders

Orders → roasting requirements card → Pack orders. `src/features/packaging-work-order`, `src/entities/packaging-run`, migration `20261221160000_packaging_work_orders.sql`.

- **Need** comes from `get_roasting_requirements` (`shortfall_units`), so the open-order filter exists once. `get_packaging_work_order` adds order numbers, units, bulk stock and recent weighed roasts. No buyer data.
- **Ready now** (`composePackaging`) splits the bulk of one bean or blend across its products in list order. A blend packs from blend bulk only; component beans show as "needs blending".
- **Completion** (`record_packaging_runs`): one append-only `packaging_runs` row per product and submit. A partial completion is another row. No status is stored: what is left is demand minus stock on hand. Short bulk goes negative and is never refused.
- **Loss**: defective units × net weight plus other grams is a bulk `write_off`, separate from the `packaging` row. It reopens exactly that much roasting need.
- **Dispatch** (`fulfill_order`) deducts products only. Never add a bulk deduction there.
- **Roasts used** are declared by the packer. The roasted ledger is per bean or blend, so never derive or print a guessed lot. A roast that failed QC is refused; one that fails later flags the runs that declared it.
- **Inspection** is one decision per run. Failed units leave product stock and reopen the demand. A wrong decision is corrected with a stock adjustment.
- **Grind and packaging material** are product fields, because each sales option is mapped to its own product. An unset grind prints as not set, never as whole bean. Option text and order memos are not synced from the channels.
- **Gate**: `order_integration_allowed` plus the read-only and starter triggers. Packaging from the products table stays ungated and unlinked to runs.
- Tests: `supabase/tests/packaging_work_orders.sql` with `fixtures/packaging_fixture.sh`.
- Not built: assigning packed units to an order (picking), customer order requests, blending lots as a declared source.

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
