# Network fault tolerance (agent)

**Audience:** coding agents
**Related:** `src/shared/lib/sentry.ts` (`retryUnlessClientRefusal`), `src/shared/lib/sidecar.ts`, `supabase/functions/_shared/channels/rate-limit.ts`, `supabase/functions/_shared/channels/run-lock.ts`, [Sentry by runtime](sentry.md), [Inventory architecture](../inventory-architecture.md)

Apply these rules when you add or change any call that crosses a process boundary: webview → Supabase, webview → sidecar, sidecar → machine, Edge Function → platform API, pg_net → Edge Function.

A change is done when the call has a deadline, its retry decision is explicit, a repeated or lost-response write cannot apply twice, and its failure is reported once.

## Enforced by checks

| Rule | Check | Scope |
|---|---|---|
| `fetch()` passes an options object literal with `signal` | ESLint `no-restricted-syntax` (`pnpm lint`) | `src/**`, `supabase/functions/**` (tests excluded) |
| `AbortSignal.timeout()` takes a named deadline, never a literal | ESLint `no-restricted-syntax` (`pnpm lint`) | `src/**`, `supabase/functions/**` |
| Supabase clients come only from `src/shared/lib/supabase.ts` or `_shared/auth.ts` (`createUserClient`, `serviceClient`), which carry the deadline fetch | ESLint `no-restricted-syntax` (`pnpm lint`) | `src/**`, `supabase/functions/**` |
| React Query `retry` is a predicate, never a literal count or `true` | ESLint `no-restricted-syntax` (`pnpm lint`) | `src/**` |
| `net.http_post/get/delete` sets `timeout_milliseconds` | `scripts/check-migration-net.mjs` (`pnpm check:harness`) | Migrations after `20261214130000` |
| Sidecar `urlopen`, `create_connection`, Modbus clients, `websockets.connect`, `requests`/`httpx` pass a timeout; `asyncio.open_connection` sits directly inside `asyncio.wait_for` | `src-tauri/sidecar/tests/test_network_deadlines.py` (`pnpm verify:sidecar`) | `src-tauri/sidecar/**` |

These rules have no suppressed call sites. Do not add entries to `eslint-suppressions.json` for them; fix the call instead. The only inline exceptions are the two client-owning modules.

## Deadlines: one region, worldwide users

The database runs in one region and the app is used worldwide. A healthy round trip from a far region can take several seconds, and a large read or RPC much longer. A deadline therefore detects a stalled connection; it is not a latency target.

- Take every value from the runtime's deadline module: `src/shared/lib/network-deadlines.ts` (webview) or `supabase/functions/_shared/http.ts` (Edge). Tune regions there, not at call sites.
- Current webview values: PostgREST/Auth reads 30 s per attempt, writes and RPCs 60 s, Edge Functions 60 s, long Edge Functions (`order-sync`, `order-dispatch`, `channel-products`, `channel-connect`) 180 s, R2 transfers 60 s.
- Current Edge values: one platform API attempt 15 s, OAuth grants 30 s, database reads 30 s and writes 60 s, Polar 20 s, Slack 5 s.
- A client deadline must be longer than the server-side budget it waits for (an Edge Function's run, the 150 s Edge request limit), so the server ends a slow run and reports it, not the client.
- A server-side deadline must be shorter than whatever holds a resource for it: a run lock's stale reclaim (10 minutes), the invocation budget (order-sync: 90 s), the Edge wall clock.
- Count retries before choosing a value. postgrest-js retries a failed GET three times (1 s, 2 s, 4 s) on its own, and React Query does not retry a timeout on top (`retryUnlessClientRefusal`), so a stalled read gives up after about 2 minutes. POSTs, including RPCs, are never replayed by the client.
- A timeout on a write means "outcome unknown". The mutation toast says so (`errors.requestTimedOut`) instead of inviting a blind retry, and timeouts are not reported as issues. Check `isRequestTimeoutError` before resubmitting a write that has no idempotency key.

## Review rules (not machine-checked)

### Deadline

- Combine a caller signal with the deadline (`withDeadline(ms, signal)`) instead of dropping either one. Pass React Query's `signal` from `queryFn` through.
- The Supabase client deadline lives in `global.fetch` of the owning module, not in each query. Override it per call only to make it shorter, as the discharge audit RPC does.
- Bound sidecar adapter connect and control calls inside the adapter. `RoasterManager` does not wrap `adapter.connect()` or `adapter.control()`.

### Retry

- Retry only transport failures, 429 and gateway 502/503 for writes. 500 and 504 can mean the write landed. Retry them only when a key or a read-back proves the write did not land.
- Honour `Retry-After`. Cap attempts and total wait inside the caller's budget.
- Add jitter when many clients retry against the same server.
- A mutation retries only if its write is idempotent (next section).
- Never retry an OAuth refresh grant. A rotated refresh token is spent on first use.

### Idempotency and ambiguous outcomes

- Every write that can be resubmitted carries a client-generated key that the database enforces with a unique constraint or `ON CONFLICT`. Examples: the roast session UUID, `reference_id` on stock events, the platform order id, the webhook event id. A 23505 on that key means "already done": converge, do not show a failure.
- Keep the key until the write is confirmed. A key that lives only in component memory is lost on remount or restart; persist it when the user can retry later (see the pending roast checkpoint).
- Read-modify-write on shared rows (order status, stock, tokens) runs in one RPC under `FOR UPDATE` or an advisory lock. Never compute a new value from a row read earlier in the handler and write it with a plain `.update()`.
- When an external call succeeds and the local write fails, the retry must detect the earlier success (for example `alreadyShipped`) instead of repeating the side effect.
- Machine commands are absolute values. Never add relative increments.

### Locks, claims and tokens

- Anything that refreshes or rotates platform credentials holds the connection's run lock (`acquireRunLock` / `acquireDispatchRunLock`) or an equivalent advisory lock. That includes product listing and connect paths.
- Every claim row (`status='running'`, webhook event claims, notification outbox leases) has a stale reclaim. Otherwise a killed invocation turns every redelivery into a "duplicate" acknowledgement.
- Release a claim on failure and return 5xx so the platform redelivers.

### Isolation and recovery

- Process connections independently (per-connection try/catch, `Promise.allSettled`). One platform must not stop another.
- A best-effort side effect (Slack, analytics) must not fail the primary operation or its webhook response. Queue it and retry separately.
- A connection that the system disables after repeated failures needs a defined way back: a half-open probe or a visible user action.
- Recovery that needs the user (reconnect a machine, retry a pending save) must be visible in the UI. Do not leave it to a log.

### Machine safety

- On disconnect, sidecar shutdown or reconnect, preserve recorded data and the machine safety checks. Before changing what the app writes to a machine when the link drops, check the preset's `disconnect_writes` and `watchdog` in `roaster_registry.py`. Verify it on the real machine; this repository cannot verify PLC behaviour.

### Reporting

- Report each failure once through the runtime helper ([Sentry by runtime](sentry.md)). Transport failures and expected 4xx are filtered from issues on purpose. Do not work around the filter with a second capture.
- Persist operational state where an operator can see it (`order_sync_runs`, `last_error`, `consecutive_failures`) when a background job fails.

## Tests

A mocked rejection does not test a timeout. For a new deadline, add a test where the call never settles and assert that it aborts and releases what it held (pending state, lock, claim).
