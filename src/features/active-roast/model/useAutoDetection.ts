import { i18n } from '@shared/i18n';
import {
    configureAutoDetectionCapture,
    recordAutoDetectionMachineOperation,
    recordAutoDetectionOperation,
    setAutoDetectionCaptureState,
} from '@shared/lib/autoDetectionCapture';
import { newWaitEvidence, noteWaitReading, type WaitEvidence } from '@shared/lib/batchTurnaround';
import { createBtFilter } from '@shared/lib/btFilter';
import { type AutoDetectionDiagnostic, clearAutoDetectionDiagnostics, recordAutoDetection } from '@shared/lib/sentry';
import { useToastStore } from '@shared/store/toast';
import type { LogEntry } from '@shared/types/roast';
import { useCallback, useEffect, useEffectEvent, useMemo, useRef, useState } from 'react';
import {
    type AutoChargeMode,
    type AutoDropMode,
    createAutoChargeDetector,
    createAutoDropDetector,
    type RawTemperatureSample,
} from '../lib/autoCharge';
import { createMachineAutoDetector, isMachineAutoRoaster, type MachineAutoDecision } from '../lib/machineAutoEvent';
import { detectTurningPoints, type TurningPoint } from '../lib/turningPoints';
import type { PollIntervalMs, TemperatureUnit } from './settings';
import { useRoastingStore } from './status';

// TP 미확정이 이 시간을 넘으면 그 시점의 raw BT로 강제 확정해 Yellow 게이트를 연다
// (Artisan TP_max_roasttime 동일 — 에어로스터 등 TP 골짜기가 없는 머신 대응)
const TP_FALLBACK_S = 120;

type RawSample = { time: number; bt: number };
type RawPoint = {
    time: number;
    btRaw?: number | null;
    sensorTimestamp?: number | null;
    sensorClock?: string | null;
};
const YELLOW_CONFIRM_S = 1;

const noteMachineSample = (
    detector: ReturnType<typeof createMachineAutoDetector>,
    noted: { current: { sample: RawTemperatureSample | null; decision: MachineAutoDecision } | null },
    state: {
        rawTemperature: RawTemperatureSample | null;
        machineSnapshot: { machine_roaster_key: string | null } | null;
        phase: string;
    },
): MachineAutoDecision => {
    const sample = state.rawTemperature;
    if (noted.current?.sample === sample) return noted.current.decision;
    recordAutoDetectionMachineOperation(
        'push',
        sample,
        state.phase,
        isMachineAutoRoaster(state.machineSnapshot?.machine_roaster_key),
    );
    const decision = detector.push({
        roasterKey: state.machineSnapshot?.machine_roaster_key,
        autoStatus: sample?.autoStatus,
        phase: state.phase,
    });
    noted.current = { sample, decision };
    return decision;
};

/**
 * Keep discontinuities as NaN so neither TP nor Yellow bridges missing observations.
 * Sensor clocks prove novelty; older raw recordings use the recording clock.
 */
const acceptedRawSamples = (points: RawPoint[], maxGapSec: number): RawSample[] => {
    let filter = createBtFilter();
    const samples: RawSample[] = [];
    let lastTimestamp: number | null = null;
    let lastTime: number | null = null;
    let lastClock: string | null | undefined;
    for (const point of points) {
        const timestamp = point.sensorTimestamp === undefined ? point.time : point.sensorTimestamp;
        if (
            !Number.isFinite(point.time) ||
            point.btRaw == null ||
            !Number.isFinite(point.btRaw) ||
            timestamp == null ||
            !Number.isFinite(timestamp)
        ) {
            samples.push({ time: point.time, bt: Number.NaN });
            filter = createBtFilter();
            lastTimestamp = null;
            lastTime = null;
            continue;
        }
        const clockChanged = point.sensorClock !== lastClock;
        if (!clockChanged && lastTimestamp !== null && timestamp <= lastTimestamp) continue;
        if (
            clockChanged ||
            (lastTimestamp !== null && timestamp - lastTimestamp > maxGapSec) ||
            (lastTime !== null && point.time - lastTime > maxGapSec)
        ) {
            samples.push({ time: point.time, bt: Number.NaN });
            filter = createBtFilter();
        }
        lastClock = point.sensorClock;
        lastTimestamp = timestamp;
        lastTime = point.time;
        samples.push({ time: point.time, bt: filter(point.btRaw, timestamp * 1000) ?? Number.NaN });
    }
    return samples;
};

type ChargeCooldown = WaitEvidence;
const freshCooldown = (): ChargeCooldown => newWaitEvidence(Date.now());
/** 마지막 상승 크로싱. 임계 아래로 내려가면 래치를 푼다. */
const latestRisingCross = (samples: RawSample[], thresholdC: number): RawSample | null => {
    let cross: RawSample | null = null;
    let pending: RawSample | null = null;
    for (let i = 1; i < samples.length; i++) {
        const prev = samples[i - 1].bt;
        const cur = samples[i];
        if (!Number.isFinite(cur.bt) || cur.bt < thresholdC) {
            pending = null;
            cross = null;
        } else {
            if (prev < thresholdC) pending = cur;
            if (pending && cur.time - pending.time >= YELLOW_CONFIRM_S) cross = pending;
        }
    }
    return cross;
};

export type AutoDropOnset = { timeSec: number; bt: number };

export type UseAutoDetectionOptions = {
    /** `bt` is the display EMA. TP/Yellow read `btRaw` only. */
    livePoints: (RawPoint & { bt: number })[];
    onAutoCharge: (bt: number, chargeTimeMs?: number) => void;
    onAutoDrop: (onset?: AutoDropOnset) => void;
    onTurningPoint: (tp: TurningPoint) => void;
    autoChargeEnabled: boolean;
    autoChargeMode: AutoChargeMode;
    pollIntervalMs: PollIntervalMs;
    autoDropEnabled: boolean;
    autoDropMode: AutoDropMode;
    /** Fire only once `elapsed` exceeds this many minutes (`elapsed > minutes * 60`). */
    autoDropStartMin: number;
    yellowTempC: number;
    /** Display unit. Auto Yellow compares raw °C to `yellowTempC`; markEvent formats the log. */
    unit: TemperatureUnit;
    markEvent?: (
        event: string,
        note: string,
        buttonLabel?: string,
        historical?: { timeSec: number; tempC: number | null },
    ) => void;
    logEntries: LogEntry[];
    autoYellowEnabled: boolean;
};

export const useAutoDetection = ({
    livePoints,
    onAutoCharge,
    onAutoDrop,
    onTurningPoint,
    autoChargeEnabled,
    autoChargeMode,
    pollIntervalMs,
    autoDropEnabled,
    autoDropMode,
    autoDropStartMin,
    yellowTempC,
    markEvent,
    logEntries,
    autoYellowEnabled,
}: UseAutoDetectionOptions) => {
    const chargeDetectorRef = useRef<ReturnType<typeof createAutoChargeDetector> | null>(null);
    const dropDetectorRef = useRef<ReturnType<typeof createAutoDropDetector> | null>(null);
    const fireAutoCharge = useEffectEvent(onAutoCharge);
    const fireAutoDrop = useEffectEvent(onAutoDrop);
    // Mounting in the wait after a batch (remount, reload with recovered BBP) starts held, like a Drop.
    // So does a roast that was cut off: dumping its beans must not read as a Charge.
    // The first wait of the day has no Drop behind it and is not held.
    const [startHeld] = useState(() => {
        const state = useRoastingStore.getState();
        return state.interruptedRoast !== null || (state.phase === 'standby' && state.awaitingNextCharge);
    });
    const autoChargedRef = useRef(startHeld);
    // After Drop: automatic Charge stays off until BT has truly bottomed out and risen, and a minute has passed.
    const chargeCooldownRef = useRef<ChargeCooldown | null>(startHeld ? freshCooldown() : null);
    const autoDroppedRef = useRef(false);
    const autoDropHeldRef = useRef(false);
    const machineAutoRef = useRef(createMachineAutoDetector());
    const machineNotedRef = useRef<{ sample: RawTemperatureSample | null; decision: MachineAutoDecision } | null>(null);
    // 발화 완료 TP를 그대로 보관 — 폴백→실감지 승격 시 재발화 판정에 identity 비교
    const tpFiredRef = useRef<TurningPoint | null>(null);
    const yellowFiredRef = useRef(false);
    const [confirmedTP, setConfirmedTP] = useState<TurningPoint | null>(null);
    const diagnosticTransitions = useRef<Partial<Record<'charge' | 'drop', string>>>({});
    const noteDetection = useCallback(
        (
            kind: 'charge' | 'drop',
            action: AutoDetectionDiagnostic['action'],
            reason: AutoDetectionDiagnostic['reason'],
            details: Partial<AutoDetectionDiagnostic> = {},
            blockedSignal = false,
        ) => {
            const state = useRoastingStore.getState();
            const transition = `${action}:${reason}:${state.phase}:${details.mode ?? ''}:${details.poll_ms ?? ''}:${details.start_minute ?? ''}`;
            if (!blockedSignal && diagnosticTransitions.current[kind] === transition) return;
            diagnosticTransitions.current[kind] = transition;
            const sample = state.rawTemperature;
            recordAutoDetection(
                {
                    kind,
                    action,
                    reason,
                    phase: state.phase,
                    sample_age_ms: sample ? Math.max(0, Date.now() - sample.receivedAtMs) : null,
                    quality: state.observation?.quality ?? null,
                    elapsed_s: state.elapsed,
                    auto_status:
                        sample?.autoStatus === undefined
                            ? 'absent'
                            : sample.autoStatus === null
                              ? 'unread'
                              : sample.autoStatus > 0
                                ? 'high'
                                : 'low',
                    ...details,
                },
                blockedSignal,
            );
        },
        [],
    );

    const phase = useRoastingStore((s) => s.phase);
    const elapsed = useRoastingStore((s) => s.elapsed);
    const connected = useRoastingStore((s) => s.sidecarConnected);
    const reconnecting = useRoastingStore((s) => s.reconnecting);
    const maxGapSec = (pollIntervalMs / 1000) * 1.5;
    const rawSamples = useMemo(() => acceptedRawSamples(livePoints, maxGapSec), [livePoints, maxGapSec]);
    const latestRaw = rawSamples[rawSamples.length - 1];
    const rawIsFresh =
        connected &&
        !reconnecting &&
        latestRaw != null &&
        Number.isFinite(latestRaw.bt) &&
        elapsed - latestRaw.time <= maxGapSec;
    const yellowCross = useMemo(() => latestRisingCross(rawSamples, yellowTempC), [rawSamples, yellowTempC]);

    useEffect(() => {
        configureAutoDetectionCapture({
            chargeEnabled: autoChargeEnabled,
            dropEnabled: autoDropEnabled,
            chargeMode: autoChargeMode,
            dropMode: autoDropMode,
            pollMs: pollIntervalMs,
            dropStartMin: autoDropStartMin,
        });
    }, [autoChargeEnabled, autoDropEnabled, autoChargeMode, autoDropMode, pollIntervalMs, autoDropStartMin]);
    const noteInput = useCallback(
        (kind: 'charge' | 'drop', operation: 'reset' | 'push', sample?: RawTemperatureSample | null) => {
            const state = useRoastingStore.getState();
            setAutoDetectionCaptureState({
                phase: state.phase,
                connected: state.sidecarConnected,
                reconnecting: state.reconnecting,
                elapsed: state.elapsed,
                machineSignal: isMachineAutoRoaster(state.machineSnapshot?.machine_roaster_key),
            });
            recordAutoDetectionOperation(kind, operation, sample);
        },
        [],
    );

    // Consume each raw response synchronously, independently of React rendering and display dedupe.
    useEffect(() => {
        const detector = createAutoChargeDetector(
            autoChargeMode,
            pollIntervalMs,
            (reason, details) =>
                noteDetection(
                    'charge',
                    reason === 'candidate_armed' || reason === 'collecting' ? 'armed' : 'reset',
                    reason,
                    { source: 'temperature', mode: autoChargeMode, poll_ms: pollIntervalMs, ...details },
                ),
            (operation, sample) => noteInput('charge', operation, sample),
        );
        chargeDetectorRef.current = detector;
        noteDetection('charge', 'reset', 'configuration', { mode: autoChargeMode, poll_ms: pollIntervalMs });
        const unsubscribe = useRoastingStore.subscribe((state, previous) => {
            const linkChanged =
                state.sidecarConnected !== previous.sidecarConnected ||
                state.reconnecting !== previous.reconnecting ||
                state.machineSnapshot !== previous.machineSnapshot;
            if (linkChanged || state.phase !== previous.phase) {
                detector.reset();
                if (state.machineSnapshot !== previous.machineSnapshot) clearAutoDetectionDiagnostics();
                noteDetection('charge', 'reset', linkChanged ? 'link_changed' : 'phase_changed');
            }
            if (linkChanged) {
                machineAutoRef.current.reset();
                recordAutoDetectionMachineOperation('reset');
                machineNotedRef.current = null;
                // Another link's readings are not this recovery's evidence; start the hold over.
                if (chargeCooldownRef.current) chargeCooldownRef.current = freshCooldown();
            }
            // A recovered wait (reload) or a mid-roast disconnect arrives after mount; hold it like a Drop.
            const waitStarted = state.awaitingNextCharge && !previous.awaitingNextCharge;
            const cutOff = state.interruptedRoast && !previous.interruptedRoast;
            if ((waitStarted || cutOff) && !chargeCooldownRef.current) {
                chargeCooldownRef.current = freshCooldown();
                autoChargedRef.current = true;
                detector.reset();
                noteDetection('charge', 'reset', 'recovery_hold');
            }
            const sample = state.rawTemperature;
            const cooldown = chargeCooldownRef.current;
            if (
                cooldown &&
                state.phase === 'standby' &&
                state.sidecarConnected &&
                !state.reconnecting &&
                sample !== previous.rawTemperature &&
                sample
            ) {
                // The first minute after Drop is never a bottom: a probe blip there would read as a rise.
                const next = noteWaitReading(cooldown, {
                    bt: sample.bt,
                    receivedAtMs: sample.receivedAtMs,
                    deviceTimestamp: sample.timestamp,
                });
                chargeCooldownRef.current = next;
                if (next.seen.rises >= 2) {
                    chargeCooldownRef.current = null;
                    autoChargedRef.current = false;
                    noteDetection('charge', 'armed', 'recovery_ready');
                }
            }
            if (state.rawTemperature === previous.rawTemperature) return;
            const machine = noteMachineSample(machineAutoRef.current, machineNotedRef, state);
            if (
                machine.event === 'charge' &&
                autoChargeEnabled &&
                state.phase === 'standby' &&
                state.sidecarConnected &&
                !state.reconnecting &&
                !autoChargedRef.current &&
                sample &&
                Number.isFinite(sample.bt)
            ) {
                autoChargedRef.current = true;
                detector.reset();
                noteDetection('charge', 'fired', 'machine_signal', { source: 'machine_signal' });
                fireAutoCharge(sample.bt, sample.receivedAtMs);
                return;
            }
            const blocked = !autoChargeEnabled
                ? 'disabled'
                : state.phase !== 'standby'
                  ? 'phase'
                  : !state.sidecarConnected
                    ? 'disconnected'
                    : state.reconnecting
                      ? 'reconnecting'
                      : autoChargedRef.current
                        ? chargeCooldownRef.current
                            ? 'cooldown'
                            : 'already_fired'
                        : machine.suppressTemperatureCharge
                          ? 'machine_signal_high'
                          : null;
            if (blocked) {
                noteDetection(
                    'charge',
                    'blocked',
                    blocked,
                    { source: machine.event === 'charge' ? 'machine_signal' : 'temperature' },
                    machine.event === 'charge',
                );
                detector.reset();
                return;
            }
            const onset = detector.push(sample);
            if (!sample || !onset) return;
            autoChargedRef.current = true;
            noteDetection('charge', 'fired', 'temperature', {
                source: 'temperature',
                onset_lag_ms: (sample.timestamp - onset.timestamp) * 1000,
            });
            fireAutoCharge(onset.bt, sample.receivedAtMs - (sample.timestamp - onset.timestamp) * 1000);
        });
        return () => {
            unsubscribe();
            detector.reset();
        };
    }, [autoChargeEnabled, autoChargeMode, pollIntervalMs, noteDetection, noteInput]);

    useEffect(() => {
        if (logEntries.some((e) => e.event === 'Drop')) autoDroppedRef.current = true;
    }, [logEntries]);

    useEffect(() => {
        const detector = createAutoDropDetector(
            autoDropMode,
            pollIntervalMs,
            (reason, details) =>
                noteDetection(
                    'drop',
                    reason === 'candidate_armed' || reason === 'collecting' ? 'armed' : 'reset',
                    reason,
                    {
                        source: 'temperature',
                        mode: autoDropMode,
                        poll_ms: pollIntervalMs,
                        start_minute: autoDropStartMin,
                        ...details,
                    },
                ),
            (operation, sample) => noteInput('drop', operation, sample),
        );
        dropDetectorRef.current = detector;
        // Artisan autoDROP: CHARGE 후 N분 초과일 때만 발화. N=autoDropStartMin (default 7).
        const minElapsedS = autoDropStartMin * 60;
        noteDetection('drop', 'reset', 'configuration', {
            mode: autoDropMode,
            poll_ms: pollIntervalMs,
            start_minute: autoDropStartMin,
        });
        const unsubscribe = useRoastingStore.subscribe((state, previous) => {
            if (
                state.phase !== previous.phase ||
                state.sidecarConnected !== previous.sidecarConnected ||
                state.reconnecting !== previous.reconnecting ||
                state.machineSnapshot !== previous.machineSnapshot
            ) {
                detector.reset();
                noteDetection('drop', 'reset', state.phase !== previous.phase ? 'phase_changed' : 'link_changed');
            }
            if (state.rawTemperature === previous.rawTemperature) return;
            const sample = state.rawTemperature;
            const machine = noteMachineSample(machineAutoRef.current, machineNotedRef, state);
            if (
                machine.event === 'drop' &&
                autoDropEnabled &&
                state.phase === 'roasting' &&
                state.sidecarConnected &&
                !state.reconnecting &&
                !autoDroppedRef.current &&
                sample &&
                Number.isFinite(sample.bt)
            ) {
                autoDroppedRef.current = true;
                detector.reset();
                noteDetection('drop', 'fired', 'machine_signal', { source: 'machine_signal' });
                const start = state.roastStartMs;
                fireAutoDrop({
                    timeSec: start > 0 ? Math.max(0, (sample.receivedAtMs - start) / 1000) : state.elapsed,
                    bt: sample.bt,
                });
                return;
            }
            if (autoDropHeldRef.current) {
                noteDetection(
                    'drop',
                    'blocked',
                    'command_pending',
                    { source: machine.event === 'drop' ? 'machine_signal' : 'temperature' },
                    machine.event === 'drop',
                );
                // ponytail: drop the in-flight slope while a discharge command is unanswered.
                // Failure starts a fresh candidate; an accepted command disables Drop.
                detector.reset();
                return;
            }
            const blocked = !autoDropEnabled
                ? 'disabled'
                : state.phase !== 'roasting'
                  ? 'phase'
                  : !state.sidecarConnected
                    ? 'disconnected'
                    : state.reconnecting
                      ? 'reconnecting'
                      : autoDroppedRef.current
                        ? 'already_fired'
                        : machine.suppressTemperatureDrop
                          ? 'machine_signal_high'
                          : null;
            if (blocked) {
                noteDetection(
                    'drop',
                    'blocked',
                    blocked,
                    { source: machine.event === 'drop' ? 'machine_signal' : 'temperature' },
                    machine.event === 'drop',
                );
                detector.reset();
                return;
            }
            // Samples at or before the start minute must not confirm once the gate opens.
            if (state.elapsed <= minElapsedS) {
                noteDetection('drop', 'blocked', 'start_minute', { start_minute: autoDropStartMin });
                detector.reset();
                return;
            }
            const onset = detector.push(sample);
            if (!sample || !onset) return;
            autoDroppedRef.current = true;
            const lagSec = sample.timestamp - onset.timestamp;
            noteDetection('drop', 'fired', 'temperature', { source: 'temperature', onset_lag_ms: lagSec * 1000 });
            const onsetWall = sample.receivedAtMs - lagSec * 1000;
            const start = state.roastStartMs;
            fireAutoDrop({
                timeSec: start > 0 ? Math.max(0, (onsetWall - start) / 1000) : Math.max(0, state.elapsed - lagSec),
                bt: onset.bt,
            });
        });
        return () => {
            unsubscribe();
            detector.reset();
        };
    }, [autoDropEnabled, autoDropMode, pollIntervalMs, autoDropStartMin, noteDetection, noteInput]);

    // Auto Yellow — raw 상승 크로싱만, TP 확정 후 한 번 (FC는 수동). 로그 온도는 그 raw 샘플.
    useEffect(() => {
        if (phase !== 'roasting' || !markEvent || !yellowCross || !rawIsFresh) return;
        if (logEntries.some((e) => e.event === 'Drop' || e.event === 'End')) return;
        // 상승 크로싱만 발화: 뜨거운 드럼 투입 직후 하강은 임계 위여도 크로싱이 아니다.
        // 크로싱은 게이트와 무관하게 시리즈에서 유지되고, 임계 아래로 내려가면 풀린다.
        if (!confirmedTP) return;
        if (autoYellowEnabled && !yellowFiredRef.current && !logEntries.some((e) => e.event === 'Yellow')) {
            yellowFiredRef.current = true;
            markEvent('Yellow', 'Auto-marked by temperature', undefined, {
                timeSec: yellowCross.time,
                tempC: yellowCross.bt,
            });
        }
    }, [phase, yellowCross, markEvent, logEntries, autoYellowEnabled, confirmedTP, rawIsFresh]);

    // Turning Point — 필터를 통과한 raw BT. 시간 floor는 detectTurningPoints가 소유
    const detectedTPs = useMemo(() => {
        // 실TP 확정 후에는 결과가 쓰이지 않는다 — 매 폴링 tick마다 전체 시리즈 재탐색하는 낭비 차단.
        // 폴백 확정은 잠정치이므로 탐색을 계속한다 (진짜 골짜기가 폴백 시각보다 뒤에 올 수 있음)
        if (phase !== 'roasting' || !rawIsFresh || (confirmedTP !== null && !confirmedTP.fallback)) return [];
        return detectTurningPoints(
            rawSamples.map((p) => p.time),
            rawSamples.map((p) => p.bt),
            maxGapSec,
        );
    }, [phase, rawSamples, confirmedTP, maxGapSec, rawIsFresh]);

    // Lock in the first detection during render, so this render's effects already see it.
    // 폴백으로 확정된 잠정 TP는 실감지가 오면 승격 교체 — 실TP는 한 번 확정되면 불변.
    // TP 타임아웃 폴백 — 미탐 시 Yellow 자동마킹이 조용히 죽는 것 방지. 같은 tick의 실감지가 우선.
    // rawIsFresh guarantees latestRaw is a finite reading within one poll gap.
    const detectedTP = detectedTPs.length > 0 ? detectedTPs[0] : null;
    if (detectedTP && (confirmedTP === null || confirmedTP.fallback)) {
        setConfirmedTP(detectedTP);
    } else if (phase === 'roasting' && confirmedTP === null && rawIsFresh && elapsed >= TP_FALLBACK_S) {
        setConfirmedTP({ timeSec: latestRaw.time, temp: latestRaw.bt, fallback: true });
    }

    // Fire callback once per confirmed TP (폴백 → 실감지 승격 시 한 번 더)
    useEffect(() => {
        if (confirmedTP === null || tpFiredRef.current === confirmedTP) return;
        tpFiredRef.current = confirmedTP;
        onTurningPoint(confirmedTP);
    }, [confirmedTP, onTurningPoint]);

    const turningPoints = useMemo(
        () => (confirmedTP !== null ? [confirmedTP] : detectedTPs),
        [confirmedTP, detectedTPs],
    );

    // Manual charge를 누를 때 호출해 auto-charge race 방지
    const disableAutoCharge = useCallback(() => {
        noteDetection('charge', 'reset', 'manual');
        autoChargedRef.current = true;
        chargeDetectorRef.current?.reset();
    }, [noteDetection]);

    /** Connection check 실패 등으로 charge를 안 했을 때 auto-charge 재무장 (#174) */
    const rearmAutoCharge = useCallback(() => {
        noteDetection('charge', 'reset', 'rearm');
        autoChargedRef.current = chargeCooldownRef.current !== null;
        chargeDetectorRef.current?.reset();
    }, [noteDetection]);

    const holdAutoChargeUntilRecovery = useCallback(() => {
        noteDetection('charge', 'reset', 'recovery_hold');
        // ponytail: BT must rebound after Drop; manual Charge covers machines without a rebound.
        chargeCooldownRef.current = freshCooldown();
        autoChargedRef.current = true;
        chargeDetectorRef.current?.reset();
        if (!autoChargeEnabled) return;
        useToastStore.getState().show(i18n.t('activeRoast.autoChargeHeld'), 'info');
    }, [autoChargeEnabled, noteDetection]);

    const disableAutoDrop = useCallback(() => {
        noteDetection('drop', 'reset', 'manual');
        autoDroppedRef.current = true;
        dropDetectorRef.current?.reset();
    }, [noteDetection]);

    const holdAutoDrop = useCallback(() => {
        noteDetection('drop', 'blocked', 'command_pending');
        autoDropHeldRef.current = true;
        dropDetectorRef.current?.reset();
    }, [noteDetection]);

    const releaseAutoDropHold = useCallback(() => {
        noteDetection('drop', 'reset', 'rearm');
        autoDropHeldRef.current = false;
    }, [noteDetection]);

    const resetAutoDetection = useCallback(() => {
        clearAutoDetectionDiagnostics();
        noteDetection('charge', 'reset', 'reset');
        noteDetection('drop', 'reset', 'reset');
        chargeDetectorRef.current?.reset();
        dropDetectorRef.current?.reset();
        machineAutoRef.current.reset();
        recordAutoDetectionMachineOperation('reset');
        machineNotedRef.current = null;
        // A reset before the next Charge (link lost in preheat, say) does not empty a cut-off drum.
        const cutOff = useRoastingStore.getState().interruptedRoast !== null;
        autoChargedRef.current = cutOff;
        chargeCooldownRef.current = cutOff ? freshCooldown() : null;
        autoDroppedRef.current = false;
        autoDropHeldRef.current = false;
        tpFiredRef.current = null;
        yellowFiredRef.current = false;
        setConfirmedTP(null);
    }, [noteDetection]);

    // A dragged TP is a real mark. Later valley detection must not put it back.
    const moveTurningPoint = useCallback((timeSec: number, temp: number) => {
        if (!Number.isFinite(timeSec) || !Number.isFinite(temp)) return;
        setConfirmedTP({ timeSec, temp, fallback: false });
    }, []);

    return {
        resetAutoDetection,
        disableAutoCharge,
        rearmAutoCharge,
        holdAutoChargeUntilRecovery,
        disableAutoDrop,
        holdAutoDrop,
        releaseAutoDropHold,
        moveTurningPoint,
        turningPoints,
        confirmedTP,
    };
};
