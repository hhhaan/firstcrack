# Schedule / plan writes (agent)

**Audience:** coding agents  
**Date:** 2026-07-21

---

## Purpose

Day-based roast planning: `day_plans` + `roast_plan_batches` (+ recurrence rules). Completing a batch may deduct green stock. Starting a batch hands off into Active Roast.

---

## Primary trees

| Layer | Paths |
|-------|--------|
| Entity API | `src/entities/plan/api/day-plan.ts`, `day-plan-range.ts`, `plan-batch.ts`, `recurrence-rule.ts`, `materialize.ts`, `list-for-date-range.ts` |
| Queries | `src/entities/plan/queries.ts` |
| View | `src/views/schedule/` (`Schedule.tsx`, `ScheduleDayView.tsx`, `hooks/useScheduleDayView.ts`, `WeekView.tsx`, `MonthView.tsx`) |
| Work order | `src/features/roast-work-order/` (`WorkOrderModal`, `lib/compose.ts`, PDF under `ui/WorkOrderPdfDocument.tsx`) |
| Widgets | `src/widgets/add-batch-modal/`, `complete-batch-modal/`, `recurring-edit-scope-modal/`, `today-schedule-modal/` |
| Shared math | `src/shared/lib/batch-stock.ts`, `src/shared/lib/stock-calc.ts`, `src/shared/lib/rrule.ts` |
| Session handoff | `src/features/active-roast/model/batch.ts` (`planBatchHandoff`); post-save next-roast modal uses fresh `useDayBatches` / `getRemainingDayBatches` → `startBatch` |
| RLS | `supabase/migrations/20260722000000_plan_tables_rls.sql` (+ grant migrations) |

Key roots: `planQueryRoots` in `src/shared/lib/query-keys.ts`.

---

## Data model (mental)

- **day_plan**: one row per owner per calendar date. Opening a day only reads. The row is created when a write calls `dayPlanApi.getOrCreate` (add batch, move, materialize).
- **roast_plan_batches**: concrete (or exception) rows under a plan; progress = count of linked `roast_sessions`.
- **recurrence_rules**: RRULE masters; virtual occurrences expand client-side for ranges.
- **source**: `manual` (schedule UI, recurrences) or `orders` (written by `create_order_production_plan`;
  see [Order production plans](sales-channels-orders.md#order-production-plans)). Open slots of order
  batches reduce roasting requirements, so deleting or completing one changes the Orders card.
- Editing a **single occurrence** of a recurring series does **not** update the master in place — it **materializes an exception row** (`exception_type: 'modified'`).

See `planBatchApi.updateSingle` and `materializePlanBatch` in `src/entities/plan/api/`.

---

## Write flows

### Create / edit one-off batch

Creating or editing any batch requires a green bean for Single Origin, or a blend for either blend type. `startForRoast` also checks the latest batch row and rejects legacy plans with neither source before changing status or handing off to Active Roast.

1. Ensure day plan for date (`dayPlanApi.getOrCreate`)
2. `planBatchApi.create` or `updateSingle` without recurrence meta → direct UPDATE

### Edit single occurrence of recurring batch

1. Prefer `materializePlanBatch` / `updateSingle` with `recurrenceRuleId` + `originalDate`
2. Insert exception row with full snapshot fields — **do not** patch the virtual id as if it were a real PK

### Edit series

Use recurrence-rule merge APIs (`recurrenceRuleApi` / `mergeRecurrenceRuleMaster`) + scope modal (`recurring-edit-scope-modal`). Series edits are not the same code path as one-off UPDATE.

### Complete batch (schedule UI)

`useScheduleDayView` → complete modal:

1. Optional green deduct when `batchGreenNeededGramsFromBatch(batch)` > 0 (`src/shared/lib/batch-stock.ts`)
2. `useDeductPlanBatchStock` → `deduct_plan_batch_remaining(plan_batch.id)`: the server locks rule then batch (same order as `save_roast_op`), counts linked sessions, and writes green − and the roasted estimate for the rest in one TX (#891)
3. Status transition to done
4. If server returns `roast_already_deducted`, still allow complete (session path already took stock)

### Roast work order (read-only)

The day view's **Work order** button opens `WorkOrderModal` (assignee, hold and checklist per row are below): the selected day's batches in `order_index` order, minus skipped and cancelled-occurrence rows. Each row shows bean/lot, machine, done/total batches, input kg, target roasted kg (`size × yield`), expected loss, profile, the profile's reference roast time (blank when the profile has no source session, never estimated), notes and the linked orders. Linked orders come from `production_allocations` via `useBatchOrderAllocations` and show the platform order number and the roasted kg that row covers (a line can span batches), no buyer data. Cancelled or refunded orders stay listed but are struck through and marked closed; `orderChanged` invalidates the trace root so this follows status changes. Virtual recurrence ids are skipped for that read. Printing stays off while profiles or allocations are loading or failed, so a sheet never goes out without its orders or times.

- **Start** calls the day view's `handleStart`, the same path as a batch card. Nothing starts the roaster from an order or a work order by itself.
- **Download PDF** renders `WO-YYYYMMDD.pdf` (A4 landscape, checklist and sign-off lines) with lazily loaded react-pdf.
- Reorder, edit and complete stay on the batch cards.

**Actual column (plan vs actual).** `useBatchSessions` (plan entity) reads the saved roasts of the day's real batch ids (`plan_batch_id`, input, measured output, roast level). Its key nests under `roastSessionQueryRoot(owner)`, so saving, weighing, correcting or deleting a roast refreshes it without a new cache event; the rows carry no `status`, so optimistic history patches leave them alone. `composeActual` sums output with `computeRoastWeights` (weighed output, or the same roast-level estimate the session's roasted inbound carries), reports loss over weighed roasts only, and gives a shortfall or surplus against `target × batch_count` only once every slot is roasted and weighed (`~` and "not weighed" otherwise). A `done` batch with fewer saved roasts than slots was completed through `deduct_plan_batch_remaining`, which books a batch-referenced estimated inbound the row cannot read; those slots show as "completed without a saved roast" and the row gets no verdict. A failed roast read raises the load alert but does not block printing (the PDF carries no actuals). It writes nothing: output is entered on the saved roast in History (`correct_session_output_weight`, which refreshes the roast inbound). A shortfall reopens the order demand in roasting requirements and a top-up batch is allocated to the same line (see sales-channels-orders); a surplus stays as roasted stock.

### Work order state (assignee, hold, checklist)

`roast_batch_work_states` (migration `20261221130000`) holds one row per plan batch: `assignee_id`, `hold_reason` with `held_at`/`held_by`, and `checklist` (stable keys `preheat`, `lot`, `profile`, `weigh`, `clean`; labels are translated at render time). It sits beside `roast_plan_batches` so the batch `status` CHECK stays `pending | in-progress | done | skipped`.

- **Owner and assignee**: `trg_derive_work_state_owner` derives `user_id` from the batch's day plan and refuses a changed `plan_batch_id`. It is named to fire before the gate triggers (BEFORE triggers run in name order), and `authenticated` has column grants only for `plan_batch_id`, `assignee_id`, `hold_reason` and `checklist`, so a client can neither send `user_id` nor forge the hold stamps. An assignee must be the owner or a member of the owner's organization (`is_workspace_member`). There is no DELETE grant; the row goes with its batch.
- **Gates**: the same `enforce_profile_writable` and `private.enforce_starter_paid_feature` triggers as the batch and ledger tables, so read-only, expired and starter workspaces cannot write it. No new plan gate.
- **Hold**: never changes the batch status, `order_planned_roasted_grams` or any ledger. `trg_refuse_start_of_held_batch` raises `batch_on_hold` only for a start: a write to `in-progress` that changes the status, or that changes nothing else (the start path writes status alone, also for the next roast of a multi-roast batch). Session saves, progress sync, `done` and edits that change other fields are never blocked, so a hold stops new starts and not roasts that already happened. `batch_count` is generated and reads NULL in a BEFORE trigger's NEW, so the comparison leaves it out. `startForRoast` reads the hold first and throws `BatchOnHoldError`; the day view alerts it without a Sentry report because the message holds the user's reason. Release is manual only; nothing restarts a batch after release.
- **Assignee names**: `useWorkspaceMembers` (organization entity) lists members by display or business name only, never email, because the name is printed on the PDF.
- **Virtual occurrences**: saving a state on a recurrence occurrence materializes it first through `resolveForRoast` (no status change). `batchWorkStateChanged` then invalidates the schedule reads so the modal picks up the real id.
- Failed or reworked roasts are per session, not per batch row: see QC disposition below.
- Local SQL test: `supabase/tests/roast_batch_work_states.sql` on the stub fixture.

### QC disposition (per saved roast)

`roast_qc_events` (migration `20261221150000`) is the append-only history of `pass` / `fail` per roast session; the latest `seq` is current. Clients only SELECT it (RLS `has_workspace_access`); every write goes through `record_roast_qc(p_event_id, p_session_id, p_decision, p_reason)` (SECURITY DEFINER, explicit workspace check, session locked first like `correct_session_output_weight`).

- **Ledger**: fail books `write_off` of the session's own `roast_inbound` grams (bean or blend from that row); a pass after a fail books the net written-off grams back as `adjustment`. A repeated fail or pass books nothing. Reference = the QC event id, so `roasted_adjust_ref_unique` holds and a replay of the same id returns the stored result (`useRecordRoastQc` keys the id to the payload). The read-only and starter triggers on the ledger and on `roast_qc_events` still fire through the RPC. No order-integration gate.
- **Refusals**: `qc_reason_required`, `qc_no_inbound` (a slot closed by completing the batch has only the batch estimate; a roast saved afterwards gets its own inbound once weighed, so the message asks to weigh first), `qc_event_conflict`, `access_denied`. A short balance is not a refusal (negative inventory policy): the fail is recorded, `stock_after` comes back below zero and the user is told the coffee was already packaged or blended.
- **Lock while failed**: see the QC lock in the inventory architecture guide. History edits and deletes surface it through the global `roast_qc_failed` toast.
- **Work order**: the details row lists each saved roast with input → output and Pass / Fail / Undo fail (fail asks for a reason, kept only in QC history, never logged). `composeActual` leaves failed roasts out of output and counts them as `failedSessions`, so a row shows the shortfall a fail leaves. The write-off lowers roasted stock, roasting requirements reopen the order demand and a rework batch is planned and allocated like any top-up. Decisions refresh roasted stock, requirements and alerts (`roastedOutputChanged`).
- Not built: a pre-decision QC hold on stock, QC on the batch-level estimate, automatic write-off of packaged product.
- Local SQL test: `supabase/tests/roast_qc_dispositions.sql` on the stub plus `supabase/tests/fixtures/roast_qc_fixture.sh` (real ledger constraints and the real inbound, correction and delete functions sliced from their migrations).

### Handoff to Active Roast

Set `planBatchHandoff` on `useRoastSessionStore`. Save path in Active Roast may deduct with **session** ref — `save_roast_op` checks the linked batch's existing deduction atomically (F3; see inventory + active-roast-save docs).

---

## Stock coupling invariants

1. Complete-batch green ref = **`plan_batch.id`**. Session save ref = **session id**. Never invent a third ref scheme.
2. Deduction grams for complete-batch use **remaining** sessions only (`batch_count - completed_sessions`), not full `batch_count` if some sessions already roasted.
3. Reserved green stock for UI uses the same remaining-session math (see inventory architecture).
4. Plan/trial gates: writes may be blocked by plan readonly / monthly batch caps (`src/shared/lib/features/` — `plan-matrix.ts`, `useWriteAccess.ts`) — honor server errors from batch gates.

---

## Agent do / don't

**Do**

- Route all plan CRUD through `src/entities/plan/`
- Invalidate `planQueryRoots` / plan query helpers after writes
- Use `workspaceOwnerId` for every plan query

**Don't**

- UPDATE a recurring virtual occurrence in place
- Bypass server F3/C2 guards when completing a batch or saving linked roasts
- Put schedule business logic into widgets without entity APIs
- Bypass RLS with service-role from the desktop app
