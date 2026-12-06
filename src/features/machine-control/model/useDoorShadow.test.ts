// @vitest-environment jsdom

import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@shared/lib/sidecar', () => ({ sidecar: { doorShadow: vi.fn() } }));

import { sidecar } from '@shared/lib/sidecar';
import type { DoorShadowFacts } from '../lib/doorShadow';
import { useDoorShadow } from './useDoorShadow';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const doorShadow = vi.mocked(sidecar.doorShadow);

const roasting = (over: Partial<NonNullable<DoorShadowFacts['discharge']>> = {}): DoorShadowFacts => ({
    fill: null,
    discharge: { id: 's1', targetBt: 215, enabled: true, afterTp: false, ...over },
});

type Props = Parameters<typeof useDoorShadow>[0];
const props = (over: Partial<Props> = {}): Props => ({
    facts: roasting(),
    connectionEpoch: 3,
    pollIntervalMs: 500,
    nowMs: 10_000,
    elapsed: 30,
    ...over,
});

const Probe = ({ input }: { input: Props }) => {
    useDoorShadow(input);
    return null;
};
/** Renders the hook and lets its queued request settle. */
const mount = async (initial: Props) => {
    const root = createRoot(document.createElement('div'));
    const render = (input: Props) => act(async () => root.render(createElement(Probe, { input })));
    await render(initial);
    return { rerender: render, unmount: () => act(async () => root.unmount()) };
};

describe('useDoorShadow', () => {
    beforeEach(() => {
        doorShadow.mockReset();
        doorShadow.mockResolvedValue({ ok: true });
    });

    it('sends the facts once, with ages taken at that moment', async () => {
        const { rerender } = await mount(props());
        // Only the clocks moved: nothing to send.
        await rerender(props({ nowMs: 10_500, elapsed: 30.5 }));
        expect(doorShadow.mock.calls).toEqual([
            [
                {
                    connection_epoch: 3,
                    poll_interval_ms: 500,
                    fill: null,
                    discharge: { id: 's1', target_bt: 215, enabled: true, after_tp: false, age_s: 30 },
                },
            ],
        ]);
    });

    it('sends again when a fact changes, and a wait carries its age from the host clock', async () => {
        const { rerender } = await mount(props());
        await rerender(props({ facts: roasting({ afterTp: true }), elapsed: 95 }));
        expect(doorShadow.mock.calls[1][0].discharge).toEqual({
            id: 's1',
            target_bt: 215,
            enabled: true,
            after_tp: true,
            age_s: 95,
        });
        const waiting: DoorShadowFacts = {
            fill: { id: 'w1', targetBt: null, enabled: false, sinceMs: 20_000 },
            discharge: null,
        };
        await rerender(props({ facts: waiting, nowMs: 32_500 }));
        expect(doorShadow.mock.calls[2][0]).toMatchObject({
            fill: { id: 'w1', target_bt: null, enabled: false, age_s: 12.5 },
            discharge: null,
        });
    });

    it('sends nothing for a machine without door commands or without a connection', async () => {
        await mount(props({ facts: null }));
        await mount(props({ connectionEpoch: undefined }));
        expect(doorShadow).not.toHaveBeenCalled();
    });

    it('a failed send is dropped and the next one still goes out', async () => {
        doorShadow.mockRejectedValueOnce(new Error('sidecar down'));
        const { rerender } = await mount(props());
        await rerender(props({ facts: roasting({ enabled: false }) }));
        expect(doorShadow).toHaveBeenCalledTimes(2);
    });

    it('ends both doors when the view goes away', async () => {
        const { unmount } = await mount(props());
        await unmount();
        expect(doorShadow.mock.calls[1][0]).toEqual({
            connection_epoch: 3,
            poll_interval_ms: 500,
            fill: null,
            discharge: null,
        });
    });
});
