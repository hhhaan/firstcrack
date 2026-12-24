# Data fetching and client state

The desktop app uses React Query with background refetch disabled by default. Invalidate affected queries after writes. Use optimistic updates for immediate feedback.

## Client state and hooks

- Store settings under `domain.field` keys using the [shared settings store](../../src/shared/lib/settings-store.ts). Debounce frequent writes by at least 200 ms and keep the localStorage fallback for web use.
- Add a roast-screen setting as one entry in the [roast setting fields](../../src/features/active-roast/model/roast-settings.ts). The type, the default and the load/edit rule come from that entry, and the settings screen reads numeric limits from it. Put a rule there only when it reads its own value; rules that read another field or a retired key go in `crossFieldRules`. A changed [pinned snapshot](../../src/features/active-roast/model/roast-settings.pin.test.ts) means saved settings load differently, so review each changed line before updating it.
- Keep Zustand stores in `src/shared/store/` or `entities/<slice>/model.ts`. For persisted lists, prefix keys with `fc_`, exclude transient fields with `partialize` and reconcile rehydrated state with `merge`. Keep auth, live roast sessions and sensor state in memory.
- Place hooks by responsibility within a slice. Use `model` for domain state, `lib` for reusable utilities, `api` for queries and mutations, and `ui` for local render state.

## Primary paths

| Concern | Path |
|---------|------|
| QueryClient defaults | `src/main.tsx` |
| Supabase client (server data) | `src/shared/lib/supabase.ts` |
| Sidecar HTTP (localhost) | `src/shared/lib/sidecar.ts` |
| Cross-slice key roots | `src/shared/lib/query-keys.ts` |
| View error isolation | `src/shared/ui/ErrorBoundary.tsx` (used from `src/App.tsx`) |
| Entity reads | `src/entities/<slice>/queries.ts` |
| Entity writes / raw IO | `src/entities/<slice>/api.ts` |
| Feature mutations | `useX` hooks in `src/features/<action>/` |

## Global QueryClient invariants

Typical defaults (confirm in `src/main.tsx`):

- `staleTime: Infinity` — successful data is never auto-stale
- `gcTime: Infinity` — keep caches across tab switches
- `refetchOnWindowFocus: false`, `refetchOnReconnect: false`
- Retry: skip 4xx; limited retries for 5xx/network

**Why:** background refetch hurts desktop UX. Mutations **must** call `invalidateQueries` for every affected root. `refetch()` after mutation is forbidden by project rules.

---

## Key factories

### Overlapping History edits

`entities/roast/historyOptimistic.ts` owns a journal per QueryClient/workspace.
Failed operations are removed and surviving patches are replayed from the shared
baseline, so a failed field cannot restore a workspace-wide stale snapshot over
another edit. Explicit query successes refresh that baseline and reapply pending
patches. All affected invalidations are retained until the edit group settles;
new edits wait for final reconciliation. Server data determines final same-field
write order; the journal does not serialize transport writes.

`invalidateRoastSessionQueries` uses the default refetch type: observed reads refetch at once, and
unobserved ones (other History pages, the dashboard while another view is open) only keep the
invalidated mark and refetch on their next mount. A manual cache write normally clears that mark,
so every journal write goes through `writeCache`, which restores it and never re-creates a removed
key. Do not write session caches with a bare `setQueryData`.

Bean-origin edits compose bean persistence with this journal through
`features/update-roast-bean-origin`, keeping cross-entity orchestration out of views
and entities. Tests use a real QueryClient with deferred write promises.

Entity factories compose from shared roots so partial invalidation stays consistent.

```ts
// src/shared/lib/query-keys.ts (illustrative)
inventoryQueryRoots.beanStockSummaries  // ['bean-stock-summaries']
inventoryQueryRoots.roastedStock
inventoryQueryRoots.productStock
planQueryRoots.day | batches | rangeBatches | ...
orderKeys.all(userId)
orderKeys.requirements(userId)
dashboardKeys.all(userId)
```

Rules:

- Put only **cross-slice** roots in `query-keys.ts`
- Entity-private keys stay in that entity's `queries.ts`
- Always key by **workspace owner id**, not auth user when in a team workspace

---

## Mutation → invalidation pattern

Inline History inputs refresh untouched drafts from the stored value. A locally edited value keeps its original baseline; a conflicting incoming value blocks saving and preserves the draft until Escape or reopening. Normalize a submitted value before the optimistic update so formatting changes do not look like external conflicts.

Recorded-note inputs follow event IDs, including when another edit removes an earlier array row. Profile forms submit only fields and source selections changed since opening; unrelated refreshed fields are not resubmitted. Bean-modal stock-summary refreshes update an untouched stock field without resetting the rest of the form; opening, closing, or changing the initial form data retains its existing reset behavior.

A write that crosses slices names its domain event in `src/shared/lib/cache-events.ts` and does not spell the key list itself. A new read of that data is then added in one place.

| Event | Call | Covers |
|---|---|---|
| A roast moved stock (save, delete, charge correction) | `roastStockMoved(qc, ownerId)` | green summaries (list and per bean), green events, roasted stock, alert recompute |
| Same keys without the alert RPC (failed write, caller recomputes itself) | `invalidateRoastStock(qc, ownerId)` | the four stock keys |
| Order created or edited | `orderChanged(qc, ownerId)` | orders, roasting requirements |
| Order change that moved product stock (fulfil, cancel, channel sync) | `orderStockMoved(qc, ownerId)` | the above plus product stock |
| Green bean or blend edited | `catalogChanged(qc, ownerId)` | roast sessions (they join the name and origin) |
| Plan batch or its progress changed | `invalidateScheduledBatchQueries(qc)` | day/range batches, week/month summaries, green summaries |

```ts
onSuccess: (ownerId) => void orderStockMoved(qc, ownerId),
```

Keys private to one slice (`salesChannelKeys`, `orderDispatchKeys`) stay in that slice's mutation. Roast-session reads still go through `invalidateRoastSessionQueries`, inside `finishOptimisticRoastSessionEdit` when the write is optimistic. When a write fits no event, add the event instead of an inline list.

Still inline (single-slice or product/roasted-stock writes): `useSetOutputWeight`, `useSetRoastLevel`, `usePackageProduct`, `useAdjustStock`, `useBlendRoasted`, the first-pass block in `saveRoastCore`.

---

## Error boundary architecture

```
QueryClientProvider
  └── ViewErrorBoundary  (per view in App.tsx)
        └── QueryErrorResetBoundary
              └── ErrorBoundary → view tree
```

- One view failure must not take down sidebar or other views
- "Retry" resets the query error state then remounts; with `staleTime: Infinity` there is no silent auto-recovery

---

## Exceptions to infinite staleTime

Override per query only when server drift is user-visible before the next mutation (e.g. weather, coffee futures). Prefer documented TTLs next to the query.

Inventory stock reads (bean summaries, inventory alerts, roasted stock, product stock and their histories) use `staleTime: 60_000` + `refetchOnWindowFocus: true`: another PC or teammate changes stock without a local mutation. `createAppQueryClient` makes the focus manager listen to window `focus` as well as `visibilitychange`, because a desktop window stays visible while another app has focus.

Lifetime roasting totals (`useRoastTimeDays`, Settings > Roasting stats) use `refetchOnMount: 'always'`: teammates' roasts have to count when the page opens. `get_roast_time_days` returns one jsonb array of local days, since a row set stops at the PostgREST limit of 1000. Its roast time must stay equal to `deriveRoastMetrics` in `src/shared/lib/roast-delta.ts` (Drop, then End, then `duration_seconds`); change both together and run `supabase/tests/roast_time_days.sql`. The total last shown is kept per device and workspace in `roastStats.lastSeen`, and only written once the fetch is idle.

---

## Agent invariants

1. Never introduce `useEffect` + axios/supabase fetch in views.
2. Never call `refetch()` as the primary refresh after mutation — invalidate keys.
3. Never hardcode string query keys that bypass factories/roots.
4. Gate writes on `useActiveWorkspace().isWorkspaceReady` so empty `workspaceOwnerId` does not hit the wrong tenant.
5. Stock reads: prefer entity helpers / ensure* cache-first helpers over inventing parallel aggregations.

## Navigation memory

`shared/store/navigation.ts` keeps the last selected profile, History detail, and Schedule date/day-week-month view in memory for the running app. It does not persist them or put them in the URL. History filters, sort, page and page size live in a view-local store (`views/history/hooks/useHistoryFilters.ts`) keyed by workspace owner, so they survive leaving the screen and read as defaults for another workspace; checked rows stay component state and clear on leaving. `main.tsx` binds synchronous auth/workspace subscriptions that clear this screen memory when the user or selected workspace changes. Schedule starts on today at its first visit after startup or reset.

Settings open/close keeps the current History detail and its profile return destination. Ordinary sidebar navigation keeps the detail but drops its profile return destination; explicit Back clears the detail. Profiles always remembers its latest selection, including a selection made after returning from History, and falls back when a selected profile is deleted.

History restores a selection outside the current page with `useRoastSession`, scoped to the workspace owner in both its query key and API filter. Opening a detail alone does not enable the full-list query. Missing or no-longer-completed records clear the selection; temporary query errors keep it for retry.
