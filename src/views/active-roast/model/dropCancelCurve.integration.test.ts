// @vitest-environment jsdom
import { useBbpStore } from '@features/active-roast/model/bbp';
import { useRoastingStore } from '@features/active-roast/model/status';
import {
    _resetTsvWriterForTests,
    flushTsv,
    formatRoastTsvRow,
    formatTsvRows,
    sessionTsvPath,
    TSV_HEADER,
} from '@shared/lib/tsv-writer';
import type { LogEntry } from '@shared/types/roast';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { batchRoastFinished } from '../lib/active-roast-screen';
import { useRoastLifecycle } from './useRoastLifecycle';
import { type LiveRoastPoint, useSidecarPolling } from './useSidecarPolling';

const mocks = vi.hoisted(() => ({
    getTemperatures: vi.fn(),
    getStatus: vi.fn().mockResolvedValue({ connected: true }),
    waitUntilReady: vi.fn().mockResolvedValue({ connected: true }),
    resetRoast: vi.fn().mockResolvedValue({ ok: true }),
    enterStandby: vi.fn().mockResolvedValue({ ok: true }),
    listen: vi.fn().mockResolvedValue(() => {}),
}));

vi.mock('@tauri-apps/api/event', () => ({
    listen: mocks.listen,
}));

vi.mock('@shared/lib/sidecar', () => ({
    sidecar: {
        getTemperatures: mocks.getTemperatures,
        getStatus: mocks.getStatus,
        waitUntilReady: mocks.waitUntilReady,
        resetRoast: mocks.resetRoast,
        enterStandby: mocks.enterStandby,
    },
}));

const feature = vi.hoisted(() => ({ bbp: true }));
vi.mock('@shared/lib/features', () => ({
    FEATURE: { bbp: 'bbp' },
    useFeature: () => feature.bbp,
    useWriteAccess: () => true,
}));

vi.mock('@features/active-roast/model/useBatchQuota', () => ({
    useBatchQuota: () => ({ exceeded: false, isTrial: false, max: 99 }),
}));

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const files = new Map<string, string>();
let readingBt = 200;

const chargeLog = (bt: number): LogEntry => ({
    id: 'charge',
    time: '0:00',
    timeSec: 0,
    event: 'Charge',
    temp: String(bt),
    tempC: bt,
    note: '',
});

const point = (time: number, bt: number): LiveRoastPoint => ({
    time,
    label: `${Math.floor(time / 60)}:${String(Math.floor(time % 60)).padStart(2, '0')}`,
    bt,
    et: 210,
    ror: 1,
    ror_et: 1,
    heater: 40,
    fan: 30,
    drum: 50,
});

/** Issue probe: Charge 200, then 150, 180, plus a post-Drop sample that must be clipped. */
const planted = [point(0, 200), point(4, 150), point(8, 180), point(12, 100)];

type Harness = {
    points: LiveRoastPoint[];
    logs: LogEntry[];
    setLogs: (entries: LogEntry[]) => void;
    setPoints: (points: LiveRoastPoint[]) => void;
    lifecycle: ReturnType<typeof useRoastLifecycle>;
    disconnects: () => number;
    unmount: () => void;
};

const disconnects: boolean[] = [];

const setConnected = (connected: boolean, capabilities?: string[]) => {
    disconnects.push(connected);
    useRoastingStore.getState().setConnected(connected, capabilities);
};

const flush = async () => {
    await act(async () => {
        await Promise.resolve();
        await Promise.resolve();
        await Promise.resolve();
    });
};

const renderRoast = (): Harness => {
    const harness = {
        points: [] as LiveRoastPoint[],
        logs: [] as LogEntry[],
        setLogs: (_entries: LogEntry[]) => {},
        setPoints: (_points: LiveRoastPoint[]) => {},
        lifecycle: null as unknown as ReturnType<typeof useRoastLifecycle>,
    };
    const root = createRoot(document.createElement('div'));
    const Probe = () => {
        const phase = useRoastingStore((s) => s.phase);
        const sessionId = useRoastingStore((s) => s.sessionId);
        const sidecarConnected = useRoastingStore((s) => s.sidecarConnected);
        const logs = useRoastingStore((state) => state.logEntries);
        const setLogs = (entries: LogEntry[]) => useRoastingStore.getState().setLogEntries(entries);
        const { livePoints, setLivePoints } = useSidecarPolling({
            isActive: true,
            phase,
            pollIntervalMs: 1000,
            enterPreheating: () => useRoastingStore.getState().enterPreheating(),
            setConnected,
            sessionId,
            chargeBt: logs.find((entry) => entry.event === 'Charge')?.tempC ?? null,
        });
        const lifecycle = useRoastLifecycle({
            phase,
            sidecarConnected,
            rawBT: readingBt,
            unit: 'C',
            enterStandby: () => useRoastingStore.getState().enterStandby(),
            setConnected,
            resetAutoDetectionRef: { current: () => undefined },
            disableAutoChargeRef: { current: () => undefined },
            disableAutoDropRef: { current: () => undefined },
            rearmAutoChargeRef: { current: () => undefined },
            setZoomRange: () => undefined,
            setHoveredChartIndex: () => undefined,
            triggerChargeRef: { current: () => undefined },
        });
        harness.points = livePoints;
        harness.logs = logs;
        harness.setLogs = setLogs;
        harness.setPoints = setLivePoints;
        harness.lifecycle = lifecycle;
        return null;
    };
    act(() => root.render(createElement(Probe)));
    return Object.assign(harness, {
        disconnects: () => disconnects.filter((connected) => connected === false).length,
        unmount: () => {
            act(() => root.unmount());
        },
    });
};

const emptyBbp = {
    active: false,
    recording: false,
    liveGeneration: '',
    startMs: 0,
    points: [],
    events: [],
    finalized: null,
    finalizedPoints: [],
};

beforeEach(() => {
    feature.bbp = true;
    readingBt = 200;
    disconnects.length = 0;
    files.clear();
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-10-01T00:00:00Z'));
    mocks.getStatus.mockResolvedValue({ connected: true });
    mocks.waitUntilReady.mockResolvedValue({ connected: true });
    mocks.resetRoast.mockClear().mockResolvedValue({ ok: true });
    mocks.enterStandby.mockClear();
    mocks.listen.mockResolvedValue(() => {});
    let stamp = 1;
    mocks.getTemperatures.mockImplementation(async () => ({
        bt: readingBt,
        bt_raw: readingBt,
        timestamp: stamp++,
        et: 210,
        ror: 1,
        ror_et: 1,
        heater: 40,
        fan: 30,
        drum: 50,
    }));
    _resetTsvWriterForTests({
        write: async (path, contents, options) => {
            const prev = files.get(path) ?? '';
            files.set(path, options.append ? prev + contents : contents);
        },
        remove: async (path) => {
            files.delete(path);
        },
    });
    useBbpStore.setState(emptyBbp);
    useRoastingStore.setState({ completed: null });
    useRoastingStore.setState({
        phase: 'standby',
        sidecarConnected: true,
        sessionId: null,
        sessionOwnerId: 'owner',
        roastStartMs: 0,
        elapsed: 0,
        awaitingNextCharge: false,
        heatHoldAfterDrop: false,
        liveData: null,
    });
    localStorage.clear();
});

afterEach(() => {
    vi.useRealTimers();
    useRoastingStore.getState().reset();
    useBbpStore.setState(emptyBbp);
    useRoastingStore.setState({ completed: null });
    _resetTsvWriterForTests();
    localStorage.clear();
});

const chargeAndPlant = async (harness: Harness) => {
    await flush();
    await act(async () => {
        harness.setLogs([chargeLog(200)]);
        useRoastingStore.getState().startCharge(Date.now(), 'owner');
    });
    await flush();
    await act(async () => {
        harness.setPoints(planted);
    });
    const sessionId = useRoastingStore.getState().sessionId;
    expect(sessionId).toEqual(expect.any(String));
    vi.setSystemTime(Date.now() + 12_000);
    return sessionId as string;
};

const dropPlanted = (harness: Harness, onset: boolean) => {
    if (!onset) useRoastingStore.setState({ elapsed: 8 });
    act(() => {
        harness.lifecycle.finishDrop({
            livePoints: planted,
            ...(onset ? { onset: { timeSec: 8, bt: 180 } } : {}),
            commitSummary: () => undefined,
            holdAutoChargeUntilRecovery: () => undefined,
        });
    });
};

describe('End after a failed TSV append', () => {
    it('rewrites the full curve so the save flush no longer rejects', async () => {
        let appends = 0;
        _resetTsvWriterForTests({
            write: async (path, contents, options) => {
                if (options.append && ++appends === 2) throw new Error('EBUSY (os error 32)');
                files.set(path, options.append ? (files.get(path) ?? '') + contents : contents);
            },
        });
        const harness = renderRoast();
        try {
            await flush();
            await act(async () => {
                harness.setLogs([chargeLog(200)]);
                useRoastingStore.getState().startCharge(Date.now(), 'owner');
            });
            const sessionId = useRoastingStore.getState().sessionId as string;
            for (const bt of [201, 202, 203, 204]) {
                readingBt = bt;
                await act(async () => {
                    await vi.advanceTimersByTimeAsync(1000);
                });
            }
            await expect(flushTsv(sessionId)).rejects.toThrow('EBUSY');

            act(() => {
                harness.lifecycle.confirmEndRoast(() => undefined);
            });
            await act(async () => {
                await expect(flushTsv(sessionId)).resolves.toBeUndefined();
            });
            const snapshot = useRoastingStore.getState().completed?.snapshot;
            expect(snapshot?.sessionId).toBe(sessionId);
            expect(snapshot?.livePoints.length).toBeGreaterThan(3);
            expect(files.get(sessionTsvPath(sessionId))).toBe(
                `${TSV_HEADER}${formatTsvRows(snapshot?.livePoints ?? [], formatRoastTsvRow)}`,
            );
        } finally {
            harness.unmount();
        }
    });

    it('End after Drop keeps the Drop-clipped file', async () => {
        const harness = renderRoast();
        try {
            const sessionId = await chargeAndPlant(harness);
            dropPlanted(harness, true);
            readingBt = 210;
            await act(async () => {
                await vi.advanceTimersByTimeAsync(1000);
            });
            await act(async () => {
                await flushTsv(sessionId);
            });
            const clipped = files.get(sessionTsvPath(sessionId));
            act(() => {
                harness.lifecycle.confirmEndRoast(() => undefined);
            });
            await act(async () => {
                await flushTsv();
            });
            expect(files.get(sessionTsvPath(sessionId))).toBe(clipped);
            expect(clipped).not.toContain('12.00\t100\t');
            expect([...files.keys()].filter((path) => path.startsWith('session_'))).toEqual([
                sessionTsvPath(sessionId),
            ]);
        } finally {
            harness.unmount();
        }
    });
});

describe('Drop cancel keeps the roast curve (#638)', () => {
    it.each([true, false])('30s Drop + 20s wait resumes at 50s with a continuous saved curve (BBP %s)', async (bbp) => {
        feature.bbp = bbp;
        const harness = renderRoast();
        try {
            const sessionId = await chargeAndPlant(harness);
            await act(async () => {
                await vi.advanceTimersByTimeAsync(18_000);
            });
            act(() => {
                harness.lifecycle.finishDrop({
                    livePoints: harness.points,
                    commitSummary: () => undefined,
                    holdAutoChargeUntilRecovery: () => undefined,
                });
            });
            readingBt = 215;
            await act(async () => {
                await vi.advanceTimersByTimeAsync(20_000);
            });
            act(() => {
                expect(harness.lifecycle.cancelDrop()).toBe(true);
            });
            expect(useRoastingStore.getState().elapsed).toBe(50);
            expect(useRoastingStore.getState().sessionId).toBe(sessionId);
            expect(harness.points.some((sample) => sample.time > 30 && sample.time <= 50 && sample.bt === 215)).toBe(
                true,
            );
            await flushTsv(sessionId);
            expect(files.get(sessionTsvPath(sessionId))).toContain('50.00\t215\t');
            await act(async () => {
                await vi.advanceTimersByTimeAsync(1000);
            });
            expect(useRoastingStore.getState().elapsed).toBe(51);
        } finally {
            harness.unmount();
        }
    });

    it('auto Drop cancel restores the lookback and wait to the TSV, and the next poll appends', async () => {
        const harness = renderRoast();
        try {
            const sessionId = await chargeAndPlant(harness);
            const path = sessionTsvPath(sessionId);
            dropPlanted(harness, true);
            await act(async () => {
                await flushTsv(sessionId);
            });
            const clipped = files.get(path) ?? '';
            expect(clipped).toContain('4.00\t150\t');
            expect(clipped).toContain('8.00\t180\t');
            expect(clipped).not.toContain('12.00\t100\t');

            readingBt = 210;
            await act(async () => {
                await vi.advanceTimersByTimeAsync(1000);
            });
            expect(harness.points.some((sample) => sample.bt === 210)).toBe(true);

            const resets = mocks.resetRoast.mock.calls.length;
            const droppedConnections = harness.disconnects();
            await act(async () => {
                expect(harness.lifecycle.cancelDrop()).toBe(true);
            });
            await flush();

            expect(harness.points.map((sample) => sample.bt).slice(0, 4)).toEqual([200, 150, 180, 100]);
            expect(harness.points.some((sample) => sample.bt === 210 && sample.time > 12)).toBe(true);
            expect(harness.logs.map((entry) => entry.event)).toEqual(['Charge']);
            expect(useRoastingStore.getState().phase).toBe('roasting');
            expect(useRoastingStore.getState().sessionId).toBe(sessionId);
            expect(useRoastingStore.getState().elapsed).toBe(13);
            expect(useRoastingStore.getState().heatHoldAfterDrop).toBe(false);
            expect(useRoastingStore.getState().sidecarConnected).toBe(true);
            expect(mocks.resetRoast).toHaveBeenCalledTimes(resets);
            expect(harness.disconnects()).toBe(droppedConnections);
            expect(
                batchRoastFinished(
                    useRoastingStore.getState().heatHoldAfterDrop,
                    false,
                    harness.logs.some((entry) => entry.event === 'Drop'),
                ),
            ).toBe(false);
            expect(useBbpStore.getState().finalized).toBeNull();
            expect(useBbpStore.getState().active).toBe(false);

            await act(async () => {
                await flushTsv(sessionId);
            });
            expect(files.get(path)).toContain('4.00\t150\t');
            expect(files.get(path)).toContain('12.00\t100\t');

            readingBt = 216;
            await act(async () => {
                await vi.advanceTimersByTimeAsync(1000);
            });
            expect(harness.points.map((sample) => sample.bt).slice(0, 3)).toEqual([200, 150, 180]);
            expect(harness.points[harness.points.length - 1]?.time).toBeGreaterThan(13);
            expect(harness.points[harness.points.length - 1]?.bt).toBe(216);
            expect(harness.points[harness.points.length - 1]?.time).toBeGreaterThan(13);

            await act(async () => {
                await flushTsv(sessionId);
            });
            const continued = files.get(path) ?? '';
            expect(continued).toContain('4.00\t150\t');
            expect(continued).toContain('8.00\t180\t');
            expect(continued).toContain('\t216\t');

            act(() => {
                harness.lifecycle.finishDrop({
                    livePoints: harness.points,
                    onset: { timeSec: harness.points[harness.points.length - 1]?.time ?? 0, bt: 216 },
                    commitSummary: () => undefined,
                    holdAutoChargeUntilRecovery: () => undefined,
                });
            });
            await act(async () => {
                await flushTsv(sessionId);
            });
            const resaved = files.get(path) ?? '';
            expect(resaved).toContain('4.00\t150\t');
            expect(resaved).toContain('8.00\t180\t');
            expect(resaved).toContain('\t216\t');
            expect(resaved).toContain('12.00\t100\t');
        } finally {
            harness.unmount();
        }
    });

    it('BBP off: manual Drop cancel restores the series and unlocks heat control', async () => {
        feature.bbp = false;
        const harness = renderRoast();
        try {
            await chargeAndPlant(harness);
            dropPlanted(harness, false);
            readingBt = 210;
            await act(async () => {
                await vi.advanceTimersByTimeAsync(1000);
            });
            const droppedConnections = harness.disconnects();
            await act(async () => {
                expect(harness.lifecycle.cancelDrop()).toBe(true);
            });
            await flush();
            expect(harness.points.map((sample) => sample.bt).slice(0, 4)).toEqual([200, 150, 180, 100]);
            expect(harness.points.some((sample) => sample.bt === 210 && sample.time > 12)).toBe(true);
            expect(useBbpStore.getState().active).toBe(false);
            expect(useRoastingStore.getState().heatHoldAfterDrop).toBe(false);
            expect(useRoastingStore.getState().sidecarConnected).toBe(true);
            expect(harness.disconnects()).toBe(droppedConnections);
            expect(
                batchRoastFinished(
                    useRoastingStore.getState().heatHoldAfterDrop,
                    false,
                    harness.logs.some((entry) => entry.event === 'Drop'),
                ),
            ).toBe(false);
        } finally {
            harness.unmount();
        }
    });

    it('the next Charge keeps its observed 00:00 sample and finalizes BBP over a long wait curve', async () => {
        const harness = renderRoast();
        try {
            const droppedId = await chargeAndPlant(harness);
            dropPlanted(harness, true);
            await act(async () => {
                await vi.advanceTimersByTimeAsync(3000);
            });
            expect(harness.points.length).toBeGreaterThan(2);

            await act(async () => {
                useBbpStore.getState().begin(Date.now() - 3000, [
                    { t: 0, bt: 190, et: 200, heater: null, fan: 0, drum: 0 },
                    { t: 2, bt: 188, et: 200, heater: null, fan: 0, drum: 0 },
                ]);
                harness.setLogs([chargeLog(210)]);
                useRoastingStore.getState().startCharge();
            });

            // The existing observation at the boundary owns 00:00; do not replace it with a synthetic Charge BT.
            expect(harness.points.map((sample) => [sample.time, sample.bt])).toEqual([[0, 200]]);
            expect(harness.logs.find((entry) => entry.event === 'Charge')?.tempC).toBe(210);
            expect(useRoastingStore.getState().sessionId).not.toBe(droppedId);
            expect(useRoastingStore.getState().heatHoldAfterDrop).toBe(false);
            expect(useBbpStore.getState().finalized?.sessionId).toBe(useRoastingStore.getState().sessionId);
        } finally {
            harness.unmount();
        }
    });
});
