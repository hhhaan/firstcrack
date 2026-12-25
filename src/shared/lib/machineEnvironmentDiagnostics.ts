/** Passive, process-local evidence. No machine or network probes, device/network identifiers or absolute times. */
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';

const RETAIN_MS = 300_000;
const MAX_MS = 86_400_000;
const MAX_REQUESTS = 40;
type Outcome = 'success' | 'http_error' | 'timeout' | 'network' | 'aborted' | 'decode_error' | 'unknown';
type Clock = { monotonic: number; wall: number };
type Entry = { at: number; [key: string]: string | number | boolean | null };
const now = (): Clock => ({ monotonic: performance.now(), wall: Date.now() });
const bounded = (value: number) => Math.min(MAX_MS, Math.max(0, Math.round(value)));
const finiteNumber = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);

export class MachineEnvironmentDiagnostics {
    private requests: Entry[] = [];
    private network: Entry[] = [];
    private gaps: Entry[] = [];
    private power: Entry[] = [];
    private previousTick: Clock | null = null;
    private nativeSequence = -1;
    private nativeSupported = false;
    private nativeSource = 'unavailable';
    private browserOnline: boolean | null = null;

    private append(entries: Entry[], value: Entry, maximum = 16) {
        entries.push(value);
        const cutoff = value.at - RETAIN_MS;
        while (entries.length > maximum || (entries[0] && entries[0].at < cutoff)) entries.shift();
    }

    recordNetwork(online: boolean, clock = now()) {
        if (online === this.browserOnline) return;
        this.browserOnline = online;
        this.append(this.network, { at: clock.wall, online });
    }

    recordTick(payload: unknown, clock = now()) {
        if (this.previousTick) {
            const elapsed = clock.monotonic - this.previousTick.monotonic;
            const wallElapsed = clock.wall - this.previousTick.wall;
            if (elapsed >= 2500 || Math.abs(wallElapsed - elapsed) >= 2500) {
                // A late tick or wall-clock jump is an observation gap, never proof of sleep.
                this.append(this.gaps, {
                    at: clock.wall,
                    elapsed_ms: bounded(elapsed),
                    wall_elapsed_ms: bounded(wallElapsed),
                    kind: elapsed >= 2500 ? 'tick_delivery_gap' : 'wall_clock_divergence',
                });
            }
        }
        this.previousTick = clock;
        if (!payload || typeof payload !== 'object') return;
        const data = payload as Record<string, unknown>;
        this.nativeSupported =
            data.supported === true && (data.source === 'macos_clock_pair' || data.source === 'windows_clock_pair');
        this.nativeSource = this.nativeSupported ? (data.source as string) : 'unavailable';
        if (
            !this.nativeSupported ||
            !finiteNumber(data.sequence) ||
            !Number.isInteger(data.sequence) ||
            data.sequence < 0 ||
            data.sequence > 0xffff_ffff ||
            data.sequence < this.nativeSequence ||
            !finiteNumber(data.sleep_ms) ||
            data.sleep_ms < 1000 ||
            data.sleep_ms > MAX_MS ||
            !finiteNumber(data.observed_age_ms) ||
            data.observed_age_ms < 0 ||
            data.observed_age_ms > RETAIN_MS ||
            !finiteNumber(data.observation_window_ms) ||
            data.observation_window_ms < data.sleep_ms ||
            data.observation_window_ms > MAX_MS
        )
            return;
        if (data.sequence === this.nativeSequence) {
            const latest = this.power[this.power.length - 1];
            // A queued native event can arrive late; a newer sample can only make its evidence older.
            if (latest) latest.at = Math.min(latest.at, clock.wall - data.observed_age_ms);
            return;
        }
        this.nativeSequence = data.sequence;
        this.append(this.power, {
            at: clock.wall - data.observed_age_ms,
            source: this.nativeSource,
            sleep_ms: bounded(data.sleep_ms),
            observation_window_ms: bounded(data.observation_window_ms),
        });
    }

    recordRequest(route: string, started: Clock, outcome: Outcome, httpStatus: number | null, clock = now()) {
        if (route !== '/temperatures' && route !== '/status') return;
        this.append(
            this.requests,
            {
                at: clock.wall,
                route,
                outcome,
                elapsed_ms: bounded(clock.monotonic - started.monotonic),
                wall_elapsed_ms: bounded(clock.wall - started.wall),
                http_status:
                    httpStatus !== null && Number.isInteger(httpStatus) && httpStatus >= 100 && httpStatus <= 599
                        ? httpStatus
                        : null,
            },
            MAX_REQUESTS,
        );
    }

    context(clock = now()): Record<string, unknown> {
        const recent = (entries: Entry[]) =>
            entries
                .filter((entry) => clock.wall >= entry.at && clock.wall - entry.at <= RETAIN_MS)
                .slice()
                .reverse();
        const history = (entries: Entry[]) =>
            JSON.stringify(recent(entries).map(({ at, ...entry }) => ({ age_ms: bounded(clock.wall - at), ...entry })));
        // JSON strings preserve bounded nested history through Sentry's shallow normalization.
        return {
            browser_online: this.browserOnline,
            native_power_supported: this.nativeSupported,
            native_power_source: this.nativeSource,
            last_tick_age_ms: this.previousTick ? bounded(clock.wall - this.previousTick.wall) : null,
            network_history_json: history(this.network),
            request_history_columns: 'age_ms,route,elapsed_ms,wall_elapsed_ms,outcome,http_status',
            request_history_json: JSON.stringify(
                recent(this.requests).map((entry) => [
                    bounded(clock.wall - entry.at),
                    entry.route,
                    entry.elapsed_ms,
                    entry.wall_elapsed_ms,
                    entry.outcome,
                    entry.http_status,
                ]),
            ),
            native_sleep_history_json: history(this.power),
            observation_gap_history_json: history(this.gaps),
        };
    }
}

const diagnostics = new MachineEnvironmentDiagnostics();
export const machineEnvironmentContext = () => diagnostics.context();
let started = false;

/** Reuses the host's existing 500ms event; works even while the sidecar itself is down. */
export const startMachineEnvironmentDiagnostics = () => {
    if (started || typeof window === 'undefined') return () => {};
    started = true;
    let disposed = false;
    let unlisten: (() => void) | undefined;
    const recordNetwork = () => diagnostics.recordNetwork(navigator.onLine);
    recordNetwork();
    window.addEventListener('online', recordNetwork);
    window.addEventListener('offline', recordNetwork);
    if ('__TAURI_INTERNALS__' in window) {
        void listen('sidecar-poll-tick', ({ payload }) => {
            diagnostics.recordTick(payload);
            // The host times these answers: a frozen webview cannot report itself.
            void invoke('ack_poll_tick').catch(() => {
                /* Diagnostics only. */
            });
        })
            .then((remove) => {
                if (disposed) remove();
                else unlisten = remove;
            })
            .catch(() => {
                /* Old/native-unavailable clients retain network/request evidence. */
            });
    }
    return () => {
        disposed = true;
        started = false;
        unlisten?.();
        window.removeEventListener('online', recordNetwork);
        window.removeEventListener('offline', recordNetwork);
    };
};

/** Capture timing only; response bodies, URLs, headers and exception messages never enter history. */
export const beginMachineRequest = (route: string) => {
    const startedAt = now();
    return (outcome: Outcome, status: number | null = null) =>
        diagnostics.recordRequest(route, startedAt, outcome, status);
};
