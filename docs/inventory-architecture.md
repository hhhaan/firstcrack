# Inventory Architecture — 3-ledger event sourcing

> Last verified: 2026-07-21 (green write and read paths: 2026-12-23)  
> Status: green / bulk roasted / finished-goods ledgers in production. Workspace RLS + idempotency hardening applied (`20260721000000_inventory_ledger_fixes.sql`, `20260728010000_inventory_flow_hardening.sql`).

**Audience:** coding agents. Do not invent stock columns or ad-hoc multi-ledger writes.

---

## 1. Overview — three ledgers

All stock is the **SUM of append-only events**. There are no denormalized quantity columns (`beans.stock_grams` and `bean_inventory_logs` were removed in `20260619000001`).

| Ledger | Unit | Target | event_type |
|---|---|---|---|
| `bean_stock_events` | g (green) | bean | `purchase` + / `roast` − / `adjustment` ± / `write_off` − |
| `roasted_stock_events` | g (bulk roasted) | bean **or** blend (`single_source` CHECK: exactly one) | `roast_inbound` + / `packaging` − / `blend_consume` − / `blend_produce` + / `adjustment` ± / `write_off` − |
| `product_stock_events` | bags (units) | product | `roast_inbound` + / `order_fulfillment` − / `order_cancel` + / `adjustment` ± / `write_off` − |

- `roasted_stock_events.is_estimate`: when output weight is not measured, roast-level estimates inbound grams. Measured weight later **replaces** the same session row via `upsert_roasted_inbound` (the only intentional exception to pure append-only).
- Batch estimate (`roast_inbound`, ref = `plan_batch.id`) covers only sessions that did not exist at batch complete. A session saved before it keeps its own inbound. A session created after it takes its share out of the batch row with a measured output (the last share deletes the row); a session estimate is not stacked on it (#894/#917, `20261205120000`).
- Happy path: green `purchase` → roast green `roast` − + bulk `roast_inbound` + → packaging bulk − + product `roast_inbound` + → order `order_fulfillment` −.
- Green pipeline `expected_inbound` was removed (`20260731000000`); physical inbound is `purchase` only (create + restock). `current` and `available` are the same event sum; `effective = available − reserved`.

**Negative inventory is allowed** (2026-11-27, `20261127000000_allow_negative_inventory.sql`): app writes never fail on a short balance — roast save, packaging, fulfill, channel sync, adjustments, corrections and deletes all record what happened, and the ledger stays negative until a purchase/adjustment repairs it. UI may warn, never block. MCP writes follow the same rule.

Creating a green bean records its received date (`purchase_date`) as the desktop's local calendar date (`YYYY-MM-DD`), including near midnight; the stock event timestamp remains an instant.

**Archive, not delete** (2026-11-27, `20261127000100_archive_inventory_items.sql`): `remove_bean` / `remove_blend` / `remove_product` archive a row that anything refers to (every FK a delete would cascade or null out) and delete only an unreferenced one; they return `'archived' | 'deleted'`. Beans and blends use `archived_at`; products use `is_active = false`. Archiving hides the item from lists and pickers and nothing else: past records still resolve its name, its ledger stays writable (a channel order with a live SKU mapping still deducts from an inactive product), and restore is a plain column update. A bean in a non-archived blend is refused (`bean_in_active_blend`). Filter archived rows at the consumer, never in the entity `list` API. Direct `DELETE` is still granted, so old app builds hard-delete.

**Name collision:** `roast_inbound` means bulk roast output on `roasted_stock_events`, and packaging inbound on `product_stock_events`. Same name, different meaning.

---

## 2. Write paths

### bean_stock_events (green)

| Action | Code | Event |
|---|---|---|
| Bean create with opening stock | `src/widgets/add-bean-modal/model/useSaveBean.ts` | `purchase`, ref = client uuid kept across retries |
| Restock, count, write-off, and their undo | `src/widgets/bean-detail/model/useManualStock.ts` | `purchase` / `adjustment` / `write_off`, ref = client uuid kept across retries |
| Roast save deduct | `src/views/active-roast/model/useRoastSaveFlow.ts` → server `save_roast_op` | `roast`, ref = session id. Blend split on the server |
| Schedule batch complete | `src/views/schedule/hooks/useScheduleDayView.ts` → `src/features/active-roast/model/useDeductPlanBatchStock.ts` → `deduct_plan_batch_remaining` RPC | `roast` + estimated `roast_inbound`, ref = `plan_batch.id`. The server counts remaining sessions under the batch lock (#891) |
| Manual adjust (product/roasted) | `src/features/adjust-*` | `adjustment` / `write_off` |

A purchase dated before today gets `created_at` = local noon of that day, so the history and the weighted average use the day it arrived.

**Undo deletes the entry.** The toast after a restock, count or write-off offers Undo, which deletes the row that was just inserted (`beanStockEventApi.removeManual`, limited to those three types) and puts back `beans.cost_per_kg`. This is an exception to append-only: a reversing adjustment would leave the mistyped price in the weighted average.

### roasted_stock_events (bulk)

| Action | Code | Event |
|---|---|---|
| Roast save auto inbound | `src/features/active-roast/model/useSaveRoast.ts` + `lib/roastedInbound.ts` → `upsert_roasted_inbound` | `roast_inbound`, ref = session.id; estimate if unweighed |
| History output edit | `src/views/history/ui/OutputWeightEditor.tsx` → same RPC | estimate → measured upsert; server resolves bean/blend from session + plan batch |
| Packaging | `src/features/package-product/model/usePackageProduct.ts` → `insert_packaging_op` | bulk `packaging` − + product `roast_inbound` + **one TX** |
| Blending | `src/features/blend-roasted/model/useBlendRoasted.ts` → `insert_roasted_stock_events_batch` | `blend_consume` − (per component bean) + `blend_produce` +, shared op id. Output ≤ input sum; the RPC raises `blend_output_exceeds_input` (#897) |

### product_stock_events (finished goods)

| Action | Code | Event |
|---|---|---|
| Packaging inbound | `src/features/package-product` → `insert_packaging_op` | `roast_inbound` +, ref = packaging op uuid |
| Order fulfill | `fulfill_order(p_order_id)` via `src/entities/order/api.ts` → `src/features/fulfill-order` | `order_fulfillment` −, ref = `order_line.id` |
| Order cancel (restore) | `cancel_order(p_order_id)` via `src/entities/order/api.ts` → `src/features/cancel-order` | restores fulfilled lines (`order_cancel` +) |
| Channel cancel / inbound | `sync_channel_orders_batch` RPC | atomically writes cancel/restore paths when platform status changes |

**Never** insert multi-ledger ops with raw table inserts from the client. Use the RPCs above.

---

## 3. Idempotency (partial unique indexes)

Retries must not double-count. Pattern: partial unique + `ON CONFLICT DO NOTHING` (or upsert for roast inbound).

| Ledger | Index | Migration |
|---|---|---|
| bean | `(reference_id, bean_id) WHERE reference_id IS NOT NULL` | `20260619000000` |
| roasted | `(reference_id) WHERE roast_inbound` (one inbound per session; upsert target) | `20260720000000` |
| roasted | packaging / blend_produce / blend_consume partial uniques | `20260721000000` |
| product | `(reference_id, product_id, event_type) WHERE reference_id IS NOT NULL` | `20260717000000` |

Manual green entries send a client uuid as `reference_id` and reuse it when the same action is retried (`src/shared/lib/useActionReference.ts`). Rows with a null `reference_id` have no DB idempotency.

A blend op reference applies one payload (`20261214180000`). `insert_roasted_stock_events_batch` locks each blend reference, inserts, then compares the stored `blend_consume` / `blend_produce` rows (user, type, bean, blend, grams) with the payload. The same rows are a retry and add nothing. Different rows under a used reference raise `op_reference_reused` (23505) and nothing of the call is applied. Packaging cannot apply part of an op either: a new row under a used packaging reference raises `production_exists`.

---

## 4. RLS

All three ledgers use `has_workspace_access(user_id)` so team members read/write the **owner** workspace stock.

- bean/product: `supabase/migrations/20260718045740_workspace_security.sql`
- roasted: moved to workspace access in ledger-fix migrations
- Stock RPCs are `SECURITY INVOKER` — RLS still applies to the caller

Writes must use **workspace owner id** (`useActiveWorkspace().workspaceOwnerId`), not bare `auth.user.id`, when building `user_id` / query keys. See `docs/agent/workspace-auth.md`.

---

## 5. F3 double-deduct guard

Schedule "complete batch" deducts green with `reference_id = plan_batch.id`. A linked roast save deducts with `reference_id = session.id`.

`roast_deduction_blocked` is one-way:

- A batch-level `roast` event on `plan_batch.id` blocks another batch deduct and blocks a later session save (`roast_already_deducted`). Completing the batch still proceeds.
- Session-level `roast` events do not block a later batch deduct. That is the C2 behavior. Do not put the block back.
- Client: the durable save coordinator sends the submitted deduction intent to `save_roast_op` without a batch-deduction pre-read. The server checks `roast_deduction_blocked(session.id)` after inserting the linked session and skips green deduction if a batch event already exists. The session and roasted inbound still save atomically.

Roasting requirements (`get_roasting_requirements`) subtract roasted bulk per bean or blend before turning product shortfall into green grams; one pool is shared across its products in proportion to demand (#895).

Blend grams: `save_roast_op` and `deduct_plan_batch_remaining` both order components by `bean_id` and give the rounding remainder to the last id. Reserved stock for a blend uses the same split (`allocate_blend_grams`). Single-origin reservation stays a truncated gram total.

---

## 6. Read paths

| Ledger | Aggregation | Consumers |
|---|---|---|
| bean | `getStockSummariesByUser` → `{ currentGrams, reservedGrams, effectiveGrams }`. Reserved = remaining planned sessions × batch size | Bean list/detail, dashboard, add-batch modal |
| roasted | `get_user_roasted_stock` → keys `bean:<id>` \| `blend:<id>` | Bulk UI, package/blend modals |
| product | `get_user_product_stock` → units by product | Products / orders |

Helpers: `ensureRoastedStock` / `ensureProductStock` (cache-first). Invalidation roots: `src/shared/lib/query-keys.ts` → `inventoryQueryRoots`.

The bean panel shows the four newest stock events with the stock left after each, and "Show all" lists the rest. `listByBean` orders events newest first without a client-side fetch limit.

"Runs out" divides the current stock by the green grams roasted in the last 28 days (`getUsageByUser`, a paged client read of `roast` events; `src/entities/bean-stock-event/lib/outlook.ts`). A bean younger than 28 days is divided by its own age, with a minimum of 7 days. Reserved stock is not subtracted.

---

## 7. Known limits

| # | Limit |
|---|---|
| 1 | Rows with a null `reference_id` (old manual entries) are not DB-idempotent |
| 2 | `roast_inbound` name collision across ledgers |
| 3 | No lot-level traceability — sums only at bean/blend/product |
| 4 | Inventory alerts that key only on auth user miss foreign workspace hosts |

---

## 8. File index

| Layer | Path | Role |
|---|---|---|
| entities | `src/entities/bean-stock-event/api.ts` | bean ledger + `hasRoastDeductionForReference` |
| entities | `src/entities/roasted-stock-event/api.ts` | upsert inbound / batch insert / stock RPC wrap |
| entities | `src/entities/product-stock-event/api.ts` | packaging op / stock RPC wrap |
| features | `src/features/active-roast/model/useDeductPlanBatchStock.ts`, `useSaveRoast.ts`, `lib/roastedInbound.ts` | batch complete deduct / bulk inbound |
| features | `src/features/package-product/`, `src/features/blend-roasted/` | packaging / blend builders |
| features | `src/features/fulfill-order/`, `src/features/cancel-order/` | product stock via order RPCs |
| views | `src/views/active-roast/model/useRoastSaveFlow.ts` | save orchestration; F3 guard runs in `save_roast_op` |
| views | `src/views/schedule/hooks/useScheduleDayView.ts` | batch complete deduct |
| views | `src/views/history/ui/OutputWeightEditor.tsx` | output weight → inbound upsert |
| DB | migrations under `supabase/migrations/*stock*`, `*inventory*` | schema + RPCs |

Related agent docs: `docs/agent/active-roast-save.md`, `docs/agent/schedule-plan.md`, `docs/agent/sales-channels-orders.md`.
