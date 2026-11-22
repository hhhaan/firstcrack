// @vitest-environment jsdom
import { sidecar } from '@shared/lib/sidecar';
import type { DoorProbeResult } from '@shared/types/sidecar';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { hopperAttempted, useHopperControl } from './useHopperControl';

vi.mock('@shared/lib/sidecar', async (original) => ({
    ...(await original<typeof import('@shared/lib/sidecar')>()),
    sidecar: { doorProbe: vi.fn() },
}));
(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
beforeEach(() => vi.mocked(sidecar.doorProbe).mockReset());
afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
});

const setup = async () => {
    const root = createRoot(document.createElement('div'));
    const charge = vi.fn();
    const prepareCharge = vi.fn(() => charge);
    let input = {
        waitId: crypto.randomUUID(),
        allowed: true,
        connectionEpoch: 1,
        prepareCharge,
        fillClose: { enabled: true, sec: 2 },
    };
    let latest!: ReturnType<typeof useHopperControl>;
    const Probe = () => {
        latest = useHopperControl(input);
        return null;
    };
    const render = () => act(() => root.render(createElement(Probe)));
    await render();
    return {
        get: () => latest,
        charge,
        prepareCharge,
        waitId: input.waitId,
        update: async (patch: Partial<typeof input>) => {
            input = { ...input, ...patch };
            await render();
        },
        unmount: () => act(() => root.unmount()),
    };
};
const response = { action: 'fill_open', wrote: 1 } as DoorProbeResult;

describe('shared manual and Replay hopper delivery', () => {
    it('marks only an open sent by automation as automatic; the Open button sends an epoch alone', async () => {
        vi.mocked(sidecar.doorProbe).mockResolvedValue(response);
        const manual = await setup();
        await act(async () => void (await manual.get().openHopper()));
        expect(vi.mocked(sidecar.doorProbe).mock.calls[0][1]).toMatchObject({ connectionEpoch: 1, automatic: false });
        await manual.unmount();

        vi.mocked(sidecar.doorProbe).mockClear();
        const auto = await setup();
        await act(async () => void (await auto.get().openHopper(new AbortController().signal, () => true)));
        expect(vi.mocked(sidecar.doorProbe).mock.calls[0][1]).toMatchObject({ connectionEpoch: 1, automatic: true });
        await auto.unmount();
    });

    it('prepares Charge at dispatch, commits only an acknowledged open and closes once', async () => {
        vi.useFakeTimers();
        let dispatch!: () => void;
        let resolve!: (result: DoorProbeResult) => void;
        vi.mocked(sidecar.doorProbe)
            .mockImplementationOnce(async (_action, options) => {
                dispatch = () => options?.beforeDispatch?.();
                return new Promise((done) => {
                    resolve = done;
                });
            })
            .mockResolvedValue(response);
        const h = await setup();
        let delivery!: Promise<DoorProbeResult | null>;
        await act(async () => {
            delivery = h.get().openHopper();
        });
        expect(h.prepareCharge).not.toHaveBeenCalled();
        expect(await h.get().openHopper()).toBeNull();
        await act(() => dispatch());
        expect(hopperAttempted(h.waitId)).toBe(true);
        expect(h.charge).not.toHaveBeenCalled();
        await act(async () => {
            resolve(response);
            await delivery;
        });
        expect(h.charge).toHaveBeenCalledOnce();
        await act(() => vi.advanceTimersByTime(2000));
        expect(sidecar.doorProbe).toHaveBeenLastCalledWith(
            'fill_close',
            expect.objectContaining({ connectionEpoch: 1 }),
        );
        await h.unmount();
    });

    it.each(['unmount', 'wait', 'connection'] as const)(
        'ignores late open after %s and never schedules close',
        async (change) => {
            vi.useFakeTimers();
            let resolve!: (result: DoorProbeResult) => void;
            vi.mocked(sidecar.doorProbe).mockImplementationOnce(async (_action, options) => {
                options?.beforeDispatch?.();
                return new Promise((done) => {
                    resolve = done;
                });
            });
            const h = await setup();
            let delivery!: Promise<DoorProbeResult | null>;
            await act(async () => {
                delivery = h.get().openHopper();
            });
            if (change === 'unmount') await h.unmount();
            if (change === 'wait') await h.update({ waitId: crypto.randomUUID() });
            if (change === 'connection') await h.update({ connectionEpoch: 2 });
            await act(async () => {
                resolve(response);
                await delivery;
            });
            await act(() => vi.advanceTimersByTime(2000));
            expect(h.charge).not.toHaveBeenCalled();
            expect(sidecar.doorProbe).toHaveBeenCalledOnce();
            if (change !== 'unmount') await h.unmount();
        },
    );

    it('manual close cancels an open waiting on auth or delivery and permits a later explicit open', async () => {
        let dispatch!: () => void;
        let resolve!: (result: DoorProbeResult) => void;
        vi.mocked(sidecar.doorProbe).mockImplementationOnce(async (_action, options) => {
            dispatch = () => options?.beforeDispatch?.();
            return new Promise((done) => {
                resolve = done;
            });
        });
        const h = await setup();
        let pending!: Promise<DoorProbeResult | null>;
        await act(async () => {
            pending = h.get().openHopper();
        });
        await act(() => h.get().cancel());
        expect(dispatch).toThrow();
        await act(async () => {
            resolve(response);
            await pending;
        });
        expect(h.charge).not.toHaveBeenCalled();
        vi.mocked(sidecar.doorProbe).mockImplementationOnce(async (_action, options) => {
            options?.beforeDispatch?.();
            return response;
        });
        await act(async () => {
            await h.get().openHopper();
        });
        expect(h.charge).toHaveBeenCalledOnce();
        await h.unmount();
    });

    it('checks latest admission after authentication and cannot retry an uncertain result automatically', async () => {
        let dispatch!: () => void;
        let reject!: (error: unknown) => void;
        vi.mocked(sidecar.doorProbe).mockImplementationOnce(async (_action, options) => {
            dispatch = () => options?.beforeDispatch?.();
            return new Promise((_resolve, fail) => {
                reject = fail;
            });
        });
        const h = await setup();
        let delivery!: Promise<DoorProbeResult | null>;
        await act(async () => {
            delivery = h.get().openHopper();
        });
        await h.update({ allowed: false });
        expect(dispatch).toThrow();
        reject(new Error('transport lost'));
        await expect(delivery).rejects.toThrow('transport lost');
        expect(h.charge).not.toHaveBeenCalled();
        await h.unmount();
    });

    it('manual close cancels configured close and a failed auto-close is visible', async () => {
        vi.useFakeTimers();
        vi.mocked(sidecar.doorProbe).mockImplementation(async (_action, options) => {
            options?.beforeDispatch?.();
            return response;
        });
        const h = await setup();
        await act(async () => {
            await h.get().openHopper();
        });
        await act(() => h.get().clearClose());
        await act(() => vi.advanceTimersByTime(2000));
        expect(sidecar.doorProbe).toHaveBeenCalledOnce();
        await act(async () => {
            await h.get().openHopper();
        });
        vi.mocked(sidecar.doorProbe).mockRejectedValueOnce(new Error('close failed'));
        await act(async () => {
            vi.advanceTimersByTime(2000);
        });
        expect(h.get().closeError).toBe('close failed');
        await h.unmount();
    });
});
