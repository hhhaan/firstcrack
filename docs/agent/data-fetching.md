# Data fetching and client state

The desktop app uses React Query with background refetch disabled by default. Invalidate affected queries after writes. Use optimistic updates for immediate feedback.

## Client state and hooks

- Store settings under `domain.field` keys using the [shared settings store](../../src/shared/lib/settings-store.ts). Debounce frequent writes by at least 200 ms and keep the localStorage fallback for web use.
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

```ts
onSuccess: (ownerId) => {
  void qc.invalidateQueries({ queryKey: orderKeys.all(ownerId) });
  void qc.invalidateQueries({ queryKey: productStockKeys.byUser(ownerId) });
}
```

Examples of correct multi-root invalidation:

- Fulfill/cancel: `src/features/fulfill-order/`, `src/features/cancel-order/`
- Roast save: `src/features/active-roast/model/useSaveRoast.ts` invalidates roast + inventory roots
- Plan writes: plan entity query helpers / `invalidateScheduledBatchQueries`

When a write touches stock **and** orders/plans, invalidate **all** relevant roots conservatively.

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

---

## Agent invariants

1. Never introduce `useEffect` + axios/supabase fetch in views.
2. Never call `refetch()` as the primary refresh after mutation — invalidate keys.
3. Never hardcode string query keys that bypass factories/roots.
4. Gate writes on `useActiveWorkspace().isWorkspaceReady` so empty `workspaceOwnerId` does not hit the wrong tenant.
5. Stock reads: prefer entity helpers / ensure* cache-first helpers over inventing parallel aggregations.
