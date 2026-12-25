// @vitest-environment jsdom

import { useToastStore } from '@shared/store/toast';
import type { LogEntry } from '@shared/types/roast';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { playAlertSound } from '../lib/alertSound';
import { reduceSensorObservation, sensorObservationTick } from '../lib/sensorObservation';
import { useRoastingStore } from './status';
import { useRoastAlerts } from './useRoastAlerts';

vi.mock('../lib/alertSound', () => ({ playAlertSound: vi.fn(), primeAlertAudio: vi.fn() }));
const showToast = vi.fn();
vi.mock('@shared/i18n', () => ({
    i18n: { t: (key: string, values?: { minutes?: number }) => `${key}:${values?.minutes}` },
}));
vi.mock('./useEffectivePollInterval', () => ({ useEffectivePollIntervalMs: () => 1000 }));
(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

type Props = Parameters<typeof useRoastAlerts>[0];
const tp: LogEntry = { id: 'tp', event: 'TP', time: '1:00', timeSec: 60, temp: '100°C', note: '' };
const off = { afterChargeMin: null, beforeFcMin: null, beforeDropMin: null, afterDropMin: null };
const defaults: Props = {
    enabled: true,
    soundEnabled: true,
    soundKind: 'pulse',
    tpEnabled: true,
    rorCrashCPerMin: 0,
    btMaxC: 250,
    afterTurningPoint: false,
    logEntries: [],
    timeAlerts: off,
    referenceFcStartSec: 480,
    referenceDropSec: 600,
    chargeTempEnabled: true,
    referenceChargeBtC: null,
};

describe('roast alert lifecycle', () => {
    let root: Root;
    let alerts: ReturnType<typeof useRoastAlerts>;
    const Probe = (props: Props) => {
        alerts = useRoastAlerts(props);
        return null;
    };
    const render = (patch: Partial<Props> = {}) => {
        act(() => root.render(createElement(Probe, { ...defaults, ...patch })));
    };
    beforeEach(() => {
        vi.clearAllMocks();
        useToastStore.setState({ show: showToast });
        useRoastingStore.setState({
            phase: 'roasting',
            sessionId: 'batch-1',
            completed: null,
            elapsed: 60,
            liveData: null,
            displayObservation: null,
            sidecarConnected: true,
            reconnecting: false,
        });
        root = createRoot(document.createElement('div'));
    });
    afterEach(() => act(() => root.unmount()));

    describe('charge temperature', () => {
        let now = 0;
        let last: { bt: number | null; sec: number } | null;
        beforeEach(() => {
            now = 0;
            last = null;
            vi.spyOn(Date, 'now').mockImplementation(() => now);
        });
        afterEach(() => vi.restoreAllMocks());
        const observe = (bt: number | null, sec: number, quality: Parameters<typeof sensorObservationTick>[1] = {}) => {
            now = sec * 1000;
            act(() => {
                const store = useRoastingStore.getState();
                store.updateLiveData({
                    bt,
                    et: 220,
                    ror: 0,
                    ror_et: 0,
                    heater: 0,
                    fan: 0,
                    drum: 0,
                    timestamp: sec,
                    receivedAtMs: now,
                });
                store.updateDisplayObservation(
                    reduceSensorObservation(
                        store.displayObservation,
                        sensorObservationTick(now, { bt, deviceTimestamp: sec, ...quality }),
                    ),
                );
            });
        };
        const at = (bt: number | null, sec: number, phase: 'preheating' | 'standby' | 'roasting' = 'preheating') => {
            if (last) {
                for (let tick = last.sec + 1; tick < sec; tick++) observe(last.bt, tick);
            }
            act(() => useRoastingStore.setState({ phase }));
            observe(bt, sec);
            render({ referenceChargeBtC: 200 });
            last = { bt, sec };
        };

        it('rings after BT holds the target, once per wait, and clears on Charge', () => {
            at(150, 0);
            at(199, 10);
            expect(alerts).toEqual([]);
            at(200, 15);
            expect(alerts).toEqual(['charge-temp']);
            expect(playAlertSound).toHaveBeenCalledTimes(1);
            at(210, 20);
            expect(alerts).toEqual([]);
            at(200, 30);
            at(200, 36);
            expect(alerts).toEqual(['charge-temp']);
            expect(playAlertSound).toHaveBeenCalledTimes(1);
            at(200, 40, 'roasting');
            expect(alerts).toEqual([]);
        });

        it('stays fully off while sound is muted (global mute rule)', () => {
            const muted = (bt: number, sec: number) => {
                now = sec * 1000;
                useRoastingStore.setState({ phase: 'preheating', liveData: { bt } as never });
                render({ referenceChargeBtC: 200, soundEnabled: false });
            };
            muted(150, 0);
            muted(200, 15);
            muted(200, 30);
            expect(alerts).toEqual([]);
            expect(playAlertSound).not.toHaveBeenCalled();
        });

        it('ignores the fast fall through the target right after Drop, then rings on recovery', () => {
            at(210, 0, 'standby');
            at(200, 1, 'standby');
            at(150, 3, 'standby');
            expect(alerts).toEqual([]);
            at(199, 100, 'standby');
            at(200, 106, 'standby');
            expect(alerts).toEqual(['charge-temp']);
            expect(playAlertSound).toHaveBeenCalledTimes(1);
        });

        it('keeps the alarm through a dropped reading instead of ringing again', () => {
            at(200, 0);
            at(200, 5);
            at(null, 6);
            expect(alerts).toEqual(['charge-temp']);
            at(200, 7);
            at(200, 20);
            expect(playAlertSound).toHaveBeenCalledTimes(1);
        });

        it('starts a fresh wait when the reference target changes', () => {
            at(200, 0);
            at(200, 5);
            now = 6000;
            render({ referenceChargeBtC: 210 });
            expect(alerts).toEqual([]);
            observe(210, 7);
            render({ referenceChargeBtC: 210 });
            for (let sec = 8; sec <= 12; sec++) observe(209, sec);
            expect(alerts).toEqual(['charge-temp']);
            expect(playAlertSound).toHaveBeenCalledTimes(2);
        });

        it('finishes dwell on fresh identical store readings without changing liveData identity', () => {
            at(200, 0);
            const initial = useRoastingStore.getState().liveData;
            for (let sec = 1; sec < 5; sec++) observe(200, sec);
            expect(alerts).toEqual([]);
            observe(200, 5);
            expect(useRoastingStore.getState().liveData).toBe(initial);
            expect(alerts).toEqual(['charge-temp']);
            expect(playAlertSound).toHaveBeenCalledTimes(1);
        });

        it.each(['stale', 'null', 'retransmit', 'gap', 'disconnect', 'reconnecting'] as const)(
            'restarts unfinished dwell after %s instead of using retained BT',
            (interruption) => {
                at(200, 0);
                for (let sec = 1; sec <= 3; sec++) observe(200, sec);
                if (interruption === 'stale') observe(200, 4, { stale: true });
                if (interruption === 'null') observe(null, 4);
                if (interruption === 'retransmit') observe(200, 4, { deviceTimestamp: 3 });
                if (interruption === 'disconnect') {
                    act(() => useRoastingStore.getState().setConnected(false));
                    now = 10_000;
                    render({ referenceChargeBtC: 200 });
                    act(() => useRoastingStore.getState().setConnected(true));
                }
                if (interruption === 'reconnecting') {
                    act(() => useRoastingStore.getState().setReconnecting(true));
                    now = 10_000;
                    render({ referenceChargeBtC: 200 });
                    act(() => useRoastingStore.getState().setReconnecting(false));
                }
                now = 10_000;
                render({ referenceChargeBtC: 200 });
                expect(alerts).toEqual([]);
                expect(playAlertSound).not.toHaveBeenCalled();
                for (let sec = 11; sec < 16; sec++) observe(200, sec);
                expect(alerts).toEqual([]);
                observe(200, 16);
                expect(alerts).toEqual(['charge-temp']);
                expect(playAlertSound).toHaveBeenCalledTimes(1);
            },
        );

        it('does not replay an already consumed sound after stale readings and reconnect', () => {
            at(200, 0);
            at(200, 5);
            observe(200, 6, { stale: true });
            act(() => useRoastingStore.getState().setConnected(false));
            act(() => useRoastingStore.getState().setConnected(true));
            observe(210, 7);
            for (let sec = 8; sec <= 14; sec++) observe(200, sec);
            expect(alerts).toEqual(['charge-temp']);
            expect(playAlertSound).toHaveBeenCalledTimes(1);
        });
    });

    describe('charge temperature between batches', () => {
        let now = 0;
        beforeEach(() => {
            now = 0;
            vi.spyOn(Date, 'now').mockImplementation(() => now);
            useRoastingStore.setState({
                phase: 'standby',
                awaitingNextCharge: true,
                observation: null,
                rawTemperature: null,
            });
            render({ referenceChargeBtC: 217 });
        });
        afterEach(() => {
            vi.restoreAllMocks();
            useRoastingStore.setState({ awaitingNextCharge: false, observation: null, rawTemperature: null });
        });
        const read = (bt: number, sec: number, over: Parameters<typeof sensorObservationTick>[1] = {}) => {
            now = sec * 1000;
            act(() => {
                const store = useRoastingStore.getState();
                store.updateRawTemperature({ timestamp: sec, receivedAtMs: now, bt });
                store.updateSensorObservation(
                    reduceSensorObservation(
                        store.observation,
                        sensorObservationTick(now, { bt, deviceTimestamp: sec, ...over }),
                    ),
                );
            });
        };
        // The first minute runs on both clocks from the first reading of the wait.
        const bottom = () => {
            read(200, 0);
            for (const sec of [61, 62]) read(150, sec);
        };

        it('rings once 5°C before the target on the second reading, and clears on Charge', () => {
            bottom();
            read(211.9, 300);
            read(212, 301);
            expect(alerts).toEqual([]);
            read(213, 302);
            expect(alerts).toEqual(['charge-temp']);
            expect(playAlertSound).toHaveBeenCalledTimes(1);
            read(217, 306);
            read(230, 310);
            expect(alerts).toEqual([]);
            for (const sec of [320, 321, 322]) read(214, sec);
            expect(playAlertSound).toHaveBeenCalledTimes(1);
            act(() => useRoastingStore.setState({ phase: 'roasting', awaitingNextCharge: false }));
            expect(alerts).toEqual([]);
        });

        it('stays quiet at Drop, on the way down, and on one spike', () => {
            // A probe blip inside the first minute.
            for (const [sec, bt] of [
                [1, 190],
                [2, 190],
                [3, 215],
                [4, 215],
            ])
                read(bt, sec);
            // Falling through the target.
            for (const [sec, bt] of [
                [61, 219],
                [62, 217],
                [63, 214],
                [64, 180],
                [65, 150],
                [66, 150],
            ])
                read(bt, sec);
            read(214, 67);
            read(160, 68);
            expect(alerts).toEqual([]);
            expect(playAlertSound).not.toHaveBeenCalled();
        });

        it('a host clock set forward cannot pass the first minute before the sidecar read clock does', () => {
            const at = (bt: number, sec: number, hostMs: number) => {
                now = hostMs;
                act(() => {
                    const store = useRoastingStore.getState();
                    store.updateRawTemperature({ timestamp: sec, receivedAtMs: now, bt });
                    store.updateSensorObservation(
                        reduceSensorObservation(
                            store.observation,
                            sensorObservationTick(now, { bt, deviceTimestamp: sec }),
                        ),
                    );
                });
            };
            // The host clock leaps ten minutes; a bottom and the approach arrive seconds apart on the read clock.
            at(200, 0, 0);
            for (const [bt, sec] of [
                [150, 2],
                [150, 3],
                [213, 4],
                [213, 5],
            ])
                at(bt, sec, 600_000 + sec * 1000);
            expect(alerts).toEqual([]);
            for (const [bt, sec] of [
                [150, 61],
                [150, 62],
                [213, 63],
                [213, 64],
            ])
                at(bt, sec, 600_000 + sec * 1000);
            expect(alerts).toEqual(['charge-temp']);
        });

        it('keeps the bottom across a reconnect, so the approach still rings', () => {
            bottom();
            act(() => useRoastingStore.setState({ reconnecting: true }));
            act(() => useRoastingStore.setState({ reconnecting: false }));
            read(212, 300);
            read(213, 301);
            expect(alerts).toEqual(['charge-temp']);
        });

        it('does not count a reading on either side of a stale or missing one', () => {
            bottom();
            read(213, 300);
            read(213, 301, { stale: true });
            read(213, 302);
            expect(alerts).toEqual([]);
            read(213, 310);
            expect(alerts).toEqual([]);
            read(213, 311);
            expect(alerts).toEqual(['charge-temp']);
        });

        it('keeps the bottom when the target changes, and rings again for the new one', () => {
            bottom();
            for (const sec of [300, 301]) read(212, sec);
            expect(playAlertSound).toHaveBeenCalledTimes(1);
            render({ referenceChargeBtC: 219 });
            expect(alerts).toEqual([]);
            for (const sec of [302, 303]) read(214, sec);
            expect(playAlertSound).toHaveBeenCalledTimes(2);
        });
    });

    it.each(['automatic', 'manual'])('notifies once for %s TP and ignores duplicate/moved marks', (kind) => {
        render();
        const patch = kind === 'automatic' ? { afterTurningPoint: true } : { logEntries: [tp] };
        render(patch);
        expect(alerts).toEqual([]);
        expect(playAlertSound).toHaveBeenCalledWith('pulse');
        expect(playAlertSound).toHaveBeenCalledTimes(1);
        render({ ...patch, logEntries: [{ ...tp, timeSec: 61 }] });
        render();
        render(patch);
        expect(playAlertSound).toHaveBeenCalledTimes(1);
    });

    it.each(['enabled', 'soundEnabled', 'tpEnabled'] as const)(
        'respects %s and does not replay TP when re-enabled',
        (setting) => {
            render({ [setting]: false });
            render({ [setting]: false, afterTurningPoint: true });
            render({ afterTurningPoint: true });
            expect(alerts).toEqual([]);
            expect(playAlertSound).not.toHaveBeenCalled();
        },
    );

    it('keeps time alarms audible with TP disabled, including when both occur together', () => {
        render({ tpEnabled: false });
        render({ tpEnabled: false, afterTurningPoint: true });
        expect(playAlertSound).not.toHaveBeenCalled();
        render({ tpEnabled: false, afterTurningPoint: true, timeAlerts: { ...off, afterChargeMin: 1 } });
        expect(alerts).toEqual(['after-charge']);
        expect(playAlertSound).toHaveBeenCalledExactlyOnceWith('pulse');
    });

    it('uses the latest global mute when TP and a time alarm arrive in the same render', () => {
        render();
        const patch = { afterTurningPoint: true, timeAlerts: { ...off, afterChargeMin: 1 } };
        render({ ...patch, soundEnabled: false });
        expect(alerts).toEqual([]);
        expect(playAlertSound).not.toHaveBeenCalled();
        // Unmuting arms the time alarm fresh; TP stays consumed.
        render(patch);
        expect(playAlertSound).toHaveBeenCalledTimes(1);
    });

    it('global mute: no alarm kind ever plays a sound', () => {
        const muted = { soundEnabled: false, timeAlerts: { ...off, afterChargeMin: 1 }, btMaxC: 150 };
        render(muted);
        act(() =>
            useRoastingStore.setState({
                liveData: { bt: 200, et: 220, ror: 5, ror_et: 1, heater: 70, fan: 40, drum: 50 },
            }),
        );
        render({ ...muted, afterTurningPoint: true });
        expect(alerts).toEqual(['bt-over']);
        expect(showToast).not.toHaveBeenCalled();
        expect(playAlertSound).not.toHaveBeenCalled();
    });

    it('still evaluates a later RoR crash when TP sound is disabled', () => {
        act(() =>
            useRoastingStore.setState({
                liveData: { bt: 100, et: 120, ror: 5, ror_et: 1, heater: 70, fan: 40, drum: 50 },
            }),
        );
        render({ tpEnabled: false, afterTurningPoint: true });
        expect(playAlertSound).not.toHaveBeenCalled();
        act(() =>
            useRoastingStore.setState({
                liveData: { bt: 100, et: 120, ror: -1, ror_et: 1, heater: 70, fan: 40, drum: 50 },
            }),
        );
        expect(alerts).toEqual(['ror-crash']);
        expect(playAlertSound).toHaveBeenCalledExactlyOnceWith('pulse');
    });

    it('uses the selected alarm tone for TP', () => {
        render({ soundKind: 'chime' });
        render({ soundKind: 'chime', afterTurningPoint: true });
        expect(playAlertSound).toHaveBeenCalledExactlyOnceWith('chime');
    });

    it('does not sound TP first detected after Drop', () => {
        render();
        const drop: LogEntry = { ...tp, id: 'drop', event: 'Drop', timeSec: 100 };
        render({ logEntries: [drop] });
        render({ logEntries: [tp, drop] });
        render({ logEntries: [tp] });
        expect(playAlertSound).not.toHaveBeenCalled();
    });

    it('plays once when TP and a time alarm trigger together', () => {
        render();
        render({ afterTurningPoint: true, timeAlerts: { ...off, afterChargeMin: 1 } });
        expect(alerts).toEqual(['after-charge']);
        expect(playAlertSound).toHaveBeenCalledTimes(1);
    });

    it('does not mistake lagging negative RoR at TP for a crash, but detects a later crash', () => {
        const updateRor = (ror: number) =>
            act(() =>
                useRoastingStore.setState({
                    liveData: { bt: 100, et: 120, ror, ror_et: 1, heater: 70, fan: 40, drum: 50 },
                }),
            );
        updateRor(-2);
        render({ soundEnabled: false });
        render({ soundEnabled: false, afterTurningPoint: true });
        expect(alerts).toEqual([]);
        expect(playAlertSound).not.toHaveBeenCalled();
        render({ afterTurningPoint: true });
        updateRor(5);
        updateRor(-1);
        expect(alerts).toEqual(['ror-crash']);
        expect(playAlertSound).toHaveBeenCalledTimes(1);
    });

    it('does not replay the TP sound after Drop cancellation; a new batch can notify', () => {
        render();
        render({ logEntries: [tp] });
        render({ logEntries: [tp, { ...tp, id: 'drop', event: 'Drop', timeSec: 100 }] });
        render({ logEntries: [tp] });
        expect(playAlertSound).toHaveBeenCalledTimes(1);
        act(() => useRoastingStore.setState({ sessionId: 'batch-2' }));
        render();
        render({ logEntries: [tp] });
        expect(playAlertSound).toHaveBeenCalledTimes(2);
    });

    it.each([
        ['afterChargeMin', 1, 60, 'after-charge', 'afterCharge'],
        ['beforeFcMin', 1, 420, 'before-fc', 'beforeFc'],
        ['beforeDropMin', 1, 540, 'before-drop', 'beforeDrop'],
        ['afterDropMin', 1, 660, 'after-drop', 'afterDrop'],
    ] as const)('keeps %s working with TP disabled and sounds once', (key, value, elapsed, expected, text) => {
        act(() => useRoastingStore.setState({ elapsed: elapsed - 1 }));
        const patch: Partial<Props> = {
            tpEnabled: false,
            timeAlerts: { ...off, [key]: value },
            logEntries: key === 'afterDropMin' ? [tp, { ...tp, id: 'drop', event: 'Drop', timeSec: 600 }] : [tp],
        };
        render(patch);
        expect(playAlertSound).not.toHaveBeenCalled();
        act(() => useRoastingStore.setState({ elapsed }));
        expect(alerts).toEqual([expected]);
        render(patch);
        expect(playAlertSound).toHaveBeenCalledTimes(1);
        expect(showToast.mock.calls).toEqual([[`activeRoast.alerts.${text}:1`, 'info']]);
    });
});

describe('after-drop during the BBP wait (#1130)', () => {
    let root: Root;
    let alerts: ReturnType<typeof useRoastAlerts>;
    const Probe = (props: Props) => {
        alerts = useRoastAlerts(props);
        return null;
    };
    const render = (patch: Partial<Props> = {}) => {
        act(() => root.render(createElement(Probe, { ...defaults, ...patch, logEntries: patch.logEntries ?? [] })));
    };
    const chargeAndDrop = (onset?: { timeSec: number; bt: number }) => {
        const origin = Date.now() - 600_000;
        useRoastingStore.getState().startCharge(origin, 'owner', { bt: 180, unit: 'C' });
        return useRoastingStore.getState().drop({
            rawBT: 200,
            unit: 'C',
            replayActive: false,
            ...(onset ? { onset } : {}),
        });
    };
    const waitConfig = { ...off, afterDropMin: 1 as number | null };

    beforeEach(() => {
        vi.useFakeTimers();
        vi.clearAllMocks();
        useRoastingStore.getState().reset();
        useRoastingStore.setState({ sidecarConnected: true, phase: 'standby', completed: null, sessionId: null });
        root = createRoot(document.createElement('div'));
    });
    afterEach(() => {
        act(() => root.unmount());
        vi.useRealTimers();
    });

    it.each([
        ['manual Drop', undefined],
        ['temperature detection', { timeSec: 600, bt: 201 }],
        ['machine drop command', { timeSec: 600, bt: 202 }],
    ] as const)('fires once at the offset after %s, while the roast clock is stopped', (_path, onset) => {
        render({ timeAlerts: waitConfig });
        act(() => {
            chargeAndDrop(onset);
        });
        expect(useRoastingStore.getState().phase).not.toBe('roasting');
        expect(useRoastingStore.getState().elapsed).toBe(0);
        expect(playAlertSound).not.toHaveBeenCalled();
        act(() => {
            vi.advanceTimersByTime(59_999);
        });
        expect(playAlertSound).not.toHaveBeenCalled();
        expect(alerts).toEqual([]);
        act(() => {
            vi.advanceTimersByTime(1);
        });
        expect(alerts).toEqual(['after-drop']);
        expect(playAlertSound).toHaveBeenCalledTimes(1);
        act(() => {
            vi.advanceTimersByTime(5 * 60_000);
        });
        render({ timeAlerts: waitConfig });
        expect(playAlertSound).toHaveBeenCalledTimes(1);
        expect(alerts).toEqual(['after-drop']);
    });

    it('does not fire when after-drop is OFF', () => {
        render({ timeAlerts: off });
        act(() => {
            chargeAndDrop();
        });
        act(() => {
            vi.advanceTimersByTime(10 * 60_000);
        });
        expect(alerts).toEqual([]);
        expect(playAlertSound).not.toHaveBeenCalled();
    });

    it('keeps charge, FC, drop-before and threshold alarms quiet after Drop', () => {
        render({
            tpEnabled: false,
            afterTurningPoint: true,
            timeAlerts: { afterChargeMin: 1, beforeFcMin: 1, beforeDropMin: 1, afterDropMin: 1 },
        });
        act(() => {
            useRoastingStore.getState().startCharge(Date.now(), 'owner', { bt: 180, unit: 'C' });
            useRoastingStore.setState({
                liveData: { bt: 100, et: 120, ror: 5, ror_et: 1, heater: 70, fan: 40, drum: 50 },
            });
        });
        expect(playAlertSound).not.toHaveBeenCalled();
        act(() => {
            useRoastingStore.getState().drop({ rawBT: 200, unit: 'C', replayActive: false });
            useRoastingStore.setState({
                elapsed: 9_999,
                liveData: { bt: 260, et: 210, ror: -5, ror_et: 1, heater: 0, fan: 40, drum: 50 },
            });
        });
        act(() => {
            vi.advanceTimersByTime(60_000);
        });
        expect(alerts).toEqual(['after-drop']);
        expect(playAlertSound).toHaveBeenCalledTimes(1);
    });

    it('is not cancelled by roast end or by opening and closing the completion summary', () => {
        render({ timeAlerts: waitConfig });
        let sessionId: string | null = null;
        act(() => {
            const dropped = chargeAndDrop();
            sessionId = dropped?.sessionId ?? null;
            const summary = dropped?.summary;
            if (summary) useRoastingStore.getState().captureSummary(summary, 'owner', 200);
            useRoastingStore.getState().endRoast();
            useRoastingStore.getState().discardSummary('owner', sessionId);
        });
        expect(useRoastingStore.getState().phase).toBe('ended');
        expect(useRoastingStore.getState().completed?.summary).toBeNull();
        act(() => {
            vi.advanceTimersByTime(60_000);
        });
        expect(alerts).toEqual(['after-drop']);
        expect(playAlertSound).toHaveBeenCalledTimes(1);
        act(() => {
            useRoastingStore.getState().saveSucceeded('owner', sessionId);
        });
        expect(alerts).toEqual(['after-drop']);
        expect(playAlertSound).toHaveBeenCalledTimes(1);
    });

    it('ends the previous alarm on the next Charge and does not leak into that batch', () => {
        render({ timeAlerts: waitConfig });
        act(() => {
            chargeAndDrop();
        });
        act(() => {
            vi.advanceTimersByTime(60_000);
        });
        expect(playAlertSound).toHaveBeenCalledTimes(1);
        act(() => {
            useRoastingStore.getState().startCharge(Date.now(), 'owner', { bt: 170, unit: 'C' });
        });
        expect(alerts).toEqual([]);
        act(() => {
            vi.advanceTimersByTime(10 * 60_000);
        });
        expect(playAlertSound).toHaveBeenCalledTimes(1);
        expect(alerts).toEqual([]);
        act(() => {
            // The roast clock is what Drop records. Advance it to "now" so this batch's
            // offset is not already due from the ten minutes spent roasting.
            useRoastingStore.getState().tick();
            useRoastingStore.getState().drop({ rawBT: 205, unit: 'C', replayActive: false });
        });
        act(() => {
            vi.advanceTimersByTime(59_999);
        });
        expect(playAlertSound).toHaveBeenCalledTimes(1);
        act(() => {
            vi.advanceTimersByTime(1);
        });
        expect(playAlertSound).toHaveBeenCalledTimes(2);
        expect(alerts).toEqual(['after-drop']);
    });

    it('discards the clock on Drop cancel, then arms a new one from the next Drop', () => {
        render({ timeAlerts: waitConfig });
        act(() => {
            chargeAndDrop();
        });
        act(() => {
            vi.advanceTimersByTime(30_000);
        });
        act(() => {
            expect(useRoastingStore.getState().cancelDrop()).not.toBeNull();
        });
        act(() => {
            vi.advanceTimersByTime(60_000);
        });
        expect(playAlertSound).not.toHaveBeenCalled();
        expect(alerts).toEqual([]);
        act(() => {
            useRoastingStore.getState().drop({ rawBT: 198, unit: 'C', replayActive: false });
        });
        act(() => {
            vi.advanceTimersByTime(60_000);
        });
        expect(playAlertSound).toHaveBeenCalledTimes(1);
        expect(alerts).toEqual(['after-drop']);
    });

    it('ends the alarm on restart and does not revive it from a leftover wait', () => {
        render({ timeAlerts: waitConfig });
        act(() => {
            chargeAndDrop();
        });
        act(() => {
            vi.advanceTimersByTime(30_000);
        });
        act(() => {
            useRoastingStore.getState().reset();
        });
        act(() => {
            vi.advanceTimersByTime(10 * 60_000);
        });
        expect(playAlertSound).not.toHaveBeenCalled();
        expect(alerts).toEqual([]);
        act(() => {
            useRoastingStore.setState({ sidecarConnected: true, phase: 'standby' });
            chargeAndDrop();
        });
        act(() => {
            vi.advanceTimersByTime(60_000);
        });
        expect(playAlertSound).toHaveBeenCalledTimes(1);
        expect(alerts).toEqual(['after-drop']);
    });

    it('does not invent an after-drop alarm for End without a Drop', () => {
        render({ timeAlerts: waitConfig });
        act(() => {
            useRoastingStore.getState().startCharge(Date.now() - 600_000, 'owner', { bt: 180, unit: 'C' });
            useRoastingStore.getState().abortRoast(190, 'C');
        });
        act(() => {
            vi.advanceTimersByTime(10 * 60_000);
        });
        expect(alerts).toEqual([]);
        expect(playAlertSound).not.toHaveBeenCalled();
    });
});
