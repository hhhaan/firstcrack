import { AUTO_PHASES, validateAutoDetectionRecording } from '@shared/lib/autoDetectionCapture';
import {
    type AutoDetectionTransition,
    createAutoChargeDetector,
    createAutoDropDetector,
    type RawTemperatureSample,
} from './autoCharge';
import { createMachineAutoDetector } from './machineAutoEvent';

/** Replays captured push/reset calls; never connects, writes, or invents missing samples. */
export const replayAutoDetection = (input: unknown) => {
    const recording = validateAutoDetectionRecording(input);
    const transitions: { t: number; kind: 'charge' | 'drop'; reason: AutoDetectionTransition }[] = [];
    const hits: { t: number; kind: 'charge' | 'drop'; onset_device_ms: number; bt: number }[] = [];
    const signals: { t: number; event: 'charge' | 'drop' }[] = [];
    let currentTime = 0;
    let chargeConfig = '';
    let dropConfig = '';
    let charge: ReturnType<typeof createAutoChargeDetector> | null = null;
    let drop: ReturnType<typeof createAutoDropDetector> | null = null;
    const machine = createMachineAutoDetector();
    for (const row of recording.rows) {
        const [t, operation, deviceMs, bt, , bit, phase, flags, chargeMode, dropMode, poll] = row;
        currentTime = t;
        const chargeKey = `${chargeMode}:${poll}`;
        if (chargeConfig !== chargeKey) {
            charge = createAutoChargeDetector(chargeMode ? 'sensitive' : 'standard', poll as 500 | 1000, (reason) =>
                transitions.push({ t: currentTime, kind: 'charge', reason }),
            );
            chargeConfig = chargeKey;
        }
        const dropKey = `${dropMode}:${poll}`;
        if (dropConfig !== dropKey) {
            drop = createAutoDropDetector(dropMode ? 'sensitive' : 'standard', poll as 500 | 1000, (reason) =>
                transitions.push({ t: currentTime, kind: 'drop', reason }),
            );
            dropConfig = dropKey;
        }
        const sample: RawTemperatureSample | null =
            flags & 4
                ? {
                      timestamp: deviceMs === null ? Number.NaN : 1_000_000 + deviceMs / 1000,
                      receivedAtMs: 1_000_000 + t,
                      bt: bt ?? Number.NaN,
                      ...(bit === -2 ? {} : { autoStatus: bit === -1 ? null : bit }),
                  }
                : null;
        if (operation === 0) continue;
        if (operation === 5) {
            machine.reset();
            continue;
        }
        if (operation === 6) {
            const result = machine.push({
                roasterKey: flags & 8 ? 'loring_smart_roast_auto' : null,
                autoStatus: sample?.autoStatus,
                phase: AUTO_PHASES[phase],
            });
            if (result.event) signals.push({ t, event: result.event });
            continue;
        }
        const kind = operation <= 2 ? 'charge' : 'drop';
        const detector = kind === 'charge' ? charge : drop;
        if (!detector) continue;
        if (operation === 1 || operation === 3) detector.reset();
        else {
            const hit = detector.push(sample);
            if (hit) hits.push({ t, kind, onset_device_ms: (hit.timestamp - 1_000_000) * 1000, bt: hit.bt });
        }
    }
    return {
        version: 1,
        clipped: recording.clipped,
        rows: recording.rows.length,
        duration_ms: recording.rows[recording.rows.length - 1][0],
        hits,
        signals,
        transitions,
    };
};
