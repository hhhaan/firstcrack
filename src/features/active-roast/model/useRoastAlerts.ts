import { i18n } from '@shared/i18n';
import { logEntryTimeSec } from '@shared/lib/time-edit';
import { useToastStore } from '@shared/store/toast';
import type { LogEntry } from '@shared/types/roast';
import { useEffect, useRef, useState } from 'react';
import { type AlertSoundKind, playAlertSound, primeAlertAudio } from '../lib/alertSound';
import {
    CHARGE_TEMP_IDLE,
    type ChargeTempState,
    evaluateRoastAlerts,
    evaluateTimeAlerts,
    type RoastAlertKind,
    stepChargeTemp,
    type TimeAlertConfig,
    type TimeAlertKind,
} from '../lib/roastAlerts';
import type { SensorObservation } from '../lib/sensorObservation';
import { useRoastingStore } from './status';
import { useChargeApproach } from './useChargeApproach';
import { useEffectivePollIntervalMs } from './useEffectivePollInterval';

const NO_TIME_ALERTS: TimeAlertConfig = {
    afterChargeMin: null,
    beforeFcMin: null,
    beforeDropMin: null,
    afterDropMin: null,
};

const TIME_ALERTS: Record<TimeAlertKind, { key: string; min: keyof TimeAlertConfig }> = {
    'after-charge': { key: 'activeRoast.alerts.afterCharge', min: 'afterChargeMin' },
    'before-fc': { key: 'activeRoast.alerts.beforeFc', min: 'beforeFcMin' },
    'before-drop': { key: 'activeRoast.alerts.beforeDrop', min: 'beforeDropMin' },
    'after-drop': { key: 'activeRoast.alerts.afterDrop', min: 'afterDropMin' },
};

type UseRoastAlertsParams = {
    enabled: boolean;
    /** Global mute. Off → no alarm plays a sound, ever; every switchable alarm (TP, charge temperature, time) is fully off. */
    soundEnabled: boolean;
    soundKind: AlertSoundKind;
    tpEnabled: boolean;
    rorCrashCPerMin: number;
    btMaxC: number;
    /** RoR is legitimately negative until the turning point is confirmed. */
    afterTurningPoint: boolean;
    logEntries: LogEntry[];
    timeAlerts: TimeAlertConfig;
    referenceFcStartSec: number | null;
    referenceDropSec: number | null;
    chargeTempEnabled: boolean;
    /** Reference BT at Charge (°C). Null → the charge-temperature alarm is a no-op. */
    referenceChargeBtC: number | null;
};

/**
 * Live threshold + time alarms while roasting.
 * Drop leaves `phase !== 'roasting'` and resets `elapsed`, so the roast clock cannot
 * reach an after-drop offset. That alarm times itself from the completed Drop
 * (`roastStartMs + Drop timeSec`) and rings once during the wait, including while
 * the completion summary is open or closed. Next Charge, Drop cancel, and restart
 * (store reset) drop the timer. End without a Drop never starts one.
 * One beep per rising edge. Time alarms also show one toast; the screen shows the others while they hold. Threshold and charge/FC/drop-before stay quiet after Drop.
 */
export const useRoastAlerts = ({
    enabled,
    soundEnabled,
    soundKind,
    tpEnabled,
    rorCrashCPerMin,
    btMaxC,
    afterTurningPoint,
    logEntries,
    timeAlerts: timeAlertsSetting,
    referenceFcStartSec,
    referenceDropSec,
    chargeTempEnabled,
    referenceChargeBtC,
}: UseRoastAlertsParams): RoastAlertKind[] => {
    const timeAlerts = soundEnabled ? timeAlertsSetting : NO_TIME_ALERTS;
    const phase = useRoastingStore((s) => s.phase);
    const liveData = useRoastingStore((s) => s.liveData);
    const observation = useRoastingStore((s) => s.displayObservation);
    const connected = useRoastingStore((s) => s.sidecarConnected);
    const reconnecting = useRoastingStore((s) => s.reconnecting);
    const maxObservationGapMs = useEffectivePollIntervalMs() * 1.5;
    const elapsed = useRoastingStore((s) => s.elapsed);
    const sessionId = useRoastingStore((s) => s.sessionId ?? s.completed?.snapshot.sessionId ?? null);
    // Stable across Drop: live sessionId clears, the snapshot keeps the same id.
    // A newer Charge fails the id check, so the previous Drop cannot leak.
    const postDropKey = useRoastingStore((s) => {
        if (s.phase === 'roasting') return null;
        const snap = s.completed?.snapshot;
        if (!snap || !(snap.roastStartMs > 0)) return null;
        if (s.sessionId != null && s.sessionId !== snap.sessionId) return null;
        const drop = snap.logEntries.find((entry) => entry.event === 'Drop');
        const dropSec = drop ? logEntryTimeSec(drop) : null;
        if (dropSec == null || !Number.isFinite(dropSec)) return null;
        return `${snap.sessionId}|${snap.roastStartMs}|${dropSec}`;
    });
    const [active, setActive] = useState<RoastAlertKind[]>([]);
    const [afterDropDueKey, setAfterDropDueKey] = useState<string | null>(null);
    const activeRef = useRef<RoastAlertKind[]>([]);
    const sessionRef = useRef(sessionId);
    const approachRungRef = useRef(false);
    const tpSeenRef = useRef(false);
    const rorReadyRef = useRef(false);
    const chargeTempRef = useRef<{ target: number | null; state: ChargeTempState }>({
        target: null,
        state: CHARGE_TEMP_IDLE,
    });
    const chargeObservationRef = useRef<SensorObservation | null>(null);
    const chargeLastValidRef = useRef<SensorObservation | null>(null);

    const dropEntry = logEntries.find((e) => e.event === 'Drop');
    const dropped = dropEntry != null || logEntries.some((e) => e.event === 'End');
    const roasting = enabled && phase === 'roasting';
    const chargeTempOn = enabled && soundEnabled && chargeTempEnabled && referenceChargeBtC != null;
    // Between batches the alarm leads the hopper. The first batch has no bottom to rise from.
    const approach = useChargeApproach(chargeTempOn ? referenceChargeBtC : null);
    const chargeWaiting = chargeTempOn && !approach.waiting && (phase === 'preheating' || phase === 'standby');
    const afterDropMin = timeAlerts.afterDropMin;
    const afterDropDue = afterDropMin != null && postDropKey != null && afterDropDueKey === postDropKey;

    // Charge is a click, so the context is created on a user gesture and is running by the first alarm.
    useEffect(() => {
        if (
            soundEnabled &&
            (roasting ||
                chargeWaiting ||
                (chargeTempOn && approach.waiting) ||
                (enabled && postDropKey != null && afterDropMin != null))
        )
            primeAlertAudio();
    }, [roasting, chargeWaiting, chargeTempOn, approach.waiting, soundEnabled, enabled, postDropKey, afterDropMin]);

    useEffect(() => {
        if (!enabled || afterDropMin == null || postDropKey == null) {
            setAfterDropDueKey(null);
            return;
        }
        const [, startRaw, dropRaw] = postDropKey.split('|');
        const startMs = Number(startRaw);
        const dropSec = Number(dropRaw);
        const dueAt = startMs + (dropSec + afterDropMin * 60) * 1000;
        const delay = dueAt - Date.now();
        if (!(startMs > 0) || !Number.isFinite(dropSec) || !Number.isFinite(delay)) {
            setAfterDropDueKey(null);
            return;
        }
        if (delay <= 0) {
            setAfterDropDueKey(postDropKey);
            return;
        }
        setAfterDropDueKey(null);
        const id = setTimeout(() => setAfterDropDueKey(postDropKey), delay);
        return () => clearTimeout(id);
    }, [enabled, afterDropMin, postDropKey]);

    useEffect(() => {
        if (sessionRef.current !== sessionId) {
            sessionRef.current = sessionId;
            tpSeenRef.current = false;
            rorReadyRef.current = false;
            activeRef.current = [];
            setActive([]);
        }
        const tpDetected = afterTurningPoint || logEntries.some((entry) => entry.event === 'TP');
        const newTp = tpDetected && !tpSeenRef.current;
        if (tpDetected) tpSeenRef.current = true;
        // Display RoR can still be negative when raw BT confirms TP. A crash needs a prior rise.
        if (roasting && !dropped && tpDetected && liveData?.ror != null && liveData.ror > 0) {
            rorReadyRef.current = true;
        }

        const threshold =
            roasting && !dropped
                ? evaluateRoastAlerts(
                      {
                          ror: liveData?.ror ?? null,
                          bt: liveData?.bt ?? null,
                          afterTurningPoint: tpDetected && rorReadyRef.current,
                      },
                      { rorCrashBelowCPerMin: rorCrashCPerMin, btMaxC },
                      activeRef.current,
                  )
                : [];
        const timed = roasting
            ? evaluateTimeAlerts(
                  {
                      elapsedSec: elapsed,
                      dropped,
                      referenceFcStartSec,
                      referenceDropSec,
                      sessionDropSec: dropEntry ? logEntryTimeSec(dropEntry) : null,
                  },
                  timeAlerts,
              )
            : [];
        const next: RoastAlertKind[] = [...threshold, ...timed];
        // Charge, Drop (next wait), toggling the alarm off, or a new reference all start a fresh wait.
        const chargeTemp = chargeTempRef.current;
        if (!chargeWaiting || chargeTemp.target !== referenceChargeBtC) {
            chargeTemp.target = chargeWaiting ? referenceChargeBtC : null;
            chargeTemp.state = CHARGE_TEMP_IDLE;
            chargeObservationRef.current = null;
            chargeLastValidRef.current = null;
        }
        let chargeTempRings = false;
        if (chargeWaiting && referenceChargeBtC != null) {
            const prevState = chargeTemp.state;
            const receivedAt = observation?.lastValidReceivedAtMs;
            const deviceTime = observation?.lastValidDeviceTimestamp;
            const ageMs = receivedAt == null ? Infinity : Date.now() - receivedAt;
            const fresh =
                connected &&
                !reconnecting &&
                observation?.quality === 'valid' &&
                observation.isNew &&
                receivedAt != null &&
                deviceTime != null &&
                ageMs >= 0 &&
                ageMs <= maxObservationGapMs;
            if (!fresh) {
                chargeTemp.state = stepChargeTemp(prevState, null, referenceChargeBtC, Date.now());
                chargeLastValidRef.current = null;
            } else if (observation !== chargeObservationRef.current) {
                const previous = chargeLastValidRef.current;
                const receiptGap = receivedAt - (previous?.lastValidReceivedAtMs ?? receivedAt);
                const readGap = (deviceTime - (previous?.lastValidDeviceTimestamp ?? deviceTime)) * 1000;
                if (
                    previous &&
                    (receiptGap <= 0 ||
                        receiptGap > maxObservationGapMs ||
                        readGap <= 0 ||
                        readGap > maxObservationGapMs)
                ) {
                    chargeTemp.state = stepChargeTemp(prevState, null, referenceChargeBtC, receivedAt);
                }
                chargeTemp.state = stepChargeTemp(
                    chargeTemp.state,
                    liveData?.bt ?? null,
                    referenceChargeBtC,
                    receivedAt,
                );
                chargeLastValidRef.current = observation;
            }
            chargeObservationRef.current = observation;
            chargeTempRings = chargeTemp.state.rung && !prevState.rung;
            if (chargeTemp.state.active) next.push('charge-temp');
        }
        if (approach.active) next.push('charge-temp');
        if (approach.rung && !approachRungRef.current) chargeTempRings = true;
        approachRungRef.current = approach.rung;
        if (afterDropDue && !next.includes('after-drop')) next.push('after-drop');

        const rising = next.filter((k) => !activeRef.current.includes(k));
        for (const kind of rising) {
            if (kind === 'ror-crash' || kind === 'bt-over' || kind === 'charge-temp') continue;
            const { key, min } = TIME_ALERTS[kind];
            useToastStore.getState().show(i18n.t(key, { minutes: timeAlerts[min] }), 'info');
        }
        const changed =
            rising.length > 0 ||
            next.length !== activeRef.current.length ||
            activeRef.current.some((k) => !next.includes(k));
        if (changed) {
            activeRef.current = next;
            setActive(next);
        }
        // charge-temp sounds once per wait (chargeTempRings), not on every re-entry.
        const risingSound = rising.some((k) => k !== 'charge-temp') || chargeTempRings;
        if (soundEnabled && (risingSound || (roasting && tpEnabled && newTp && !dropped))) playAlertSound(soundKind);
    }, [
        roasting,
        chargeWaiting,
        referenceChargeBtC,
        approach.active,
        approach.rung,
        afterDropDue,
        soundEnabled,
        soundKind,
        tpEnabled,
        sessionId,
        logEntries,
        dropped,
        dropEntry,
        liveData,
        observation,
        connected,
        reconnecting,
        maxObservationGapMs,
        elapsed,
        afterTurningPoint,
        rorCrashCPerMin,
        btMaxC,
        timeAlerts,
        referenceFcStartSec,
        referenceDropSec,
    ]);

    return active;
};
