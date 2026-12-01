import type { WaitEvidence } from '@shared/lib/batchTurnaround';
import { describe, expect, it } from 'vitest';
import {
    type DischargeOpenInput,
    type DoorReading,
    dischargeOpenDue,
    type HopperOpenInput,
    hopperOpenDue,
    readingFresh,
} from './doorGates';

const NOW = 200_000;

// Poll 500 ms, reading 200 ms old, sidecar clock 100 s after the wait started.
const reading = (patch: Partial<DoorReading> = {}): DoorReading => ({
    reconnecting: false,
    observationQuality: 'valid',
    liveBt: 200,
    pollIntervalMs: 500,
    lastValidDeviceTimestamp: 1_100,
    lastValidReceivedAtMs: NOW - 200,
    nowMs: NOW,
    ...patch,
});

// Wait started 100 s ago on both clocks; bottom 180 °C.
const wait = (min = 180): WaitEvidence => ({
    sinceMs: NOW - 100_000,
    sinceDevice: 1_000,
    lastReceivedAtMs: NOW - 200,
    lastDevice: 1_100,
    seen: { min, last: 200, rises: 2 },
});

const hopper = (patch: Partial<HopperOpenInput> = {}): HopperOpenInput => ({
    armed: true,
    targetBt: 195,
    roasting: false,
    hopperOpenAllowed: true,
    waitActive: true,
    doorWritable: true,
    reading: reading(),
    wait: wait(),
    ...patch,
});

const discharge = (patch: Partial<DischargeOpenInput> = {}): DischargeOpenInput => ({
    armed: true,
    targetBt: 200,
    roasting: true,
    roastFinished: false,
    sidecarConnected: true,
    pidEngaged: false,
    afterTurningPoint: true,
    floorPassed: true,
    doorWritable: true,
    auditBound: true,
    reading: reading(),
    ...patch,
});

describe('readingFresh', () => {
    it('accepts a valid reading up to 1.5 polling intervals old', () => {
        expect(readingFresh(reading())).toBe(true);
        expect(readingFresh(reading({ lastValidReceivedAtMs: NOW - 750 }))).toBe(true);
        expect(readingFresh(reading({ lastValidReceivedAtMs: NOW - 751 }))).toBe(false);
        expect(readingFresh(reading({ pollIntervalMs: 1000 }))).toBe(true);
    });

    it.each<[string, Partial<DoorReading>]>([
        ['reconnecting', { reconnecting: true }],
        ['a stale observation', { observationQuality: 'stale' }],
        ['no observation', { observationQuality: null }],
        ['no poll interval', { pollIntervalMs: null }],
        ['a zero poll interval', { pollIntervalMs: 0 }],
        ['a poll slower than one second', { pollIntervalMs: 1001 }],
        ['no sidecar clock', { lastValidDeviceTimestamp: null }],
        ['a non-finite sidecar clock', { lastValidDeviceTimestamp: Number.NaN }],
        ['no receipt clock', { lastValidReceivedAtMs: undefined }],
        ['no host clock', { nowMs: null }],
        ['a receipt from the future', { lastValidReceivedAtMs: NOW + 1 }],
    ])('rejects %s', (_label, patch) => {
        expect(readingFresh(reading(patch))).toBe(false);
    });
});

describe('hopperOpenDue', () => {
    it('opens once BT fell below the target and rose back 5 °C off the bottom', () => {
        expect(hopperOpenDue(hopper())).toBe(true);
        expect(hopperOpenDue(hopper({ reading: reading({ liveBt: 195 }) }))).toBe(true);
        expect(hopperOpenDue(hopper({ targetBt: 182, reading: reading({ liveBt: 185 }) }))).toBe(true);
    });

    it.each<[string, Partial<HopperOpenInput>]>([
        ['the switch is off for this wait', { armed: false }],
        ['the roast is running', { roasting: true }],
        ['the roast state forbids the hopper', { hopperOpenAllowed: false }],
        ['the wait ended or was cancelled', { waitActive: false }],
        ['the door cannot be written', { doorWritable: false }],
        ['there is no target', { targetBt: null }],
        ['there is no wait evidence', { wait: undefined }],
        ['BT never fell below the target', { wait: wait(195) }],
        ['BT is still under the target', { reading: reading({ liveBt: 194.9 }) }],
        ['BT wobbles less than 5 °C off the bottom', { targetBt: 182, reading: reading({ liveBt: 184.9 }) }],
        ['BT is not a temperature', { reading: reading({ liveBt: 401 }) }],
        ['the reading is not fresh', { reading: reading({ observationQuality: 'stale' }) }],
        ['the first minute has not passed', { wait: { ...wait(), sinceMs: NOW - 59_000 } }],
    ])('stays shut when %s', (_label, patch) => {
        expect(hopperOpenDue(hopper(patch))).toBe(false);
    });
});

describe('dischargeOpenDue', () => {
    it('opens at or above the target after TP and the floor, PID off', () => {
        expect(dischargeOpenDue(discharge())).toBe(true);
        expect(dischargeOpenDue(discharge({ reading: reading({ liveBt: 400 }) }))).toBe(true);
    });

    it.each<[string, Partial<DischargeOpenInput>]>([
        ['the switch is off for this Charge', { armed: false }],
        ['no roast is running', { roasting: false }],
        ['the roast finished', { roastFinished: true }],
        ['the sidecar is disconnected', { sidecarConnected: false }],
        ['PID holds the heater', { pidEngaged: true }],
        ['actual TP is not confirmed', { afterTurningPoint: false }],
        ['the 180-second floor has not passed', { floorPassed: false }],
        ['the door cannot be written', { doorWritable: false }],
        ['the audit record has no owner', { auditBound: false }],
        ['there is no target', { targetBt: null }],
        ['BT is under the target', { reading: reading({ liveBt: 199.9 }) }],
        ['BT is not a temperature', { reading: reading({ liveBt: -1 }) }],
        ['the reading is not fresh', { reading: reading({ reconnecting: true }) }],
    ])('stays shut when %s', (_label, patch) => {
        expect(dischargeOpenDue(discharge(patch))).toBe(false);
    });
});
