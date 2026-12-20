# Network fault tolerance (agent)

**Audience:** coding agents
**Related:** `src/shared/lib/sentry.ts` (`retryUnlessClientRefusal`), `src/shared/lib/sidecar.ts`, `supabase/functions/_shared/channels/rate-limit.ts`, `supabase/functions/_shared/channels/run-lock.ts`, [Sentry by runtime](sentry.md), [Inventory architecture](../inventory-architecture.md)

Apply these rules when you add or change any call that crosses a process boundary: webview → Supabase, webview → sidecar, sidecar → machine, Edge Function → platform API, pg_net → Edge Function.

A change is done when the call has a deadline, its retry decision is explicit, a repeated or lost-response write cannot apply twice, and its failure is reported once.

## Enforced by checks

| Rule | Check | Scope |
|---|---|---|
| `fetch()` passes an options object literal with `signal` | ESLint `no-restricted-syntax` (`pnpm lint`) | `src/**`, `supabase/functions/**` (tests excluded) |
| React Query `retry` is a predicate, never a literal count or `true` | ESLint `no-restricted-syntax` (`pnpm lint`) | `src/**` |
| `net.http_post/get/delete` sets `timeout_milliseconds` | `scripts/check-migration-net.mjs` (`pnpm check:harness`) | Migrations after `20261214130000` |
| Sidecar `urlopen`, `create_connection`, Modbus clients, `websockets.connect`, `requests`/`httpx` pass a timeout; `asyncio.open_connection` sits directly inside `asyncio.wait_for` | `src-tauri/sidecar/tests/test_network_deadlines.py` (`pnpm verify:sidecar`) | `src-tauri/sidecar/**` |

Call sites that predate the rules are listed in `eslint-suppressions.json`. They are a fix backlog. Fix them instead of copying them. Never add entries by hand or raise a count. After a fix, run `pnpm exec eslint src supabase/functions --prune-suppressions` and commit the smaller file.

## Review rules (not machine-checked)

### Deadline

- Give every request a deadline that is shorter than whatever waits for it: UI pending state, a run lock's stale reclaim (10 minutes), the invocation budget (order-sync: 90 s) or the platform wall clock.
- Combine a caller signal with the deadline (`AbortSignal.any([signal, AbortSignal.timeout(ms)])`) instead of dropping either one.
- A Supabase client deadline belongs in `createClient` options (`global.fetch`, `db.timeout`), not in each query.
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
