// @vitest-environment jsdom

import { useBbpStore } from '@features/active-roast/model/bbp';
import { useRoastingStore } from '@features/active-roast/model/status';
import { useAutoDetection } from '@features/active-roast/model/useAutoDetection';
import { resetMachineLinkNotice } from '@features/machine-connection/lib/machineLinkNotice';
import { parseTsv } from '@shared/lib/tsv';
import { TSV_HEADER, writeBbpTsv } from '@shared/lib/tsv-writer';
import { useToastStore } from '@shared/store/toast';
import { ErrorBoundary } from '@shared/ui/ErrorBoundary';
import { act, createElement, StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ActiveRoastRuntime } from '../ActiveRoastRuntime';
import { useSidecarPolling } from './useSidecarPolling';
import hookSrc from './useSidecarPolling.ts?raw';

const mocks = vi.hoisted(() => ({
    enqueueTsvRow: vi.fn(),
    initSessionTsv: vi.fn(),
    getTemperatures: vi.fn(),
    getStatus: vi.fn().mockResolvedValue({ connected: true }),
    waitUntilReady: vi.fn().mockResolvedValue({ connected: true }),
    listen: vi.fn().mockResolvedValue(() => {}),
}));

vi.mock('@tauri-apps/api/event', () => ({
    listen: mocks.listen,
}));

vi.mock('@features/active-roast/model/useEffectivePollInterval', () => ({
    useEffectivePollIntervalMs: () => 1000,
}));

vi.mock('@shared/lib/sidecar', () => ({
    sidecar: {
        getTemperatures: mocks.getTemperatures,
        getStatus: mocks.getStatus,
        waitUntilReady: mocks.waitUntilReady,
    },
}));

vi.mock('@shared/lib/tsv-writer', async (importOriginal) => ({
    ...(await importOriginal<typeof import('@shared/lib/tsv-writer')>()),
    enqueueTsvRow: mocks.enqueueTsvRow,
    initSessionTsv: mocks.initSessionTsv,
    writeBbpTsv: vi.fn(),
}));

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const clearToasts = () => {
    for (const toast of useToastStore.getState().toasts) useToastStore.getState().dismiss(toast.id);
};

beforeEach(() => {
    resetMachineLinkNotice();
    clearToasts();
    mocks.waitUntilReady.mockResolvedValue({ connected: true });
    mocks.getStatus.mockResolvedValue({ connected: true });
    mocks.listen.mockResolvedValue(() => {});
});

afterEach(() => {
    clearToasts();
    resetMachineLinkNotice();
    vi.useRealTimers();
    vi.clearAllMocks();
    useRoastingStore.getState().reset();
    delete (window as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__;
});

const flushReady = async () => {
    await act(async () => {
        await Promise.resolve();
        await Promise.resolve();
    });
};

const stubTemps = () =>
    mocks.getTemperatures.mockResolvedValue({
        bt: 200,
        et: 210,
        ror: 5,
        ror_et: 4,
        heater: 80,
        fan: 40,
        drum: 60,
    });

const renderProbe = (pollIntervalMs: number) => {
    useRoastingStore.setState({
        phase: 'roasting',
        sessionId: 'issue-308',
        roastStartMs: Date.now() - 1000,
    });
    const root = createRoot(document.createElement('div'));
    const Probe = () => {
        useSidecarPolling({
            isActive: true,
            phase: 'roasting',
            pollIntervalMs,
            enterPreheating: vi.fn(),
            setConnected: vi.fn(),
            sessionId: 'issue-308',
        });
        return null;
    };
    act(() => root.render(createElement(Probe)));
    return root;
};

it('publishes display quality when a legacy sidecar omits raw BT, including unchanged stale readings', async () => {
    vi.useFakeTimers();
    mocks.initSessionTsv.mockResolvedValue(undefined);
    stubTemps();
    mocks.getTemperatures.mockResolvedValue({
        bt: 200,
        et: 210,
        ror: 5,
        ror_et: 4,
        heater: 80,
        fan: 40,
        drum: 60,
        timestamp: 1,
    });
    const root = renderProbe(1000);
    try {
        await flushReady();
        expect(useRoastingStore.getState().observation?.quality).toBe('null');
        expect(useRoastingStore.getState().displayObservation?.quality).toBe('valid');
        const display = useRoastingStore.getState().liveData;
        mocks.getTemperatures.mockResolvedValue({ ...display, timestamp: 2, stale: true });
        await act(async () => vi.advanceTimersByTimeAsync(1000));
        expect(useRoastingStore.getState().liveData).toBe(display);
        expect(useRoastingStore.getState().displayObservation?.quality).toBe('stale');
    } finally {
        act(() => root.unmount());
    }
});

it('keeps the recorded curve across an error-boundary remount and resumes without duplicate samples', async () => {
    vi.useFakeTimers();
    mocks.initSessionTsv.mockResolvedValue(undefined);
    stubTemps();
    useRoastingStore.setState({
        phase: 'roasting',
        sessionId: 'remount',
        roastStartMs: Date.now() - 1000,
    });
    let polling!: ReturnType<typeof useSidecarPolling>;
    const Probe = () => {
        polling = useSidecarPolling({
            isActive: true,
            phase: 'roasting',
            pollIntervalMs: 1000,
            enterPreheating: vi.fn(),
            setConnected: vi.fn(),
            sessionId: 'remount',
        });
        return null;
    };
    const mount = async () => {
        const root = createRoot(document.createElement('div'));
        await act(async () => root.render(createElement(Probe)));
        await flushReady();
        return root;
    };
    const first = await mount();
    await act(async () => vi.advanceTimersByTimeAsync(2000));
    const recorded = polling.livePoints;
    expect(recorded.length).toBe(3);
    act(() => first.unmount());
    const resumed = await mount();
    try {
        expect(polling.livePoints).toEqual(recorded);
        expect(mocks.enqueueTsvRow).toHaveBeenCalledTimes(3);
        await act(async () => vi.advanceTimersByTimeAsync(1000));
        expect(polling.livePoints.slice(0, recorded.length)).toEqual(recorded);
        expect(polling.livePoints[polling.livePoints.length - 1]?.time).toBe(4);
        expect(mocks.enqueueTsvRow).toHaveBeenCalledTimes(4);
    } finally {
        act(() => resumed.unmount());
    }
});

it('continues recording through a screen crash and restores the curve on retry', async () => {
    vi.useFakeTimers();
    mocks.initSessionTsv.mockResolvedValue(undefined);
    stubTemps();
    useRoastingStore.setState({ phase: 'roasting', sessionId: 'screen-crash', roastStartMs: Date.now() - 1000 });
    let crash = false;
    let retry!: () => void;
    let displayed: ReturnType<typeof useRoastingStore.getState>['livePoints'] = [];
    const Screen = () => {
        displayed = useRoastingStore((state) => state.livePoints);
        if (crash) throw new Error('screen render failed');
        return null;
    };
    const caught = vi.fn();
    const root = createRoot(document.createElement('div'), { onCaughtError: caught });
    const render = () =>
        root.render(
            createElement(
                StrictMode,
                null,
                createElement(ActiveRoastRuntime, { isActive: true }),
                createElement(ErrorBoundary, {
                    // biome-ignore lint/correctness/noChildrenProp: createElement requires the class's children prop for type checking.
                    children: createElement(Screen),
                    fallback: ({ reset }) => {
                        retry = reset;
                        return null;
                    },
                }),
            ),
        );
    try {
        await act(async () => render());
        await flushReady();
        await act(async () => vi.advanceTimersByTimeAsync(2000));
        const recorded = displayed;
        expect(recorded).toHaveLength(3);
        crash = true;
        await act(async () => render());
        expect(caught).toHaveBeenCalledOnce();
        await act(async () => vi.advanceTimersByTimeAsync(3000));
        const collected = useRoastingStore.getState().livePoints;
        expect(collected).toHaveLength(6);
        expect(collected.slice(0, recorded.length)).toEqual(recorded);
        expect(mocks.enqueueTsvRow).toHaveBeenCalledTimes(6);
        mocks.getTemperatures.mockResolvedValue({ bt: null });
        await act(async () => vi.advanceTimersByTimeAsync(1000));
        expect(useRoastingStore.getState().elapsed).toBe(7);
        expect(mocks.enqueueTsvRow).toHaveBeenCalledTimes(6);
        crash = false;
        await act(async () => retry());
        expect(displayed).toEqual(collected);
        expect(mocks.initSessionTsv).toHaveBeenCalledTimes(2); // StrictMode setup only; retry never restarts collection.
    } finally {
        act(() => root.unmount());
    }
});

it('enqueues the first sample with controls while TSV initialization is pending', async () => {
    let finishInit = () => {};
    mocks.initSessionTsv.mockReturnValue(
        new Promise<void>((resolve) => {
            finishInit = resolve;
        }),
    );
    mocks.getTemperatures.mockResolvedValue({
        bt: 200,
        et: 210,
        ror: 5,
        ror_et: 4,
        heater: 80,
        fan: 40,
        drum: 60,
        heater_set: 75,
        et_raw: 212.5,
        bt_raw: 199.25,
        timestamp: 123.456789,
        sensor_clock: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa:1',
        extra_readings: [
            { id: 'inlet-2', label: 'Inlet 2', unit: '°C', value: 187.5 },
            { id: 'pressure', label: 'Pressure', unit: 'Pa', value: null },
        ],
    });

    useRoastingStore.setState({
        phase: 'roasting',
        sessionId: 'issue-315',
        roastStartMs: Date.now() - 1000,
    });
    const root = createRoot(document.createElement('div'));

    const Probe = () => {
        useSidecarPolling({
            isActive: true,
            phase: 'roasting',
            pollIntervalMs: 60_000,
            enterPreheating: vi.fn(),
            setConnected: vi.fn(),
            sessionId: 'issue-315',
        });
        return null;
    };

    try {
        act(() => root.render(createElement(StrictMode, null, createElement(Probe))));
        await flushReady();
        await vi.waitFor(() => expect(mocks.getTemperatures).toHaveBeenCalled());

        expect(mocks.enqueueTsvRow).toHaveBeenCalledOnce();
        const [sessionId, row] = mocks.enqueueTsvRow.mock.calls[0];
        expect(sessionId).toBe('issue-315');
        expect(row).toContain('\t80\t40\t60\t75\t212.5\t199.25\t4\t123.456789\taaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa:1\t');
        expect(row).toContain(
            JSON.stringify([
                { id: 'inlet-2', label: 'Inlet 2', unit: '°C', value: 187.5 },
                { id: 'pressure', label: 'Pressure', unit: 'Pa', value: null },
            ]),
        );
        expect(useRoastingStore.getState().livePoints[0]?.extraReadings).toEqual(
            useRoastingStore.getState().liveData?.extra_readings,
        );
    } finally {
        await act(async () => {
            finishInit();
            root.unmount();
        });
    }
});

it('accepts the first sample when roast-relative time moves backwards for a new batch', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-08-29T12:00:00Z'));
    mocks.initSessionTsv.mockResolvedValue(undefined);
    mocks.getTemperatures.mockResolvedValue({
        bt: 200,
        et: 210,
        ror: 5,
        ror_et: 4,
        heater: 80,
        fan: 40,
        drum: 60,
    });

    useRoastingStore.setState({
        phase: 'roasting',
        sessionId: 'issue-315',
        roastStartMs: Date.now() - 100_000,
    });
    const root = createRoot(document.createElement('div'));

    const Probe = () => {
        useSidecarPolling({
            isActive: true,
            phase: 'roasting',
            pollIntervalMs: 500,
            enterPreheating: vi.fn(),
            setConnected: vi.fn(),
            sessionId: 'issue-315',
        });
        return null;
    };

    try {
        act(() => root.render(createElement(Probe)));
        await flushReady();
        expect(mocks.enqueueTsvRow).toHaveBeenCalledOnce();

        useRoastingStore.setState({ roastStartMs: Date.now() });
        await act(async () => {
            await vi.advanceTimersByTimeAsync(500);
        });

        expect(mocks.enqueueTsvRow).toHaveBeenCalledTimes(2);
    } finally {
        act(() => root.unmount());
    }
});

it('stale:true skips TSV and livePoints but still updates liveData', async () => {
    mocks.initSessionTsv.mockResolvedValue(undefined);
    mocks.getTemperatures.mockResolvedValue({
        bt: 200,
        et: 210,
        ror: 5,
        ror_et: 4,
        heater: 80,
        fan: 40,
        drum: 60,
        stale: true,
    });

    useRoastingStore.setState({
        phase: 'roasting',
        sessionId: 'issue-357',
        roastStartMs: Date.now() - 1000,
        elapsed: 0,
        liveData: null,
    });
    const root = createRoot(document.createElement('div'));
    let livePoints: unknown[] = [];

    const Probe = () => {
        const r = useSidecarPolling({
            isActive: true,
            phase: 'roasting',
            pollIntervalMs: 60_000,
            enterPreheating: vi.fn(),
            setConnected: vi.fn(),
            sessionId: 'issue-357',
        });
        livePoints = r.livePoints;
        return null;
    };

    try {
        act(() => root.render(createElement(Probe)));
        await flushReady();
        await vi.waitFor(() => expect(mocks.getTemperatures).toHaveBeenCalled());

        expect(mocks.enqueueTsvRow).not.toHaveBeenCalled();
        expect(livePoints).toEqual([]);
        expect(useRoastingStore.getState().liveData?.bt).toBe(200);
        expect(useRoastingStore.getState().elapsed).toBeGreaterThan(0);
    } finally {
        act(() => root.unmount());
    }
});

it('Tauri: host poll tick drives polling through the gate', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-08-30T12:00:00Z'));
    mocks.initSessionTsv.mockResolvedValue(undefined);
    stubTemps();
    (window as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__ = {};

    let tick: (() => void) | undefined;
    const unlisten = vi.fn();
    mocks.listen.mockImplementation((event: string, handler: () => void) => {
        if (event === 'sidecar-poll-tick') tick = handler;
        return Promise.resolve(unlisten);
    });

    const root = renderProbe(500);
    try {
        await flushReady();
        expect(mocks.listen).toHaveBeenCalledWith('sidecar-poll-tick', expect.any(Function));
        const initialPolls = mocks.getTemperatures.mock.calls.length;

        // 500ms 후 tick → 게이트 통과 → 폴링 1회 추가
        await act(async () => {
            await vi.advanceTimersByTimeAsync(500);
            tick?.();
            await Promise.resolve();
        });
        expect(mocks.getTemperatures.mock.calls.length).toBe(initialPolls + 1);

        // 직후 burst tick은 게이트가 흡수
        await act(async () => {
            tick?.();
            await Promise.resolve();
        });
        expect(mocks.getTemperatures.mock.calls.length).toBe(initialPolls + 1);
    } finally {
        act(() => root.unmount());
    }
    expect(unlisten).toHaveBeenCalled();
});

it('Tauri: listen 실패 시 setInterval 폴백으로 폴링이 계속된다', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-08-30T12:00:00Z'));
    mocks.initSessionTsv.mockResolvedValue(undefined);
    stubTemps();
    (window as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__ = {};
    mocks.listen.mockRejectedValue(new Error('ipc unavailable'));

    const root = renderProbe(500);
    try {
        await flushReady();
        const initialPolls = mocks.getTemperatures.mock.calls.length;

        await act(async () => {
            await vi.advanceTimersByTimeAsync(1500);
        });
        expect(mocks.getTemperatures.mock.calls.length).toBe(initialPolls + 3);
    } finally {
        act(() => root.unmount());
    }
});

it('waits for sidecar-ready / waitUntilReady before polling (same rule as Machines)', () => {
    expect(hookSrc).toContain("listen<null>('sidecar-ready'");
    expect(hookSrc).toContain('sidecar.waitUntilReady()');
    expect(hookSrc).toContain('if (!isActive || !sidecarReady) return');
    expect(hookSrc).toContain("if (phase === 'idle' || !sidecarReady) return");
});

it('does not poll until waitUntilReady resolves', async () => {
    let resolveReady = (_status: { connected: boolean }) => {};
    mocks.waitUntilReady.mockReturnValue(
        new Promise((resolve) => {
            resolveReady = resolve;
        }),
    );

    const setConnected = vi.fn();
    useRoastingStore.setState({ phase: 'idle' });
    const root = createRoot(document.createElement('div'));
    const Probe = () => {
        useSidecarPolling({
            isActive: true,
            phase: 'idle',
            pollIntervalMs: 60_000,
            enterPreheating: vi.fn(),
            setConnected,
            sessionId: null,
        });
        return null;
    };

    try {
        act(() => root.render(createElement(Probe)));
        await act(async () => {
            await Promise.resolve();
        });
        expect(mocks.getStatus).not.toHaveBeenCalled();
        expect(mocks.getTemperatures).not.toHaveBeenCalled();

        await act(async () => {
            resolveReady({ connected: false });
            await Promise.resolve();
        });
        await vi.waitFor(() => expect(mocks.getStatus).toHaveBeenCalled());
        expect(mocks.getTemperatures).not.toHaveBeenCalled();
    } finally {
        await act(async () => {
            root.unmount();
        });
    }
});

it('does not promote poll unauthorized to disconnect', async () => {
    mocks.getTemperatures.mockRejectedValue(new Error('unauthorized'));
    mocks.getStatus.mockRejectedValue(new Error('unauthorized'));
    const setConnected = vi.fn();
    useRoastingStore.setState({ phase: 'roasting', sessionId: 'issue-380', roastStartMs: Date.now() - 1000 });
    const root = createRoot(document.createElement('div'));
    const Probe = () => {
        useSidecarPolling({
            isActive: true,
            phase: 'roasting',
            pollIntervalMs: 60_000,
            enterPreheating: vi.fn(),
            setConnected,
            sessionId: 'issue-380',
        });
        return null;
    };

    try {
        act(() => root.render(createElement(Probe)));
        await flushReady();
        await vi.waitFor(() => expect(mocks.getTemperatures).toHaveBeenCalled());
        expect(setConnected).not.toHaveBeenCalledWith(false);
    } finally {
        await act(async () => {
            root.unmount();
        });
    }
});

it('records unsmoothed ET alongside BT in the BBP archive', async () => {
    mocks.getTemperatures.mockResolvedValue(reading({ bt_raw: 199.25, et_raw: 211.75 }));
    useRoastingStore.setState({ phase: 'standby', sessionId: null, roastStartMs: 0 });
    useBbpStore.getState().begin(Date.now() - 1000);
    const root = createRoot(document.createElement('div'));
    const Probe = () => {
        useSidecarPolling({
            isActive: true,
            phase: 'standby',
            pollIntervalMs: 60_000,
            enterPreheating: vi.fn(),
            setConnected: vi.fn(),
            sessionId: null,
        });
        return null;
    };
    try {
        act(() => root.render(createElement(Probe)));
        await flushReady();
        await vi.waitFor(() => expect(writeBbpTsv).toHaveBeenCalled());
        expect(useBbpStore.getState().points[0]).toMatchObject({ btRaw: 199.25, et: 210, etRaw: 211.75 });
        const tsv = vi.mocked(writeBbpTsv).mock.calls[0][1];
        expect(parseTsv(tsv)[0]).toMatchObject({ btRaw: 199.25, et: 210, etRaw: 211.75 });
    } finally {
        act(() => root.unmount());
        useBbpStore.getState().abort();
    }
});

it.each([0, 3000])('seeds Charge BT at 00:00 before polling resolves (onset lag %i ms, #452)', async (lagMs) => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-09-13T12:00:00Z'));
    mocks.initSessionTsv.mockResolvedValue(undefined);
    stubTemps();
    useRoastingStore.setState({ phase: 'standby', sessionId: 'bbp-433', roastStartMs: 0 });
    const root = createRoot(document.createElement('div'));
    let livePoints: ReturnType<typeof useSidecarPolling>['livePoints'] = [];

    const Probe = ({ phase }: { phase: string }) => {
        const r = useSidecarPolling({
            isActive: true,
            phase,
            pollIntervalMs: 500,
            enterPreheating: vi.fn(),
            setConnected: vi.fn(),
            sessionId: 'bbp-433',
            chargeBt: phase === 'roasting' ? 210.1 : null,
        });
        livePoints = r.livePoints;
        return null;
    };

    try {
        act(() => root.render(createElement(Probe, { phase: 'standby' })));
        await flushReady();
        await act(async () => {
            await vi.advanceTimersByTimeAsync(500);
        });
        expect(livePoints.length).toBeGreaterThan(0);

        // Hold the immediate Charge poll: the seed must exist without a new reading.
        const nextReading = await mocks.getTemperatures();
        let resolveReading = (_reading: unknown) => {};
        mocks.getTemperatures.mockReturnValueOnce(
            new Promise((resolve) => {
                resolveReading = resolve;
            }),
        );
        useRoastingStore.setState({
            phase: 'roasting',
            sessionId: 'bbp-433',
            roastStartMs: Date.now() - lagMs,
        });
        act(() => root.render(createElement(Probe, { phase: 'roasting' })));
        expect(livePoints).toEqual([
            {
                time: 0,
                label: '0:00',
                bt: 210.1,
                et: 210,
                ror: null,
                ror_et: null,
                heater: 80,
                fan: 40,
                drum: 60,
                heaterSet: null,
                etRaw: null,
                btRaw: null,
                sensorTimestamp: null,
                sensorClock: null,
                processing: undefined,
            },
        ]);
        expect(mocks.enqueueTsvRow).toHaveBeenCalledWith(
            'bbp-433',
            '0.00\t210.1\t210\t\t80\t40\t60\t\t\t\t\t\t\t\n',
            undefined,
        );
        await act(async () => {
            await vi.advanceTimersByTimeAsync(500);
            resolveReading(nextReading);
        });
        expect(livePoints.map((point) => [point.time, point.bt])).toEqual([
            [0, 210.1],
            [lagMs / 1000 + 0.5, 200],
        ]);
        expect(mocks.enqueueTsvRow).toHaveBeenCalledTimes(2);
    } finally {
        act(() => root.unmount());
    }
});

const declaredFeedbackProcessing = {
    algorithm_version: 'ema-least-squares-v1',
    temperature_unit: 'C',
    ror_unit: 'C/min',
    timestamp_clock: 'sidecar-monotonic-seconds',
    display_ema_alpha: 1,
    ror_ema_alpha: 1,
    ror_window_sec: 30,
    ror_warmup_reads: 3,
    read_units: { heater: '%', fan: '%', drum: 'RPM' },
} as const;

const missingFanDrumReading = () => ({
    bt: 200,
    et: 210,
    ror: 5,
    ror_et: 4,
    heater: 80,
    fan: null,
    drum: null,
    processing: declaredFeedbackProcessing,
});

it('records a declared fan/drum channel with no reading as blank, not 0', async () => {
    mocks.initSessionTsv.mockResolvedValue(undefined);
    mocks.getTemperatures.mockResolvedValue(missingFanDrumReading());
    const root = renderProbe(60_000);
    try {
        await flushReady();
        await vi.waitFor(() => expect(mocks.enqueueTsvRow).toHaveBeenCalledOnce());
        expect(useRoastingStore.getState().livePoints[0]).toMatchObject({ heater: 80, fan: null, drum: null });
        const [, row] = mocks.enqueueTsvRow.mock.calls[0];
        expect(row.split('\t').slice(4, 7)).toEqual(['80', '', '']);
        expect(parseTsv(TSV_HEADER + row)[0]).toMatchObject({ heater: 80, fan: null, drum: null });
    } finally {
        act(() => root.unmount());
    }
});

it('seeds Charge with blank fan/drum when the last sample had no reading', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-09-13T12:00:00Z'));
    mocks.initSessionTsv.mockResolvedValue(undefined);
    mocks.getTemperatures.mockResolvedValue(missingFanDrumReading());
    useRoastingStore.setState({ phase: 'standby', sessionId: 'bbp-433', roastStartMs: 0 });
    const root = createRoot(document.createElement('div'));
    let livePoints: ReturnType<typeof useSidecarPolling>['livePoints'] = [];

    const Probe = ({ phase }: { phase: string }) => {
        const r = useSidecarPolling({
            isActive: true,
            phase,
            pollIntervalMs: 500,
            enterPreheating: vi.fn(),
            setConnected: vi.fn(),
            sessionId: 'bbp-433',
            chargeBt: phase === 'roasting' ? 210.1 : null,
        });
        livePoints = r.livePoints;
        return null;
    };

    try {
        act(() => root.render(createElement(Probe, { phase: 'standby' })));
        await flushReady();
        await act(async () => {
            await vi.advanceTimersByTimeAsync(500);
        });
        expect(livePoints.length).toBeGreaterThan(0);
        mocks.getTemperatures.mockReturnValueOnce(new Promise(() => {}));
        useRoastingStore.setState({ phase: 'roasting', sessionId: 'bbp-433', roastStartMs: Date.now() });
        act(() => root.render(createElement(Probe, { phase: 'roasting' })));
        expect(livePoints).toEqual([
            expect.objectContaining({ time: 0, bt: 210.1, heater: 80, fan: null, drum: null }),
        ]);
        expect(mocks.enqueueTsvRow).toHaveBeenCalledWith(
            'bbp-433',
            '0.00\t210.1\t210\t\t80\t\t\t\t\t\t\t\t\t\n',
            declaredFeedbackProcessing,
        );
    } finally {
        act(() => root.unmount());
    }
});

it('publishes raw sample timestamps separately and clears stale or missing input', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-09-17T12:00:00Z'));
    mocks.initSessionTsv.mockResolvedValue(undefined);
    const reading = {
        bt: 200,
        bt_raw: 198,
        timestamp: 10,
        stale: false,
        et: 210,
        ror: 5,
        ror_et: 4,
        heater: 80,
        fan: 40,
        drum: 60,
    };
    mocks.getTemperatures.mockImplementation(async () => ({ ...reading }));
    const root = renderProbe(1000);
    try {
        await flushReady();
        expect(useRoastingStore.getState().rawTemperature).toMatchObject({
            bt: 198,
            timestamp: 10,
            receivedAtMs: Date.now(),
        });
        reading.timestamp++;
        await act(async () => vi.advanceTimersByTimeAsync(1000));
        // Even an unchanged integer reading must reach the detector as a new sample.
        expect(useRoastingStore.getState().rawTemperature?.timestamp).toBe(11);
        reading.bt_raw = 0;
        reading.timestamp++;
        await act(async () => vi.advanceTimersByTimeAsync(1000));
        expect(useRoastingStore.getState().rawTemperature?.bt).toBe(0); // detector validates range
        reading.bt_raw = 196;
        reading.timestamp++;
        reading.stale = true;
        await act(async () => vi.advanceTimersByTimeAsync(1000));
        expect(useRoastingStore.getState().rawTemperature).toBeNull();
        // An older sidecar's smoothed reading must never silently become raw BT.
        stubTemps();
        await act(async () => vi.advanceTimersByTimeAsync(1000));
        expect(useRoastingStore.getState().rawTemperature).toBeNull();
    } finally {
        act(() => root.unmount());
    }
});

it('serializes polls and clears raw input on HTTP failure, releasing the lock', async () => {
    vi.useFakeTimers();
    mocks.initSessionTsv.mockResolvedValue(undefined);
    let rejectRead = (_error: Error) => {};
    mocks.getTemperatures.mockReturnValueOnce(
        new Promise((_resolve, reject) => {
            rejectRead = reject;
        }),
    );
    const root = renderProbe(500);
    try {
        await flushReady();
        await act(async () => vi.advanceTimersByTimeAsync(1500));
        expect(mocks.getTemperatures).toHaveBeenCalledTimes(1);
        useRoastingStore.getState().updateRawTemperature({ timestamp: 1, receivedAtMs: Date.now(), bt: 200 });
        await act(async () => rejectRead(new Error('timeout')));
        expect(useRoastingStore.getState().rawTemperature).toBeNull();
        stubTemps();
        await act(async () => vi.advanceTimersByTimeAsync(500));
        expect(mocks.getTemperatures).toHaveBeenCalledTimes(2);
    } finally {
        act(() => root.unmount());
    }
});

it('drops an in-flight response from before sidecar-ready and resumes with fresh raw data', async () => {
    vi.useFakeTimers();
    mocks.initSessionTsv.mockResolvedValue(undefined);
    let ready = () => {};
    mocks.listen.mockImplementation(async (event: string, callback: () => void) => {
        if (event === 'sidecar-ready') ready = callback;
        return () => {};
    });
    let resolveRead = (_reading: unknown) => {};
    mocks.getTemperatures.mockReturnValueOnce(
        new Promise((resolve) => {
            resolveRead = resolve;
        }),
    );
    const root = renderProbe(500);
    const reading = { bt: 200, bt_raw: 199, timestamp: 1, et: null, ror: 0, ror_et: 0, heater: 0, fan: 0, drum: 0 };
    try {
        await flushReady();
        act(() => ready());
        await act(async () => resolveRead(reading));
        expect(useRoastingStore.getState().rawTemperature).toBeNull();
        mocks.getTemperatures.mockResolvedValue(reading);
        await act(async () => vi.advanceTimersByTimeAsync(500));
        expect(useRoastingStore.getState().rawTemperature?.bt).toBe(199);
    } finally {
        act(() => root.unmount());
    }
});

it('publishes automatic Charge after standby work, initializes TSV then seeds exactly once', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-09-17T12:00:00Z'));
    mocks.initSessionTsv.mockResolvedValue(undefined);
    let count = 0;
    mocks.getTemperatures.mockImplementation(async () => {
        const i = count++;
        return {
            bt: 200,
            bt_raw: 200 - Math.max(0, i - 4),
            timestamp: i / 2,
            et: null,
            ror: 0,
            ror_et: 0,
            heater: 0,
            fan: 0,
            drum: 0,
        };
    });
    useRoastingStore.setState({ phase: 'standby', sidecarConnected: true, roastStartMs: 0 });
    const root = createRoot(document.createElement('div'));
    let chargeBt: number | null = null;
    let points: ReturnType<typeof useSidecarPolling>['livePoints'] = [];
    const Probe = () => {
        const phase = useRoastingStore((state) => state.phase);
        const sessionId = useRoastingStore((state) => state.sessionId);
        const polling = useSidecarPolling({
            isActive: true,
            phase,
            pollIntervalMs: 500,
            enterPreheating: () => {},
            setConnected: useRoastingStore.getState().setConnected,
            sessionId,
            chargeBt,
        });
        points = polling.livePoints;
        useAutoDetection({
            livePoints: points,
            onAutoCharge: (bt, time) => {
                chargeBt = bt;
                useRoastingStore.getState().startCharge(time);
            },
            onAutoDrop: () => {},
            onTurningPoint: () => {},
            autoChargeEnabled: true,
            autoChargeMode: 'standard',
            pollIntervalMs: 500,
            autoDropEnabled: true,
            autoDropMode: 'standard',
            autoDropStartMin: 7,
            yellowTempC: 150,
            unit: 'C',
            logEntries: [],
            autoYellowEnabled: true,
        });
        return null;
    };
    try {
        act(() => root.render(createElement(Probe)));
        await flushReady();
        for (let i = 0; i < 8; i++) await act(async () => vi.advanceTimersByTimeAsync(500));
        expect(useRoastingStore.getState().phase).toBe('roasting');
        expect(points[0]).toMatchObject({ time: 0, bt: 200 });
        expect(points.filter((point) => point.time === 0)).toHaveLength(1);
        const rows = mocks.enqueueTsvRow.mock.calls;
        expect(rows.filter(([, row]) => row.startsWith('0.00\t200\t'))).toHaveLength(1);
        expect(mocks.initSessionTsv.mock.invocationCallOrder[0]).toBeLessThan(
            mocks.enqueueTsvRow.mock.invocationCallOrder[0],
        );
    } finally {
        act(() => root.unmount());
    }
});

const reading = (over: Record<string, unknown> = {}) => ({
    bt: 200,
    bt_raw: 200,
    timestamp: 10,
    stale: false,
    reconnecting: false,
    et: 210,
    ror: 5,
    ror_et: 4,
    heater: 80,
    fan: 40,
    drum: 60,
    ...over,
});

const startMutablePoll = async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-09-20T12:00:00Z'));
    mocks.initSessionTsv.mockResolvedValue(undefined);
    const payload = reading();
    mocks.getTemperatures.mockImplementation(async () => ({ ...payload }));
    const root = renderProbe(1000);
    await flushReady();
    return { root, payload };
};

const withMutablePoll = async (
    run: (ctx: {
        payload: ReturnType<typeof reading>;
        display: ReturnType<typeof useRoastingStore.getState>['liveData'];
        lastValid: number | null | undefined;
    }) => Promise<void>,
) => {
    const { root, payload } = await startMutablePoll();
    try {
        await run({
            payload,
            display: useRoastingStore.getState().liveData,
            lastValid: useRoastingStore.getState().observation?.lastValidReceivedAtMs,
        });
    } finally {
        act(() => root.unmount());
    }
};

const captureSidecarReady = () => {
    let ready = () => {};
    mocks.listen.mockImplementation(async (event: string, callback: () => void) => {
        if (event === 'sidecar-ready') ready = callback;
        return () => {};
    });
    return () => ready();
};

const withSidecarReadyPoll = async (setup: () => void, run: (ready: () => void) => Promise<void>) => {
    vi.useFakeTimers();
    mocks.initSessionTsv.mockResolvedValue(undefined);
    const ready = captureSidecarReady();
    setup();
    const root = renderProbe(500);
    try {
        await flushReady();
        await run(ready);
    } finally {
        act(() => root.unmount());
    }
};

it.each([null, undefined, Number.NaN, Number.POSITIVE_INFINITY, 0, 400, 1372])(
    'holds Replay when raw BT is %s despite a valid display temperature',
    async (btRaw) => {
        await withMutablePoll(async ({ payload, lastValid }) => {
            mocks.getTemperatures.mockResolvedValue({ ...payload, bt_raw: btRaw, timestamp: 11 });
            await act(async () => vi.advanceTimersByTimeAsync(1000));
            const state = useRoastingStore.getState();
            expect(state.liveData?.bt).toBe(200);
            expect(state.observation?.quality).not.toBe('valid');
            expect(state.observation?.lastValidReceivedAtMs).toBe(lastValid);
        });
    },
);

it('does not let a repeated rejected raw spike confirm a real step', async () => {
    await withMutablePoll(async ({ payload, lastValid }) => {
        payload.bt_raw = 300;
        payload.timestamp = 11;
        await act(async () => vi.advanceTimersByTimeAsync(1000));
        expect(useRoastingStore.getState().observation?.quality).toBe('spike');
        await act(async () => vi.advanceTimersByTimeAsync(1000));
        expect(useRoastingStore.getState().observation?.quality).toBe('spike');
        expect(useRoastingStore.getState().observation?.lastValidReceivedAtMs).toBe(lastValid);
        payload.bt_raw = 201;
        payload.timestamp = 12;
        await act(async () => vi.advanceTimersByTimeAsync(1000));
        expect(useRoastingStore.getState().observation?.quality).toBe('valid');
        expect(useRoastingStore.getState().rawTemperature?.bt).toBe(201);
        expect(useRoastingStore.getState().liveData?.bt).toBe(200);
    });
});

it('accepts a real raw step only after a second fresh consistent sample', async () => {
    await withMutablePoll(async ({ payload }) => {
        payload.bt_raw = 300;
        payload.timestamp = 11;
        await act(async () => vi.advanceTimersByTimeAsync(1000));
        expect(useRoastingStore.getState().observation?.quality).toBe('spike');
        payload.bt_raw = 301;
        payload.timestamp = 12;
        await act(async () => vi.advanceTimersByTimeAsync(1000));
        expect(useRoastingStore.getState().observation?.quality).toBe('valid');
        expect(useRoastingStore.getState().rawTemperature?.bt).toBe(301);
    });
});

it('refreshes last-valid time for a flat BT with a new device timestamp', async () => {
    await withMutablePoll(async ({ payload, display, lastValid }) => {
        expect(useRoastingStore.getState().observation).toMatchObject({
            quality: 'valid',
            isNew: true,
            lastValidDeviceTimestamp: 10,
        });
        payload.timestamp = 11;
        await act(async () => vi.advanceTimersByTimeAsync(1000));
        const second = useRoastingStore.getState();
        expect(second.liveData).toBe(display);
        expect(second.observation).toMatchObject({ quality: 'valid', isNew: true, lastValidDeviceTimestamp: 11 });
        expect(second.observation?.lastValidReceivedAtMs).toBeGreaterThan(lastValid ?? 0);
    });
});

it('updates quality when only stale changes and keeps the same display object', async () => {
    await withMutablePoll(async ({ payload, display, lastValid }) => {
        payload.stale = true;
        payload.timestamp = 11;
        await act(async () => vi.advanceTimersByTimeAsync(1000));
        const next = useRoastingStore.getState();
        expect(next.liveData).toBe(display);
        expect(next.observation?.quality).toBe('stale');
        expect(next.observation?.isNew).toBe(false);
        expect(next.observation?.lastValidReceivedAtMs).toBe(lastValid);
    });
});

it('keeps the last display value and marks spike rejects invalid', async () => {
    await withMutablePoll(async ({ payload, display, lastValid }) => {
        payload.bt = 1372;
        payload.bt_raw = 1372;
        payload.timestamp = 11;
        await act(async () => vi.advanceTimersByTimeAsync(1000));
        const next = useRoastingStore.getState();
        expect(next.liveData).toBe(display);
        expect(next.liveData?.bt).toBe(200);
        expect(next.observation?.quality).toBe('spike');
        expect(next.observation?.lastValidReceivedAtMs).toBe(lastValid);
    });
});

it('does not treat a repeated device timestamp as a new observation', async () => {
    await withMutablePoll(async ({ lastValid }) => {
        await act(async () => vi.advanceTimersByTimeAsync(1000));
        const next = useRoastingStore.getState();
        expect(next.observation?.quality).toBe('retransmit');
        expect(next.observation?.isNew).toBe(false);
        expect(next.observation?.lastValidReceivedAtMs).toBe(lastValid);
    });
});

it('does not apply an in-flight observation from a previous sidecar generation', async () => {
    let resolveRead = (_reading: unknown) => {};
    await withSidecarReadyPoll(
        () => {
            mocks.getTemperatures.mockReturnValueOnce(
                new Promise((resolve) => {
                    resolveRead = resolve;
                }),
            );
        },
        async (ready) => {
            act(() => ready());
            await act(async () => resolveRead(reading({ timestamp: 1, bt: 199, bt_raw: 199 })));
            expect(useRoastingStore.getState().observation).toBeNull();
            mocks.getTemperatures.mockResolvedValue(reading({ timestamp: 2, bt: 198, bt_raw: 198 }));
            await act(async () => vi.advanceTimersByTimeAsync(500));
            expect(useRoastingStore.getState().observation).toMatchObject({
                quality: 'valid',
                lastValidDeviceTimestamp: 2,
            });
        },
    );
});

it('resets the BT filter on sidecar-ready so prior device samples are not inherited', async () => {
    await withSidecarReadyPoll(
        () => {
            mocks.getTemperatures.mockResolvedValue(reading({ timestamp: 1, bt: 200, bt_raw: 200 }));
        },
        async (ready) => {
            expect(useRoastingStore.getState().liveData?.bt).toBe(200);
            act(() => ready());
            mocks.getTemperatures.mockResolvedValue(reading({ timestamp: 2, bt: 50, bt_raw: 50 }));
            await act(async () => vi.advanceTimersByTimeAsync(500));
            expect(useRoastingStore.getState().liveData?.bt).toBe(50);
            expect(useRoastingStore.getState().observation).toMatchObject({
                quality: 'valid',
                lastValidDeviceTimestamp: 2,
            });
        },
    );
});

it('does not refresh last-valid time on poll error or null BT', async () => {
    await withMutablePoll(async ({ lastValid }) => {
        mocks.getTemperatures.mockRejectedValueOnce(new Error('timeout'));
        mocks.getStatus.mockResolvedValue({ connected: true, reconnecting: true });
        await act(async () => vi.advanceTimersByTimeAsync(1000));
        expect(useRoastingStore.getState().observation?.quality).toBe('poll_error');
        expect(useRoastingStore.getState().observation?.lastValidReceivedAtMs).toBe(lastValid);
        mocks.getTemperatures.mockResolvedValue(reading({ bt: null, bt_raw: null, timestamp: 12 }));
        await act(async () => vi.advanceTimersByTimeAsync(1000));
        expect(useRoastingStore.getState().observation?.quality).toBe('null');
        expect(useRoastingStore.getState().observation?.lastValidReceivedAtMs).toBe(lastValid);
    });
});

const flushPendingPoll = async () => {
    await act(async () => {
        vi.advanceTimersByTime(1000);
        await Promise.resolve();
        await Promise.resolve();
        await Promise.resolve();
    });
};

const holdStatus = () => {
    let resolve = (_status: { connected: boolean; reconnecting?: boolean; error?: string | null }) => {};
    mocks.getStatus.mockImplementationOnce(
        () =>
            new Promise((r) => {
                resolve = r;
            }),
    );
    return (status: { connected: boolean; reconnecting?: boolean; error?: string | null }) => resolve(status);
};

it.each([
    {
        name: 'null BT',
        arrange: () => mocks.getTemperatures.mockResolvedValueOnce(reading({ bt: null, bt_raw: null, timestamp: 12 })),
        quality: 'null' as const,
    },
    {
        name: 'temperature reject',
        arrange: () => mocks.getTemperatures.mockRejectedValueOnce(new Error('timeout')),
        quality: 'poll_error' as const,
    },
])('publishes $quality while getStatus is still pending ($name)', async ({ arrange, quality }) => {
    await withMutablePoll(async ({ lastValid }) => {
        arrange();
        const finishStatus = holdStatus();
        await flushPendingPoll();
        expect(useRoastingStore.getState().observation?.quality).toBe(quality);
        expect(useRoastingStore.getState().observation?.lastValidReceivedAtMs).toBe(lastValid);
        await act(async () => {
            finishStatus({ connected: true, reconnecting: true });
            await Promise.resolve();
        });
        expect(useRoastingStore.getState().observation?.quality).toBe(quality);
        expect(useRoastingStore.getState().observation?.lastValidReceivedAtMs).toBe(lastValid);
    });
});

it('does not keep valid quality after an unauthorized temperature poll', async () => {
    await withMutablePoll(async ({ lastValid }) => {
        const statusCalls = mocks.getStatus.mock.calls.length;
        mocks.getTemperatures.mockRejectedValueOnce(new Error('unauthorized'));
        await flushPendingPoll();
        expect(useRoastingStore.getState().observation?.quality).toBe('poll_error');
        expect(useRoastingStore.getState().observation?.lastValidReceivedAtMs).toBe(lastValid);
        expect(mocks.getStatus).toHaveBeenCalledTimes(statusCalls);
    });
});

it('does not apply a late poll error from a previous sidecar generation', async () => {
    let rejectRead = (_error: Error) => {};
    let resolveStatus = (_status: { connected: boolean }) => {};
    await withSidecarReadyPoll(
        () => {
            mocks.getTemperatures.mockReturnValueOnce(
                new Promise((_resolve, reject) => {
                    rejectRead = reject;
                }),
            );
            mocks.getStatus.mockReturnValue(
                new Promise((resolve) => {
                    resolveStatus = resolve;
                }),
            );
        },
        async (ready) => {
            act(() => ready());
            await act(async () => rejectRead(new Error('timeout')));
            expect(useRoastingStore.getState().observation).toBeNull();
            await act(async () => {
                resolveStatus({ connected: true });
                await Promise.resolve();
            });
            expect(useRoastingStore.getState().observation).toBeNull();
        },
    );
});

it('ignores the old phase response even before React runs polling cleanup', async () => {
    mocks.initSessionTsv.mockResolvedValue(undefined);
    let resolveRead = (_reading: unknown) => {};
    mocks.getTemperatures.mockReturnValueOnce(
        new Promise((resolve) => {
            resolveRead = resolve;
        }),
    );
    const root = renderProbe(500);
    try {
        await flushReady();
        useRoastingStore.setState({ phase: 'standby' });
        await act(async () => resolveRead({ bt: 200, bt_raw: 200, timestamp: 1 }));
        expect(useRoastingStore.getState().rawTemperature).toBeNull();
        expect(mocks.enqueueTsvRow).not.toHaveBeenCalled();
    } finally {
        act(() => root.unmount());
    }
});

const toastCount = () => useToastStore.getState().toasts.length;

it('toasts once when a healthy link drops, stays quiet after dismiss and remount, then toasts again after recovery', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-09-20T12:00:00Z'));
    mocks.initSessionTsv.mockResolvedValue(undefined);
    mocks.getStatus.mockResolvedValue({ connected: true, reconnecting: false });
    mocks.getTemperatures.mockResolvedValue(reading({ timestamp: 10 }));
    useRoastingStore.setState({
        phase: 'roasting',
        sessionId: 'issue-649',
        roastStartMs: Date.now() - 1000,
    });
    const setConnected = (connected: boolean, capabilities?: string[]) => {
        useRoastingStore.getState().setConnected(connected, capabilities);
    };
    const Probe = () => {
        useSidecarPolling({
            isActive: true,
            phase: 'roasting',
            pollIntervalMs: 1000,
            enterPreheating: vi.fn(),
            setConnected,
            sessionId: 'issue-649',
        });
        return null;
    };
    const mount = () => {
        const next = createRoot(document.createElement('div'));
        act(() => next.render(createElement(Probe)));
        return next;
    };

    let root = mount();
    try {
        await flushReady();
        expect(toastCount()).toBe(0);

        mocks.getTemperatures.mockResolvedValue(reading({ bt: null, bt_raw: null, timestamp: 11 }));
        mocks.getStatus.mockResolvedValue({ connected: false, reconnecting: false });
        await act(async () => {
            await vi.advanceTimersByTimeAsync(1000);
        });
        expect(toastCount()).toBe(1);
        expect(useRoastingStore.getState().phase).toBe('roasting');
        expect(useRoastingStore.getState().sessionId).toBe('issue-649');
        expect(useRoastingStore.getState().sidecarConnected).toBe(false);

        act(() => {
            const [toast] = useToastStore.getState().toasts;
            if (toast) useToastStore.getState().dismiss(toast.id);
        });
        await act(async () => {
            await vi.advanceTimersByTimeAsync(1000);
        });
        expect(toastCount()).toBe(0);

        act(() => root.unmount());
        root = mount();
        await flushReady();
        await act(async () => {
            await vi.advanceTimersByTimeAsync(1000);
        });
        expect(toastCount()).toBe(0);
        expect(useRoastingStore.getState().phase).toBe('roasting');

        mocks.getStatus.mockResolvedValue({ connected: true, reconnecting: false });
        mocks.getTemperatures.mockResolvedValue(reading({ timestamp: 40, bt: 190, bt_raw: 190 }));
        await act(async () => {
            await vi.advanceTimersByTimeAsync(1000);
        });
        expect(toastCount()).toBe(0);
        expect(useRoastingStore.getState().sidecarConnected).toBe(true);

        mocks.getStatus.mockResolvedValue({ connected: false, reconnecting: true });
        mocks.getTemperatures.mockRejectedValue(new Error('timeout'));
        await act(async () => {
            await vi.advanceTimersByTimeAsync(1000);
        });
        expect(toastCount()).toBe(1);
        expect(useRoastingStore.getState().phase).toBe('roasting');
        expect(useRoastingStore.getState().sessionId).toBe('issue-649');
        expect(useRoastingStore.getState().reconnecting).toBe(true);
        expect(useRoastingStore.getState().sidecarConnected).toBe(true);
    } finally {
        act(() => root.unmount());
    }
});

it('stays silent for one communication fault or a temperature spike, and toasts on the third fault', async () => {
    await withMutablePoll(async ({ payload }) => {
        mocks.getTemperatures.mockRejectedValueOnce(new Error('timeout'));
        mocks.getStatus.mockResolvedValue({ connected: true, reconnecting: false });
        await act(async () => {
            await vi.advanceTimersByTimeAsync(1000);
        });
        expect(useRoastingStore.getState().observation?.quality).toBe('poll_error');
        expect(toastCount()).toBe(0);

        mocks.getTemperatures.mockImplementation(async () => ({ ...payload, bt: 1372, bt_raw: 1372, timestamp: 11 }));
        await act(async () => {
            await vi.advanceTimersByTimeAsync(1000);
        });
        expect(useRoastingStore.getState().observation?.quality).toBe('spike');
        expect(toastCount()).toBe(0);

        payload.stale = true;
        payload.bt = 200;
        payload.bt_raw = 200;
        mocks.getTemperatures.mockImplementation(async () => ({ ...payload }));
        await act(async () => {
            await vi.advanceTimersByTimeAsync(1000);
        });
        expect(useRoastingStore.getState().observation?.quality).toBe('stale');
        expect(toastCount()).toBe(0);
        payload.timestamp = 12;
        await act(async () => {
            await vi.advanceTimersByTimeAsync(1000);
        });
        expect(toastCount()).toBe(0);
        payload.timestamp = 13;
        await act(async () => {
            await vi.advanceTimersByTimeAsync(1000);
        });
        expect(toastCount()).toBe(1);
        expect(useRoastingStore.getState().phase).toBe('roasting');
    });
});

it('toasts when three null temperatures arrive while status stays connected', async () => {
    await withMutablePoll(async () => {
        mocks.getStatus.mockResolvedValue({ connected: true, reconnecting: false });
        mocks.getTemperatures.mockResolvedValue(reading({ bt: null, bt_raw: null, timestamp: 12 }));
        await act(async () => {
            await vi.advanceTimersByTimeAsync(1000);
        });
        await act(async () => {
            await vi.advanceTimersByTimeAsync(1000);
        });
        expect(toastCount()).toBe(0);
        expect(useRoastingStore.getState().observation?.quality).toBe('null');
        await act(async () => {
            await vi.advanceTimersByTimeAsync(1000);
        });
        expect(toastCount()).toBe(1);
        expect(useRoastingStore.getState().phase).toBe('roasting');
    });
});

it('toasts again after a non-stale temperature recovers a fault streak', async () => {
    await withMutablePoll(async ({ payload }) => {
        mocks.getStatus.mockResolvedValue({ connected: true, reconnecting: false });
        mocks.getTemperatures.mockRejectedValue(new Error('ERR_FAILED'));
        for (let i = 0; i < 3; i++) {
            await act(async () => {
                await vi.advanceTimersByTimeAsync(1000);
            });
        }
        expect(toastCount()).toBe(1);
        act(() => {
            for (const toast of useToastStore.getState().toasts) useToastStore.getState().dismiss(toast.id);
        });

        // Same device clock as the last good read. The chart still shows a live BT.
        payload.bt = 210;
        payload.bt_raw = 210;
        payload.stale = false;
        payload.timestamp = 10;
        mocks.getTemperatures.mockImplementation(async () => ({ ...payload }));
        await act(async () => {
            await vi.advanceTimersByTimeAsync(1000);
        });
        expect(useRoastingStore.getState().liveData?.bt).toBe(210);
        expect(useRoastingStore.getState().observation?.quality).toBe('retransmit');
        expect(toastCount()).toBe(0);

        mocks.getTemperatures.mockRejectedValue(new Error('ERR_FAILED'));
        for (let i = 0; i < 3; i++) {
            await act(async () => {
                await vi.advanceTimersByTimeAsync(1000);
            });
        }
        expect(toastCount()).toBe(1);
        expect(useRoastingStore.getState().phase).toBe('roasting');
    });
});

it('does not treat unauthorized temperature polls as an unstable link', async () => {
    await withMutablePoll(async () => {
        for (let i = 0; i < 3; i++) {
            mocks.getTemperatures.mockRejectedValueOnce(new Error('unauthorized'));
            await act(async () => {
                await vi.advanceTimersByTimeAsync(1000);
            });
        }
        expect(toastCount()).toBe(0);
        expect(useRoastingStore.getState().phase).toBe('roasting');
    });
});

it('moves the complete already observed auto-Charge tail and its events into the same roast', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-10-27T12:00:00Z'));
    mocks.initSessionTsv.mockResolvedValue(undefined);
    vi.mocked(writeBbpTsv).mockResolvedValue(undefined);
    mocks.getTemperatures.mockReturnValue(new Promise(() => {}));
    useRoastingStore.getState().reset();
    useRoastingStore.setState({ phase: 'standby' });
    const now = Date.now();
    const wait = useBbpStore.getState();
    wait.begin(
        now - 10_000,
        [0, 4, 5, 8].map((t) => ({ t, bt: 210 - t, btRaw: 211 - t, et: 200, heater: 0, fan: 40, drum: 50 })),
    );
    wait.setEvents(
        [4, 5, 8].map((timeSec) => ({ id: `e-${timeSec}`, time: '', timeSec, event: 'Note', temp: '', note: 'keep' })),
    );
    const root = createRoot(document.createElement('div'));
    const Probe = () => {
        const phase = useRoastingStore((s) => s.phase);
        const sessionId = useRoastingStore((s) => s.sessionId);
        useSidecarPolling({
            isActive: true,
            phase,
            sessionId,
            chargeBt: 205,
            pollIntervalMs: 1000,
            enterPreheating: vi.fn(),
            setConnected: vi.fn(),
        });
        return null;
    };
    try {
        act(() => root.render(createElement(Probe)));
        await flushReady();
        act(() => {
            useRoastingStore.getState().startCharge(now - 5000, 'owner', { bt: 205, unit: 'C' });
        });
        expect(useRoastingStore.getState().livePoints.map((p) => [p.time, p.btRaw])).toEqual([
            [0, 206],
            [3, 203],
        ]);
        expect(useRoastingStore.getState().logEntries.map((e) => [e.event, e.timeSec])).toEqual([
            ['Charge', 0],
            ['Note', 0],
            ['Note', 3],
        ]);
        expect(useRoastingStore.getState().bbpCapture?.points).toHaveLength(4);
        expect(useBbpStore.getState().finalized?.events).toMatchObject([{ id: 'e-4', time_sec: -1 }]);
        expect(mocks.enqueueTsvRow.mock.calls.filter(([, row]) => row.startsWith('0.00\t'))).toHaveLength(1);
    } finally {
        act(() => root.unmount());
        useBbpStore.getState().abort();
    }
});

const machine = (id: string) => ({
    machine_id: id,
    machine_name: id,
    machine_roaster_key: null,
    machine_brand: null,
    machine_protocol: null,
});

it.each([
    { fallback: 'null BT', ownership: 'generation' },
    { fallback: 'null BT', ownership: 'machine' },
    { fallback: 'null BT', ownership: 'phase' },
    { fallback: 'poll error', ownership: 'generation' },
    { fallback: 'poll error', ownership: 'machine' },
    { fallback: 'poll error', ownership: 'phase' },
] as const)('does not apply a late $fallback status after $ownership changes', async ({ fallback, ownership }) => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-11-07T12:00:00Z'));
    mocks.initSessionTsv.mockResolvedValue(undefined);
    const ready = captureSidecarReady();
    mocks.getTemperatures.mockResolvedValue(reading({ timestamp: 10 }));
    mocks.getStatus.mockResolvedValue({ connected: true, reconnecting: false });
    useRoastingStore.setState({
        phase: 'roasting',
        sessionId: 'late-status',
        roastStartMs: Date.now() - 1000,
        sidecarConnected: true,
        reconnecting: false,
        sidecarError: null,
        machineSnapshot: machine('current'),
    });
    const root = createRoot(document.createElement('div'));
    const Probe = () => {
        useSidecarPolling({
            isActive: true,
            phase: 'roasting',
            pollIntervalMs: 1000,
            enterPreheating: vi.fn(),
            setConnected: useRoastingStore.getState().setConnected,
            sessionId: 'late-status',
        });
        return null;
    };
    try {
        act(() => root.render(createElement(Probe)));
        await flushReady();
        const finishStatus = holdStatus();
        if (fallback === 'null BT') {
            mocks.getTemperatures.mockResolvedValueOnce(reading({ bt: null, bt_raw: null, timestamp: 11 }));
        } else {
            mocks.getTemperatures.mockRejectedValueOnce(new Error('timeout'));
        }
        await flushPendingPoll();
        if (ownership === 'generation') act(() => ready());
        if (ownership === 'machine') useRoastingStore.setState({ machineSnapshot: machine('next') });
        if (ownership === 'phase') useRoastingStore.setState({ phase: 'standby' });
        const before = useRoastingStore.getState();
        const tsvWrites = mocks.enqueueTsvRow.mock.calls.length;
        await act(async () => {
            finishStatus({ connected: false, reconnecting: true, error: 'read failed' });
            await Promise.resolve();
            await Promise.resolve();
        });
        const after = useRoastingStore.getState();
        expect(after.reconnecting).toBe(before.reconnecting);
        expect(after.sidecarError).toBe(before.sidecarError);
        expect(after.sidecarConnected).toBe(before.sidecarConnected);
        expect(after.livePoints).toEqual(before.livePoints);
        expect(after.observation).toBe(before.observation);
        expect(after.displayObservation).toBe(before.displayObservation);
        expect(mocks.enqueueTsvRow).toHaveBeenCalledTimes(tsvWrites);
        expect(toastCount()).toBe(0);
    } finally {
        act(() => root.unmount());
    }
});

it('records the next sample after a discarded late status', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-11-07T12:00:00Z'));
    mocks.initSessionTsv.mockResolvedValue(undefined);
    mocks.getTemperatures.mockResolvedValue(reading({ timestamp: 10 }));
    mocks.getStatus.mockResolvedValue({ connected: true, reconnecting: false });
    useRoastingStore.setState({
        phase: 'roasting',
        sessionId: 'late-status-next',
        roastStartMs: Date.now() - 1000,
        sidecarConnected: true,
        reconnecting: false,
        sidecarError: null,
        machineSnapshot: machine('current'),
    });
    const root = createRoot(document.createElement('div'));
    const Probe = () => {
        useSidecarPolling({
            isActive: true,
            phase: 'roasting',
            pollIntervalMs: 1000,
            enterPreheating: vi.fn(),
            setConnected: useRoastingStore.getState().setConnected,
            sessionId: 'late-status-next',
        });
        return null;
    };
    try {
        act(() => root.render(createElement(Probe)));
        await flushReady();
        const points = useRoastingStore.getState().livePoints.length;
        const finishStatus = holdStatus();
        mocks.getTemperatures.mockResolvedValueOnce(reading({ bt: null, bt_raw: null, timestamp: 11 }));
        await flushPendingPoll();
        useRoastingStore.setState({ machineSnapshot: machine('next') });
        await act(async () => {
            finishStatus({ connected: false, reconnecting: true, error: 'read failed' });
            await Promise.resolve();
            await Promise.resolve();
        });
        expect(useRoastingStore.getState().reconnecting).toBe(false);
        expect(useRoastingStore.getState().livePoints).toHaveLength(points);
        mocks.getTemperatures.mockResolvedValue(reading({ timestamp: 12, bt: 201, bt_raw: 201 }));
        await act(async () => vi.advanceTimersByTimeAsync(1000));
        expect(useRoastingStore.getState().reconnecting).toBe(false);
        expect(useRoastingStore.getState().livePoints.length).toBeGreaterThan(points);
        const pointsAfter = useRoastingStore.getState().livePoints;
        expect(pointsAfter[pointsAfter.length - 1]?.bt).toBe(201);
    } finally {
        act(() => root.unmount());
    }
});

it.each(['machine', 'phase', 'generation', 'unmount'] as const)(
    'does not apply an idle status after %s changes',
    async (ownership) => {
        const ready = captureSidecarReady();
        let release = (_status: {
            connected: boolean;
            reconnecting?: boolean;
            error?: string | null;
            capabilities?: string[];
        }) => {};
        mocks.getStatus.mockReturnValue(
            new Promise((resolve) => {
                release = resolve;
            }),
        );
        const enterPreheating = vi.fn();
        useRoastingStore.setState({
            phase: 'idle',
            sidecarConnected: true,
            reconnecting: false,
            sidecarError: null,
            machineSnapshot: machine('current'),
        });
        const root = createRoot(document.createElement('div'));
        const Probe = () => {
            useSidecarPolling({
                isActive: true,
                phase: 'idle',
                pollIntervalMs: 60_000,
                enterPreheating,
                setConnected: useRoastingStore.getState().setConnected,
                sessionId: null,
            });
            return null;
        };
        try {
            act(() => root.render(createElement(Probe)));
            await vi.waitFor(() => expect(mocks.getStatus).toHaveBeenCalled());
            if (ownership === 'machine') useRoastingStore.setState({ machineSnapshot: machine('next') });
            if (ownership === 'phase') useRoastingStore.setState({ phase: 'roasting' });
            if (ownership === 'generation') act(() => ready());
            if (ownership === 'unmount') act(() => root.unmount());
            await act(async () => {
                release({ connected: false, reconnecting: true, error: 'read failed', capabilities: ['heater'] });
                await Promise.resolve();
                await Promise.resolve();
            });
            expect(enterPreheating).not.toHaveBeenCalled();
            expect(useRoastingStore.getState().reconnecting).toBe(false);
            expect(useRoastingStore.getState().sidecarError).toBeNull();
            expect(useRoastingStore.getState().sidecarConnected).toBe(true);
            if (ownership === 'machine') expect(useRoastingStore.getState().machineSnapshot?.machine_id).toBe('next');
            if (ownership === 'phase') expect(useRoastingStore.getState().phase).toBe('roasting');
            expect(toastCount()).toBe(0);
        } finally {
            act(() => root.unmount());
        }
    },
);

it('still enters preheating when an idle status stays current', async () => {
    mocks.getStatus.mockResolvedValue({ connected: true, capabilities: ['heater'] });
    const enterPreheating = vi.fn((capabilities?: string[]) =>
        useRoastingStore.getState().enterPreheating(capabilities),
    );
    useRoastingStore.setState({ phase: 'idle', sidecarConnected: false });
    const root = createRoot(document.createElement('div'));
    const Probe = () => {
        useSidecarPolling({
            isActive: true,
            phase: 'idle',
            pollIntervalMs: 60_000,
            enterPreheating,
            setConnected: useRoastingStore.getState().setConnected,
            sessionId: null,
        });
        return null;
    };
    try {
        act(() => root.render(createElement(Probe)));
        await vi.waitFor(() => expect(enterPreheating).toHaveBeenCalledWith(['heater']));
        expect(useRoastingStore.getState().sidecarConnected).toBe(true);
        expect(useRoastingStore.getState().phase).toBe('preheating');
    } finally {
        act(() => root.unmount());
    }
});
