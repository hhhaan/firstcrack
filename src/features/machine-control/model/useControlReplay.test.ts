// @vitest-environment jsdom

import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { COMMAND_RETRY_DELAY_MS } from '../lib/commandDelivery';
import type { ControlReplayPlan, ControlReplayRole } from '../lib/controlReplay';
import { type ControlReplayInputs, useControlReplay } from './useControlReplay';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// Reference TP at t=60: the first steps run on time, the later ones on BT after the actual TP.
const PLAN: ControlReplayPlan = {
    tpTime: 60,
    steps: {
        fan: [
            { role: 'fan', t: 0, bt: 180, value: 100 },
            { role: 'fan', t: 120, bt: 150, value: 140 },
        ],
        drum: [
            { role: 'drum', t: 30, bt: 120, value: 40 },
            { role: 'drum', t: 200, bt: 190, value: 50 },
        ],
    },
};

type Writes = Array<[ControlReplayRole, number]>;

const renderControlReplay = async (initial: Partial<ControlReplayInputs> = {}) => {
    const writes: Writes = [];
    const write = vi.fn(async (role: ControlReplayRole, value: number): Promise<number | null> => {
        writes.push([role, value]);
        return value;
    });
    const cancelUnsent = vi.fn();
    const onFailed = vi.fn();
    const base: ControlReplayInputs = {
        active: true,
        blocked: false,
        plan: PLAN,
        sessionId: 's1',
        connectionEpoch: 1,
        roasting: true,
        reconnecting: false,
        liveBt: 180,
        elapsed: 0,
        afterTurningPoint: false,
        observationQuality: 'valid',
        write,
        cancelUnsent,
        onFailed,
    };
    const root = createRoot(document.createElement('div'));
    let latest!: ReturnType<typeof useControlReplay>;
    let current = { ...base, ...initial };
    const Probe = ({ inputs }: { inputs: ControlReplayInputs }) => {
        latest = useControlReplay(inputs);
        return null;
    };
    const render = async (inputs: Partial<ControlReplayInputs> = {}) => {
        current = { ...current, ...inputs };
        await act(async () => root.render(createElement(Probe, { inputs: current })));
    };
    await render();
    return {
        get: () => latest,
        render,
        writes,
        write,
        cancelUnsent,
        onFailed,
        unmount: () => act(() => root.unmount()),
    };
};

afterEach(() => {
    vi.useRealTimers();
});

describe('useControlReplay', () => {
    it('writes each role’s due step in order, time steps before TP and BT steps after it', async () => {
        const h = await renderControlReplay();
        expect(h.writes).toEqual([['fan', 100]]);

        await h.render({ elapsed: 30, liveBt: 120 });
        expect(h.writes).toEqual([
            ['fan', 100],
            ['drum', 40],
        ]);

        // BT passes 150 on the way down: no BT step before the actual TP.
        await h.render({ elapsed: 40, liveBt: 160 });
        expect(h.writes).toHaveLength(2);

        await h.render({ elapsed: 130, liveBt: 151, afterTurningPoint: true });
        expect(h.writes[h.writes.length - 1]).toEqual(['fan', 140]);
        // The drum waits for its own BT; it does not hold the fan back.
        expect(PLAN.steps.fan?.[h.get().index.fan]).toBeUndefined();
        expect(PLAN.steps.drum?.[h.get().index.drum]?.value).toBe(50);
        await h.unmount();
    });

    it('writes nothing while off, before Charge, blocked or on an invalid observation', async () => {
        const h = await renderControlReplay({ active: false });
        await h.render({ active: true, roasting: false });
        await h.render({ roasting: true, blocked: true });
        await h.render({ blocked: false, observationQuality: 'stale' });
        await h.render({ observationQuality: 'valid', reconnecting: true });
        expect(h.writes).toEqual([]);

        await h.render({ reconnecting: false, elapsed: 35, liveBt: 120 });
        // On resume each role applies the last step already due.
        expect(h.writes).toEqual([
            ['fan', 100],
            ['drum', 40],
        ]);
        await h.unmount();
    });

    it('starts over from the first due step when Replay is turned back on', async () => {
        const h = await renderControlReplay({ elapsed: 35, liveBt: 120 });
        expect(h.writes).toHaveLength(2);
        await h.render({ active: false });
        expect(h.cancelUnsent).toHaveBeenCalledWith('fan');
        expect(h.cancelUnsent).toHaveBeenCalledWith('drum');
        await h.render({ active: true, elapsed: 36 });
        expect(h.writes).toEqual([
            ['fan', 100],
            ['drum', 40],
            ['fan', 100],
            ['drum', 40],
        ]);
        await h.unmount();
    });

    it('stops Replay when a role without a guarded retry fails once', async () => {
        const failing = await renderControlReplay({
            plan: { tpTime: 60, steps: { drum: PLAN.steps.drum } },
            elapsed: 0,
        });
        failing.write.mockResolvedValueOnce(null);
        await failing.render({ elapsed: 30 });
        await act(async () => {});
        expect(failing.write).toHaveBeenCalledTimes(1);
        expect(failing.onFailed).toHaveBeenCalledOnce();
        await failing.unmount();
    });

    it('resends a fan step through the guarded retry before stopping', async () => {
        vi.useFakeTimers();
        const retry = vi.fn(async (_role: ControlReplayRole, value: number) => value);
        const h = await renderControlReplay({
            plan: { tpTime: 60, steps: { fan: PLAN.steps.fan } },
            elapsed: -1,
            retry,
            retryRoles: ['fan'],
        });
        h.write.mockResolvedValueOnce(null);
        await h.render({ elapsed: 0 });
        await act(async () => {
            await vi.advanceTimersByTimeAsync(COMMAND_RETRY_DELAY_MS);
        });
        expect(retry).toHaveBeenCalledWith('fan', 100);
        expect(h.onFailed).not.toHaveBeenCalled();
        expect(PLAN.steps.fan?.[h.get().index.fan]?.value).toBe(140);
        await h.unmount();
    });

    it('ignores a late response after Replay is switched off', async () => {
        let resolve!: (value: number | null) => void;
        const h = await renderControlReplay({ plan: { tpTime: 60, steps: { fan: PLAN.steps.fan } }, elapsed: -1 });
        h.write.mockImplementationOnce(() => new Promise((r) => (resolve = r)));
        await h.render({ elapsed: 0 });
        await h.render({ active: false });
        await act(async () => resolve(null));
        expect(h.onFailed).not.toHaveBeenCalled();
        await h.unmount();
    });
});
