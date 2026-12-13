import { createAutoChargeDetector, createAutoDropDetector } from '@features/active-roast/lib/autoCharge';
import { replayAutoDetection } from '@features/active-roast/lib/autoDetectionReplay';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
    AUTO_CAPTURE_LIMIT,
    autoDetectionRecording,
    clearAutoDetectionCapture,
    configureAutoDetectionCapture,
    recordAutoDetectionInput,
    recordAutoDetectionMachineOperation,
    recordAutoDetectionOperation,
    setAutoDetectionCaptureState,
    validateAutoDetectionRecording,
} from './autoDetectionCapture';

const state = { phase: 'standby', connected: true, reconnecting: false, elapsed: 0, machineSignal: false };
const settings = {
    chargeEnabled: true,
    dropEnabled: true,
    chargeMode: 'standard',
    dropMode: 'standard',
    pollMs: 500,
    dropStartMin: 7,
} as const;
beforeEach(() => {
    vi.useFakeTimers();
    clearAutoDetectionCapture();
    configureAutoDetectionCapture(settings);
    setAutoDetectionCaptureState(state);
});
afterEach(() => {
    vi.useRealTimers();
});

describe('bounded auto detection capture', () => {
    it('replays explicit machine resets without inferring a low-to-high Charge across them', () => {
        const sample = { timestamp: 10, receivedAtMs: 1000, bt: 180, autoStatus: 0 };
        recordAutoDetectionInput({
            ...state,
            machineSignal: true,
            sample,
            timestamp: 10,
            bt: 180,
            et: null,
            quality: 'valid',
        });
        recordAutoDetectionMachineOperation('push', sample, 'standby', true);
        recordAutoDetectionMachineOperation('reset');
        recordAutoDetectionMachineOperation('push', { ...sample, timestamp: 11, autoStatus: 1 }, 'standby', true);
        expect(replayAutoDetection(autoDetectionRecording()).signals).toEqual([]);
        recordAutoDetectionMachineOperation('push', { ...sample, timestamp: 12, autoStatus: 0 }, 'standby', true);
        recordAutoDetectionMachineOperation('push', { ...sample, timestamp: 13, autoStatus: 1 }, 'standby', true);
        expect(replayAutoDetection(autoDetectionRecording()).signals).toHaveLength(1);
    });

    it('serializes very large device-clock resets as missing timing without invalidating its own capture', () => {
        for (const timestamp of [100, 1_000_000, 101])
            recordAutoDetectionInput({ ...state, timestamp, bt: 180, et: null, sample: null, quality: 'valid' });
        const capture = validateAutoDetectionRecording(autoDetectionRecording());
        expect(capture.rows.map((row) => row[2])).toEqual([0, null, 1000]);
    });
    it('retains raw channels and actual detector operations for a real offline replay', async () => {
        const detector = createAutoChargeDetector('standard', 500, undefined, (operation, sample) =>
            recordAutoDetectionOperation('charge', operation, sample),
        );
        const expected: number[] = [];
        for (let i = 0; i < 61; i++) {
            const sample = {
                timestamp: 50_000 + i / 2,
                receivedAtMs: 2_000_000 + i * 500,
                bt: 200 - Math.max(0, i - 8),
            };
            recordAutoDetectionInput({
                ...state,
                bt: sample.bt,
                et: 270.1234,
                sample,
                timestamp: sample.timestamp,
                quality: 'valid',
            });
            if (detector.push(sample)) {
                expected.push(i * 500);
                detector.reset();
            }
            if (i < 60) await vi.advanceTimersByTimeAsync(500);
        }
        const capture = autoDetectionRecording();
        expect(capture?.rows.filter((row) => row[1] === 0)).toHaveLength(61);
        expect(JSON.stringify(capture).length).toBeLessThanOrEqual(AUTO_CAPTURE_LIMIT);
        expect(capture?.rows[0][2]).toBe(0);
        expect(capture?.rows[0][4]).toBe(270.1234);
        expect(replayAutoDetection(capture).hits.map((hit) => hit.t)).toEqual(expected);
    });

    it('replays missing and gap resets identically, without changing thresholds', async () => {
        const transitions: string[] = [];
        const detector = createAutoDropDetector(
            'sensitive',
            500,
            (reason) => transitions.push(reason),
            (operation, sample) => recordAutoDetectionOperation('drop', operation, sample),
        );
        configureAutoDetectionCapture({ ...settings, dropMode: 'sensitive' });
        setAutoDetectionCaptureState({ ...state, phase: 'roasting', elapsed: 480 });
        for (const [timestamp, bt] of [
            [100, 200],
            [100.5, 199],
            [105, 198],
            [105.5, NaN],
        ] as const) {
            const sample = { timestamp, bt, receivedAtMs: 1000 };
            recordAutoDetectionInput({
                ...state,
                phase: 'roasting',
                elapsed: 480,
                timestamp,
                bt,
                et: null,
                sample,
                quality: Number.isFinite(bt) ? 'valid' : 'null',
            });
            detector.push(sample);
            await vi.advanceTimersByTimeAsync(500);
        }
        expect(replayAutoDetection(autoDetectionRecording()).transitions.map((entry) => entry.reason)).toEqual(
            transitions,
        );
        expect(transitions).toContain('sample_gap');
        expect(transitions).toContain('invalid_sample');
    });

    it('expires by monotonic time despite wall-clock reversal and bounds bursts', async () => {
        for (let i = 0; i < 400; i++)
            recordAutoDetectionInput({
                ...state,
                timestamp: 50_000 + i,
                bt: 180,
                et: null,
                sample: null,
                quality: 'stale',
            });
        expect(autoDetectionRecording()?.rows.length).toBeLessThanOrEqual(256);
        vi.setSystemTime(new Date('2001-01-01'));
        expect(validateAutoDetectionRecording(autoDetectionRecording()).clipped).toBe(true);
        await vi.advanceTimersByTimeAsync(30_001);
        expect(autoDetectionRecording()).toBeNull();
        recordAutoDetectionInput({ ...state, timestamp: 100, bt: 190, et: null, sample: null, quality: 'valid' });
        expect(autoDetectionRecording()?.rows[0][2]).toBe(0);
        clearAutoDetectionCapture();
        expect(autoDetectionRecording()).toBeNull();
    });

    it('rejects malformed, unknown, oversized and nullable required fields', () => {
        recordAutoDetectionInput({ ...state, timestamp: 1, bt: 190, et: null, sample: null, quality: 'valid' });
        const valid = validateAutoDetectionRecording(autoDetectionRecording());
        expect(() => validateAutoDetectionRecording({ ...valid, host: 'private' })).toThrow();
        for (const index of [0, 1, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14]) {
            const invalid = structuredClone(valid);
            (invalid.rows[0] as unknown[])[index] = null;
            expect(() => validateAutoDetectionRecording(invalid)).toThrow();
        }
        const invalid = structuredClone(valid);
        invalid.rows[0][2] = 1e10;
        expect(() => validateAutoDetectionRecording(invalid)).toThrow();
        expect(() => validateAutoDetectionRecording({ ...valid, rows: Array(300).fill(valid.rows[0]) })).toThrow();
    });
});
