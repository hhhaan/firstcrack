// @vitest-environment jsdom

/**
 * The door traces shared with the sidecar's shadow judgment (`tests/test_door_traces.py`).
 * Same readings, same expected opening reading. Where the two sides differ on purpose, the trace
 * carries `sidecar_opens_at` and says why in `difference`.
 */
import type { DoorProbeResult } from '@shared/types/sidecar';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import traces from '../../../../src-tauri/sidecar/tests/fixtures/door_traces.json';

vi.mock('../lib/replayDischargeAudit', async (importOriginal) => ({
    ...(await importOriginal<typeof import('../lib/replayDischargeAudit')>()),
    appendReplayDischargeAudit: vi.fn(async () => {}),
}));

import { useDoorAutomation } from './useDoorAutomation';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

type DoorInputs = Parameters<typeof useDoorAutomation>[0];
/** `read` marks a reading the frontend did not accept. The other keys stay in force until changed, except the delay. */
type Step = {
    read?: 'failed' | 'spike';
    arrival_delay_ms?: number;
    switch_on?: boolean;
    after_tp?: boolean;
    target_bt?: number;
};
type Trace = {
    name: string;
    door: 'hopper' | 'discharge';
    poll_interval_ms: number;
    target_bt: number;
    /** Seconds since the wait or the Charge started, BT, and what else changed on that reading. */
    readings: [number, number, Step?][];
    opens_at: number | null;
};

/** Read clock when the wait or roast starts, seconds. */
const START = 1_000;

const opensAt = async (trace: Trace) => {
    const id = crypto.randomUUID();
    const hopper = trace.door === 'hopper';
    const opens: number[] = [];
    let at = 0;
    const open = async () => {
        opens.push(at);
        return { wrote: hopper ? 1 : 5 } as DoorProbeResult;
    };
    // The reading already held when the wait or roast starts predates it.
    let inputs: DoorInputs = {
        hopperWaitId: hopper ? id : null,
        hopperOpenAllowed: hopper,
        fillTargetBt: null,
        dischargeTargetBt: null,
        writeFillOpen: open,
        writeDischargeOpen: open,
        sessionId: hopper ? null : id,
        auditOwnerId: 'owner',
        auditActorId: 'actor',
        liveBt: 200,
        elapsed: 0,
        roasting: !hopper,
        afterTurningPoint: true,
        roastFinished: false,
        sidecarConnected: true,
        reconnecting: false,
        observationQuality: 'valid',
        lastValidReceivedAtMs: (START - 1) * 1_000,
        lastValidDeviceTimestamp: START - 1,
        pollIntervalMs: trace.poll_interval_ms,
        nowMs: START * 1_000,
        connectionEpoch: 1,
        dischargeOpenSupported: true,
        roaster: null,
        dischargeAssist: { enabled: false, closeEnabled: false, closeSec: 10, leadC: 1 },
    };
    const root = createRoot(document.createElement('div'));
    const Probe = (props: { inputs: DoorInputs }) => {
        useDoorAutomation(props.inputs);
        return null;
    };
    const render = () => act(async () => root.render(createElement(Probe, { inputs })));
    await render();
    let target = trace.target_bt;
    let switchOn = true;
    for (const [t, bt, step = {}] of trace.readings) {
        at = t;
        target = step.target_bt ?? target;
        switchOn = step.switch_on ?? switchOn;
        const nowMs = (START + t) * 1_000 + (step.arrival_delay_ms ?? 0);
        inputs = {
            ...inputs,
            [hopper ? 'fillTargetBt' : 'dischargeTargetBt']: switchOn ? target : null,
            afterTurningPoint: step.after_tp ?? inputs.afterTurningPoint,
            nowMs,
            elapsed: hopper ? 0 : nowMs / 1_000 - START,
            // An unaccepted reading leaves the last valid one held.
            ...(step.read
                ? { observationQuality: step.read === 'spike' ? 'spike' : 'null' }
                : {
                      observationQuality: 'valid',
                      liveBt: bt,
                      lastValidReceivedAtMs: nowMs,
                      lastValidDeviceTimestamp: START + t,
                  }),
        };
        await render();
    }
    await act(async () => root.unmount());
    return opens;
};

it.each((traces as unknown as Trace[]).map((trace) => [`${trace.door}: ${trace.name}`, trace] as const))(
    '%s',
    async (_, trace) => {
        expect(await opensAt(trace)).toEqual(trace.opens_at == null ? [] : [trace.opens_at]);
    },
);
