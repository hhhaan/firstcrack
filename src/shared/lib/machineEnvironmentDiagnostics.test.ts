// @vitest-environment jsdom
import * as Sentry from '@sentry/react';
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MachineEnvironmentDiagnostics, startMachineEnvironmentDiagnostics } from './machineEnvironmentDiagnostics';

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn().mockResolvedValue(undefined) }));
vi.mock('@tauri-apps/api/event', () => ({ listen: vi.fn().mockResolvedValue(() => {}) }));
const clock = (ms: number) => ({ monotonic: ms, wall: ms + 1_000_000 });
const power = (extra = {}) => ({
    supported: true,
    source: 'macos_clock_pair',
    sequence: 1,
    sleep_ms: 60_000,
    observed_age_ms: 0,
    observation_window_ms: 60_500,
    ...extra,
});
const parsed = (context: Record<string, unknown>, field: string) => JSON.parse(context[field] as string);

afterEach(() => vi.unstubAllGlobals());

describe('machine environment diagnostics', () => {
    it('keeps native OS evidence separate from scheduler delivery and wall-clock gaps', () => {
        const evidence = new MachineEnvironmentDiagnostics();
        evidence.recordTick(null, clock(0));
        evidence.recordTick(null, clock(30_000));
        let context = evidence.context(clock(30_000));
        expect(parsed(context, 'native_sleep_history_json')).toEqual([]);
        expect(parsed(context, 'observation_gap_history_json')).toEqual([
            { age_ms: 0, elapsed_ms: 30_000, wall_elapsed_ms: 30_000, kind: 'tick_delivery_gap' },
        ]);
        evidence.recordTick(power(), clock(30_500));
        evidence.recordTick(power({ observed_age_ms: 500 }), clock(31_000));
        context = evidence.context(clock(31_000));
        expect(context.native_power_supported).toBe(true);
        expect(context.native_power_source).toBe('macos_clock_pair');
        expect(parsed(context, 'native_sleep_history_json')).toEqual([
            { age_ms: 500, source: 'macos_clock_pair', sleep_ms: 60_000, observation_window_ms: 60_500 },
        ]);
        evidence.recordTick(null, { monotonic: 31_500, wall: clock(31_500).wall + 60_000 });
        expect(
            parsed(
                evidence.context({ monotonic: 31_500, wall: clock(31_500).wall + 60_000 }),
                'observation_gap_history_json',
            )[0].kind,
        ).toBe('wall_clock_divergence');
    });

    it('rebases delayed native evidence without extending its freshness on repeated ticks', () => {
        const evidence = new MachineEnvironmentDiagnostics();
        evidence.recordTick(power(), clock(0));
        evidence.recordTick(power({ observed_age_ms: 20_000 }), clock(10_000));
        const history = parsed(evidence.context(clock(10_000)), 'native_sleep_history_json');
        expect(history).toHaveLength(1);
        expect(history[0].age_ms).toBe(20_000);
        evidence.recordTick(power({ observed_age_ms: 0 }), clock(10_500));
        expect(parsed(evidence.context(clock(10_500)), 'native_sleep_history_json')[0].age_ms).toBe(20_500);
    });

    it('records browser online changes without inferring machine reachability or leaking payload fields', () => {
        const evidence = new MachineEnvironmentDiagnostics();
        evidence.recordNetwork(true, clock(0));
        evidence.recordNetwork(true, clock(1));
        evidence.recordNetwork(false, clock(100));
        evidence.recordTick(power({ source: 'https://private.invalid', user: 'private@example.invalid' }), clock(100));
        const context = evidence.context(clock(200));
        expect(context.browser_online).toBe(false);
        expect(parsed(context, 'network_history_json')).toEqual([
            { age_ms: 100, online: false },
            { age_ms: 200, online: true },
        ]);
        expect(context.native_power_supported).toBe(false);
        expect(JSON.stringify(context)).not.toMatch(/private|https:|@/);
    });

    it('records only endpoint timing and fixed outcomes, with newest samples first', () => {
        const evidence = new MachineEnvironmentDiagnostics();
        evidence.recordRequest('/temperatures', clock(0), 'timeout', null, clock(5000));
        evidence.recordRequest('/status', clock(5000), 'success', 200, clock(5100));
        evidence.recordRequest('/settings?token=private', clock(0), 'http_error', 502, clock(100));
        const context = evidence.context(clock(6000));
        expect(context.request_history_columns).toBe('age_ms,route,elapsed_ms,wall_elapsed_ms,outcome,http_status');
        expect(parsed(context, 'request_history_json')).toEqual([
            [900, '/status', 100, 100, 'success', 200],
            [1000, '/temperatures', 5000, 5000, 'timeout', null],
        ]);
        expect(JSON.stringify(context)).not.toContain('private');
    });

    it('bounds every history string under 4KB and expires evidence including time spent asleep', () => {
        const evidence = new MachineEnvironmentDiagnostics();
        for (let i = 0; i < 300; i++) {
            evidence.recordNetwork(i % 2 === 0, clock(i * 500));
            evidence.recordTick(
                power({ sequence: i, sleep_ms: 86_400_000, observation_window_ms: 86_400_000 }),
                clock(i * 500),
            );
            evidence.recordRequest('/temperatures', clock(i * 500 - 86_400_000), 'decode_error', 599, clock(i * 500));
        }
        const context = evidence.context(clock(150_000));
        expect(parsed(context, 'request_history_json')).toHaveLength(40);
        expect(parsed(context, 'native_sleep_history_json')).toHaveLength(16);
        expect(parsed(context, 'network_history_json')).toHaveLength(16);
        for (const value of Object.values(context)) {
            if (typeof value === 'string') expect(new TextEncoder().encode(value).length).toBeLessThan(4096);
        }
        // WebKit's performance clock may pause during sleep; expiry uses local wall time, never sent.
        const resumed = evidence.context({ monotonic: 150_000, wall: clock(500_001).wall });
        expect(parsed(resumed, 'request_history_json')).toEqual([]);
        expect(parsed(resumed, 'native_sleep_history_json')).toEqual([]);
        expect(parsed(evidence.context(clock(-100)), 'network_history_json')).toEqual([]);
    });

    it('rejects malformed, old or unbounded native power observations', () => {
        for (const value of [
            power({ sequence: -1 }),
            power({ sequence: 1e20 }),
            power({ sleep_ms: 999 }),
            power({ sleep_ms: Infinity }),
            power({ observed_age_ms: 300_001 }),
            power({ observed_age_ms: -1 }),
            power({ observation_window_ms: 100 }),
            power({ observation_window_ms: 86_400_001 }),
            power({ supported: false }),
        ]) {
            const evidence = new MachineEnvironmentDiagnostics();
            evidence.recordTick(value, clock(0));
            expect(parsed(evidence.context(clock(0)), 'native_sleep_history_json')).toEqual([]);
        }
    });

    it('keeps all compact recent request samples in the actual SDK envelope', async () => {
        const evidence = new MachineEnvironmentDiagnostics();
        for (let i = 0; i < 40; i++) {
            evidence.recordRequest('/temperatures', clock(0), 'decode_error', 599, clock(i + 1000));
        }
        const context = evidence.context(clock(2000));
        const bodies: string[] = [];
        await Sentry.close();
        Sentry.init({
            dsn: 'https://public@example.invalid/1',
            defaultIntegrations: false,
            transport: (options) =>
                Sentry.createTransport(options, (request) => {
                    if (typeof request.body === 'string') bodies.push(request.body);
                    return Promise.resolve({ statusCode: 200 });
                }),
        });
        try {
            Sentry.captureMessage('machine context transport self-check', {
                contexts: { machine_environment: context },
            });
            await Sentry.flush(2000);
            expect(bodies).toHaveLength(1);
            const event = JSON.parse(bodies[0].split('\n')[2]);
            const transported = event.contexts.machine_environment;
            expect(transported.request_history_json).toBe(context.request_history_json);
            expect(JSON.parse(transported.request_history_json)).toHaveLength(40);
        } finally {
            await Sentry.close();
        }
    });

    it('uses existing native ticks without timers and releases a late listener on cleanup', async () => {
        vi.stubGlobal('__TAURI_INTERNALS__', {});
        const remove = vi.fn();
        let resolve!: (remove: () => void) => void;
        vi.mocked(listen).mockReturnValueOnce(
            new Promise((done) => {
                resolve = done;
            }),
        );
        const interval = vi.spyOn(window, 'setInterval');
        const timeout = vi.spyOn(window, 'setTimeout');
        const stop = startMachineEnvironmentDiagnostics();
        expect(listen).toHaveBeenCalledWith('sidecar-poll-tick', expect.any(Function));
        vi.mocked(listen).mock.lastCall?.[1]({ event: 'sidecar-poll-tick', id: 1, payload: null });
        expect(invoke).toHaveBeenCalledExactlyOnceWith('ack_poll_tick');
        expect(interval).not.toHaveBeenCalled();
        expect(timeout).not.toHaveBeenCalled();
        stop();
        resolve(remove);
        await Promise.resolve();
        expect(remove).toHaveBeenCalledOnce();
        interval.mockRestore();
        timeout.mockRestore();
    });
});
