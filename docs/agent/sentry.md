# Sentry (agent)

**Audience:** coding agents
**Related:** `src/shared/lib/sentry.ts`, `supabase/functions/_shared/sentry.ts`

Add a report in the same change when a path can fail after the user already did the right thing: save, connect, RPC, edge handler, machine write, process spawn.

Done when that path has exactly one report, tagged with a fixed code, and expected refusals are left to the existing filter.

## Already wired

One project. Split only by tag `runtime`: `webview` | `tauri` | `sidecar` | `edge`. Release `first-crack@<app version>`. Do not init a client or add a DSN.

### Temporary organization until 2027-01-01

From 2026-12-09 the app reports to a temporary organization (`first-crack-december-2026`, project `fc`). On 2027-01-01, move it back to the original organization:

1. In `src/shared/lib/sentry.ts`, `src-tauri/src/sentry_config.rs`, and `src-tauri/sidecar/sentry_config.py`, restore the DSN from the `기존 DSN` comment above `SENTRY_DSN`, then delete the comment.
2. In `.github/workflows/release.yml`, change `secrets.SENTRY_AUTH_TOKEN1`, `SENTRY_ORG1`, and `SENTRY_PROJECT1` back to the names without `1`. That means 9 references and 3 `check` labels.
3. After a release built with the original secrets succeeds, delete the GitHub secrets `SENTRY_AUTH_TOKEN1`, `SENTRY_ORG1`, and `SENTRY_PROJECT1`.

The original secrets (`SENTRY_AUTH_TOKEN`, `SENTRY_ORG`, `SENTRY_PROJECT`) were not modified. The Edge `SENTRY_DSN` Supabase secret was not switched, so Edge still reports to the original organization.

Sidecar reporting is on when packaged or spawned by Tauri, or with `SIDECAR_SENTRY_SMOKE`; `SIDECAR_DISABLE_SENTRY` wins.

## Machine incident triage

Filter to `environment:production` and the affected release. Check individual events within
an issue. Several outages can share a fingerprint, and one outage can produce several events.
The duplicate window sends a fingerprint once per 10 minutes, so a flapping link shows one
failure, and a later event carries `duplicates_suppressed` for the repeats in between.

| Signal | Operator action |
| --- | --- |
| `event:machine_link_incident outcome:opened phase:roasting` | Check immediately. The operator saw a link warning during a roast. Inspect the source, reason, last healthy sample age and detection history. |
| `event:connection_prolonged` | Check for a later `connection_recovered` with the same incident ID. After 60 seconds, another failure or a cached reading during a reported outage triggers one warning. This requires continued polling or retries. |
| `event:connect_failed`, `event:first_read_failed`, `event:read_failed_disconnected`, `event:reconnect_failed` | Compare protocol, failure stage and reason across releases. Separate initial connection failures from failure to read after connecting. Check the attachment when present. |
| `event:webview_process_exited` | The page process died. For `window:main` the app shows a native dialog, and automatic actions and recording stop until a restart. `reason` and `exit_code` come from WebView2; macOS reports neither. Check `phase` for a live roast. |
| `event:app_stall` | Part of the app went quiet for at least 2.5 seconds. Read `layer` with the table under "Which part stopped". |
| `event:auto_detection_blocked` | Inspect charge/drop, phase, reason and recent decisions. A blocked machine signal alone does not establish a missed physical event. |
| `event:auto_detection_missed` | A manual mark followed a recent candidate or repeated poor samples. Check the attachment and recent decisions before treating this as a detector failure. |

`connect_failed` and `reconnect_failed` are warnings when the adapter found no device
(`DeviceNotFound`, currently Aillio R1/R2) and no Charge has reached the sidecar on this connection.
Tag `roast_active` records that state. It turns on at Charge (`/start`) and off at `/reset`, which
the webview sends right after Drop, or at the next connect or disconnect. A drop during reads, such as USB
Errno 19, stays an error. Level does not change the fingerprint.

Modbus connect tries three times, one second apart. pymodbus drops the socket error, so after
the last TCP failure the sidecar opens one plain socket and chains its error to `connect_failed`.
The reason is then `timeout`, `connection_refused` or `unreachable` instead of `disconnected`.
A timeout whose message says a probe connected means the handshake was slower than 0.25 seconds.
A serial failure opens the port once with pyserial and chains that error, such as a missing or busy port.

Compare the sidecar `connection_incident.incident_id` with the optional sidecar incident ID in
the webview event details. These transient IDs stay out of fingerprints. A failed HTTP poll
can leave the UI without an ID from the sidecar. In that case use the UI incident and timestamps,
and check for sidecar readiness or process exit events before attributing it to hardware.

Treat a UI recovery and a fresh sensor acquisition separately. The UI can accept a retransmitted
temperature. The sidecar waits for a validated new sample after reconnect. Compare elapsed time
with `transport_restored_ms` to see how long readings took to resume. Missing recovery can also
mean the app closed, the operator disconnected, or telemetry failed. Confirm impact before outreach.

Charge and Drop decisions leave breadcrumbs. UI incidents include up to 20 recent decisions
from the last minute, without raw temperature values. Disabled detection and signals outside
the relevant phase do not open issues. Repeated blocked signals with the same kind and reason
are limited to one report per minute. A missing signal cannot be inferred from silence alone.

## Reading the connection timeline

Start with the event time. Each `age_ms` is relative to that event. Compare the
webview's `machine_environment` with Python's `connection_environment` for the same
incident. A gap in either stream can mean that process stopped making observations.

| Question | Evidence and limits |
| --- | --- |
| Did the serial adapter move? | Check `serial_presence`, `serial_history`, `serial_sample_age_ms` and `serial_scan_pending`. A channel can disappear between observations. A unique device match at another port is diagnostic only. The app never switches ports based on this observation. |
| Was a USB channel lost? | Check `phidget_channels` for attach/detach transitions or `usb_failures` for Bullet driver errors. A remote Phidget detach can originate on the network. A busy device or access error alone does not establish an unplug. |
| Which part slowed down? | Compare the app's local `/temperatures` and `/status` durations with the sidecar's `adapter_io` read and connect durations. The latter include adapter work. Neither measures network round-trip time alone. The browser online flag only describes the host's connectivity estimate. |
| Did the computer sleep? | Check native sleep duration and the observation window on macOS or Windows. The app compares a clock that advances through sleep with one that counts awake time. A delayed app tick or sidecar `clock_gaps` entry alone can also reflect scheduling delays or wall-clock adjustments. |

These histories are bounded and use existing requests and host ticks. Serial discovery
runs separately from device reads. Physical identifiers used to compare ports stay
in memory and are excluded from these histories. No additional machine command or
network probe is required. Check whether a sample predates the failure before using it.

## Machine alerts in Slack

The production desktop calls `notify-machine-incident` independently of Sentry. The
[First Crack #machine-alerts channel](https://first-crackhq.slack.com/archives/C0CS2KJDA4W)
receives a warning when a real machine loses its link during a roast, one escalation
after 60 seconds without a fresh reading, and a recovery with elapsed time. Match the
incident reference against the webview event. Use Sentry for details and keep sensor
attachments, device addresses, operator emails and raw exception text out of Slack.

Delivery requires a running signed-in app and connectivity. A manual disconnect,
machine replacement or account switch can end tracking without a recovery. Pending
messages live in memory. Check Edge logs if an expected alert is missing. A database
claim records a send attempt, not confirmation that Slack displayed it. Replaying
the same transition after an ambiguous webhook response is suppressed.

Provision `MACHINE_SLACK_WEBHOOK_URL` separately as a Supabase server secret using
an incoming webhook bound to the public `#machine-alerts` channel (`C0CS2KJDA4W`) in
the First Crack workspace (`T0B5C2586RX`). Verify the channel in Slack before saving
the secret. Edge deployments never create or overwrite it. Never copy the release
notification secret into it or export it to the desktop build. Releases keep their
existing `#slack-bot` destination; signup, billing and roast saves keep their separate
`SLACK_WEBHOOK_URL` destination in `#general`.

The function reads only the dedicated secret. If it is missing or invalid, the
request fails before claiming or sending the alert, with no fallback channel.
Unrelated Edge deployments do not depend on this secret. An anonymous boot probe
does not verify its presence or channel binding.

Before shipping the desktop client, verify both the Edge deployment and the
`claim_machine_incident_notification` migration. The anonymous boot probe checks
function startup only. On an approved test roast, check the opening, 60-second
escalation and recovery in the channel, then confirm a short interruption skips
escalation. A missing Sentry event does not stop Slack delivery.

## Machine read diagnostics

For the shared [Codex and Claude Code workflow](../../.agents/skills/fc-repro/SKILL.md), run from the repository root with dependencies and Playwright Chromium installed.

```sh
pnpm repro <32-hex-event-id>
pnpm repro "/path/to/fc-sidecar-v1.json.gz"
```

The runner starts a private Chromium session against the current checkout. Append `--headed` to watch. The runner uses a temporary local copy of the decoded frames and removes it on normal exit. Keep downloaded files outside the checkout. Review `summary.json` and the screenshots in the printed `artifacts/first-crack-repro-*/` directory, then remove them when the investigation is complete. These files can show temperature data.

Replay feeds the UI the latest available frame at each poll. It holds the last state briefly for the connection warning. Check the sampled frame count before interpreting the outcome. The replay uses mock authentication, database and device responses. No actual hardware commands or hosted writes are needed.

The local file works offline. Event lookup uses a [Sentry project read token](https://docs.sentry.io/api/events/list-an-events-attachments/) (`project:read`) in the calling shell's `SENTRY_AUTH_TOKEN` or `SENTRY_ACCESS_TOKEN`. Keep it out of source, arguments, Vite variables and agent prompts. Set `SENTRY_ORG` and `SENTRY_PROJECT` for the event's original project. Defaults are `first-crack-december-2026` and `fc`. Update the defaults in `scripts/repro-input.mjs` when the organization changes. Download access also depends on the project's attachment permissions.

The Python sidecar adds `fc-sidecar-v1.json.gz` to an existing `read_failed_disconnected`, `first_read_failed`, `slow_sensor_read` or `reconnect_failed` event when relevant frames are available. It keeps up to 30 seconds and 128 frames in memory. The gzip limit is 32 KiB and the JSON limit is 64 KiB. Attachment failures leave error reporting and sensor polling intact. Repeated attachments of one event type have a 60-second cooldown across automatic reconnects. Older releases, cooldown, expired recordings or exhausted attachment quota can leave an event without a file.

The only frame fields are relative milliseconds, displayed BT, ET, RoR, stale and reconnecting flags. Temperature history may reveal roasting technique. Treat it as customer data. The attachment has its own field allowlist because the event scrubber does not sanitize arbitrary binary payloads. Never include device addresses, identifiers, control commands or free text. This uses Sentry event attachments without enabling Session Replay or adding an R2 upload.

## Automatic Charge and Drop replay

For a suspected missed automatic mark, select the webview event with
`fc-auto-detection-v1.json`. Use the same read-only attachment credentials as above
or replay a downloaded file offline.

```sh
pnpm repro:auto <32-hex-event-id>
pnpm repro:auto "/path/to/fc-auto-detection-v1.json"
```

Blocked signals and suspected misses share a one-minute attachment limit per kind within a capture session.
The recording covers up to 30 seconds of raw sensor input and detector operations, capped at 256 rows and 24 KiB.
It can include unsmoothed BT and ET, relative sample times, signal states, phase,
detector settings and reset points. Treat this as customer data. Keep it outside
the checkout and out of Slack. Replaying the recorded operations tests how the
current detector evaluates those samples. Missing earlier history, different code
versions and a deliberate manual mark limit what can be inferred about the incident.
The existing `pnpm repro` command still handles the separate sidecar display recording.

## Environment

Every event carries tag `webview.version` (WebKit build on macOS, WebView2 on Windows), added in Rust `scrub_event`; webview events pass through it too. `os.version` is the real OS version from the Rust SDK; the webview User-Agent is frozen and removed.

Once per device per local day, after sign-in, `src/shared/lib/environmentReport.ts` sends an info event: search `event:environment_snapshot`. Tags `os.release`, `display.dpr`, `font.smoothing`; contexts `native` (engine, `AppleFontSmoothing`, monitors from the `environment_snapshot` command), `os_env`, `display`, `preferences`, `fonts` (FontFace load status), `title_widths` (36px "Machines" layout width with Inter opsz auto, opsz off, and `FC Title`; equal `inter_auto` and `fc_title` mean the engine resolves Inter's opsz axis like current WebKit). No hostname or user text. A failed collection retries on the next launch.

### Which part stopped

A frozen webview and a frozen PC cause the same request timeout in the webview, so the desktop host
(`src-tauri/src/stall_watch.rs`) times each layer. Every 250 ms a plain thread checks its own lateness,
native sleep, the UI thread, the poll clock and the webview's answer (`ack_poll_tick`) to each tick.
It reports the most upstream layer that was silent for 2.5 seconds or longer and for at least half of the
longest silence, so a short hiccup does not take the blame for a long webview freeze.

| `layer` | Meaning |
| --- | --- |
| `webview` | The host was healthy and page JavaScript did not answer. A modal browser dialog looks the same. |
| `host_ui` | The host's UI thread was stuck. The webview cannot receive ticks meanwhile. |
| `host_tick` | The host ran, but its async runtime did not emit ticks. |
| `app` | The whole host process was not scheduled while the sidecar was. |
| `pc` | The host and the sidecar were both not scheduled over the same time. |
| `app_or_pc` | As above, but the sidecar did not answer `GET /process-gaps`. |
| `sleep` | The computer slept. |

The `app_stall` context has the longest silence of each layer in milliseconds. One event covers one stall
and is sent after it ends. A stall still open after 60 seconds is sent once with `ongoing: true`, so its
length is a lower bound. A stall is a warning during a roast and info in other live phases. In `idle` it
stays a breadcrumb. A stall that ends with the app or the PC going down is not reported.

Windows idle sleep is held off outside `idle` for up to two hours after the last phase change
(`keep_awake.rs`). Closing the lid, choosing Sleep and forced restarts still suspend the PC.

## Dropped

AbortError, user cancel, opaque network, HTTP 4xx except 429 (edge: anything under 500). Do not blanket-capture polling (`useSidecarPolling` temperature fetch, per-tick BBP writes, `persistLive`).

| Runtime | Entry | Capture |
|---------|--------|---------|
| Web | `src/shared/lib/sentry.ts` (import from `main.tsx`). PROD on. DEV only when `VITE_SENTRY_SMOKE=true\|1` | `captureActionable` via the helpers below |
| React Query | `src/shared/lib/createAppQueryClient.ts` | `QueryCache` / `MutationCache` → `reportReactQueryError` |
| React render | `reactRootOptions` in `main.tsx` | Only path for render errors. `ErrorBoundary` does not capture |
| Sidecar | `src-tauri/sidecar/sentry_config.py` | `RoasterManager._capture_hardware_error` |
| Rust | `src-tauri/src/sentry_config.rs` + `tauri_plugin_sentry` | `sentry::capture_message` / `add_breadcrumb` in `lib.rs` |
| Edge | `supabase/functions/_shared/sentry.ts` | No-op without the `SENTRY_DSN` secret |

`beforeSend` / `before_send` is the only scrubber. Do not scrub at the call site.

## Duplicate window

Webview `beforeSend` and sidecar `before_send` send each fingerprint at most once per 10 minutes
(`DUPLICATE_WINDOW_MS`, `DUPLICATE_WINDOW_S`), at every level. Events without a fingerprint are keyed
by exception type and value, or by message, with digits ignored. The next event sent for that key
carries `duplicates_suppressed` and `duplicate_window_s` in extra. The window is in memory per process,
holds at most 512 keys and restarts with the app or sidecar. Edge and Rust have no window: Edge reports
per request, and Rust reports only terminal failures. The exception is
`app_stall`, which keeps its own 10-minute window per layer and phase and sends `reports_held_back`.

The sidecar checks the window before its hardware capture, so a suppressed failure also skips the
Slack hardware notification and becomes a `(rate limited)` breadcrumb. `connection_recovered` is sent
only when that incident's failure event was sent or it was reported as prolonged.

Give a new report a fingerprint that is stable across occurrences. A random suffix in the message is
fine, because the window uses the fingerprint.

## Web

Query or mutation — the cache reports it. Set meta and stop:

```ts
meta: { feature: 'history-qc', rpc: 'set_session_charge_weight' }
```

Use `table` instead of `rpc` for a table write. `feature` is a fixed code. `silentError` only hides the toast.

A `catch` that never reaches those caches (file IO, Tauri command, fire-and-forget):

```ts
logger.capture(error, { feature: 'export-csv' });
```

Import `logger` from `@shared/lib/logger`. Keys other than `feature`, `rpc`, and `table` land in extra, not tags.

No second call when the same error already reports: React Query `onError`, React root handler, or sidecar HTTP with `sentryReported` (502/400 included).

Active Roast gas-off diagnostics: search `feature:machine-control "Gas-off feedback was not observed"`.
After an acknowledged heater-zero write, a five-second window without fresh zero Heat feedback
produces one warning and an operator toast. This is an observation window, not a machine failure deadline.
`reason` distinguishes `nonzero_feedback` from `feedback_unavailable`; extra includes the batch,
command ID/sequence, origins, attempt count, acknowledgement latency, and at most 20 feedback samples.
Retries share the window. Session/connection changes and superseding heater writes clear it.
This monitor neither retries commands nor stops Replay. It does not read the PLC target register or prove flame state.

Heater retry outcomes: search `event:replay_delivery_result` or `event:manual_heater_delivery_result`.
After an initially failed delivery,
the existing retry loop emits one info event: `recovered`, `exhausted` (three total attempts),
`cancelled` (ownership ended), or `retry_unavailable`. Extra includes the logical target, total
delivery attempts, last applied response, elapsed milliseconds, session ID, and connection epoch.
These are message events, independent of the 10% trace sampling. Distinct delivery results survive
SDK dedupe and group by outcome; the duplicate window keeps one per outcome per 10 minutes. The original request/hardware error is not captured again.
Ordinary first-attempt successes and cancellations before any failed response are not reported.
Verified manual heater writes share the bounded delivery helper and carry `origin=manual`; Replay
uses `origin=replay`. Manual results include the connection epoch but do not require a roast session.
Recovery acknowledges the command response,
not physical heat or flame state; cancelled delivery can still have an in-flight PLC command.

Door shadow: search `event:door_shadow`. The sidecar judges the automatic hopper and discharge
opens beside the frontend and writes nothing; once per wait or roast it records how its decision
compares with the frontend's automatic open. `outcome:match` is info and is evidence, not noise;
`apart`, `shadow_only` and `actual_only` are warnings. Context `door_shadow` carries `delta_ms`,
the target, the shadow's BT and the reason it had not decided. These are message events, not failures.

Slow sensor reads: search `event:slow_sensor_read`. When half of the last 20 successful reads
outlast 1 s (`config.SLOW_READ_S`), the sidecar reports once per connection with the median read
time and tag `unanswered_extras`. Reads succeed, so nothing else reports it; the frontend just
sees wider sample spacing, and auto Charge and TP stop firing.

## Edge

```ts
import { captureEdgeException, respondServerError, serveWithSentry } from '../_shared/sentry.ts';

serveWithSentry('function-name', async (req) => {
  // thrown errors are captured here
});
```

A branch that returns 500 without throwing uses one call. `respondServerError` already captures:

```ts
return respondServerError('function-name', 'Public message', err);
```

When the response body is custom, capture and return it yourself:

```ts
await captureEdgeException(err, { function: 'function-name', status: 500 });
```

Status below 500 is dropped.

## Sidecar

Unexpected protocol or hardware failure:

```python
self._capture_hardware_error(exc, "event_name", once=True)
```

`once=True` when a retry loop would emit the same event again. The duplicate window also limits a
fingerprint across incidents, connects and `once=False` calls. An expected disconnect is `sentry_sdk.add_breadcrumb` only. Do not `capture_exception` beside `_capture_hardware_error`.

Do not log an exception at ERROR before the classified capture: LoggingIntegration can send it first
and SDK deduplication can discard the event with hardware tags. Use WARNING for the accompanying log.

S7 failures carry bounded `s7_operation` context across the executor boundary. It records the operation,
stage, elapsed time, completed writes, and whether a compound actuator command reached its final zero.
Command readback records `readback_role`, `readback_db`, `readback_offset`, `readback_expected_hex`,
and `readback_observed_hex` alongside `readback_matched`. These are encoded register bytes, before
logical scaling; Giesen logical heat 0 is raw `0001`, while raw `0000` is AUTO.
A cancelled read can still have an active native call; `await_cancelled` does not mean that call stopped.
These facts observe existing I/O and do not add PLC reads, writes, retries, or change time limits.
Completed W60A button reports belong to Python; the webview reports only its own request failures with
the action attached. Successful transmission is not proof of physical movement.
Repeated failures during one control command's retries are deduplicated. One captured failure alone
does not establish successful recovery or whether the HMI changed the setting.

Search hardware incidents by `event` and `protocol` as well as release. Production Python events have
been observed with `runtime=CPython ...`, so `runtime:sidecar` alone can miss them.

Each `/connect` carries the webview's Sentry user id and workspace id. The sidecar sets them on the
global scope (`sentry_config.set_identity`), so hardware events from 1.3.41 onward have the same `user.id`
and `workspace.id` tag as webview events. A connect without them clears both. Events sent before the first
connect, such as a port bind failure, have no identity.

The shared webview readiness wait reports `sidecar readiness failed` once per outage when it rejects.
The report includes attempt count, elapsed time, final response category, and prior readiness history.
Successful readiness allows a later outage to be reported again; concurrent consumers share the wait.

## Rust

`app_stall` and `webview_process_exited` are described under "Machine incident triage". An unresponsive
renderer and exits of GPU or helper processes are breadcrumbs, because WebView2 recovers from them.

A terminal failure the app will not retry: `sentry::capture_message` at `Error`, same shape as sidecar spawn-dead in `src-tauri/src/lib.rs`. A retry that may still recover: `sentry::add_breadcrumb` only.

Sidecar lifecycle breadcrumbs retain spawn/readiness stages, exit code/signal/uptime, and a bounded
history of fixed stderr classifications. Arbitrary stderr text is not sent: connection details, paths,
credentials, and user text must not leak through native diagnostics. Unclassified chunks are counted.
Those breadcrumbs attach to the existing terminal failure event. A recovered restart does not itself
create an event under the current reporting policy.

## Payload

Fixed codes only: `feature`, `rpc`, `table`, `event`, `function`. Leave out host, port, serial, path, token, email, and user-typed text.

## New helper

Add a function on `sentry.ts` or `sentry_config.py` only when the event is not an exception (`captureMessage` with its own fingerprint) or needs session dedupe. Extend the matching test. Features call that helper. They do not import `@sentry/react` to capture.
