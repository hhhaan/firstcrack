import { useRoastingStore } from '@features/active-roast';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { prepareDoorCharge } from './door-charge';

describe('prepareDoorCharge', () => {
    let workspace: string | null = 'ws-a';
    const ws = () => workspace;
    beforeEach(() => {
        vi.useFakeTimers();
        vi.setSystemTime(1_000_000);
        workspace = 'ws-a';
        useRoastingStore.setState({ sidecarConnected: true, reconnecting: false, phase: 'standby' });
    });
    afterEach(() => {
        vi.useRealTimers();
        useRoastingStore.getState().reset();
    });

    it('records Charge at the send time and BT, not the delivery time', () => {
        const trigger = vi.fn();
        const commit = prepareDoorCharge(true, 182.4, trigger, ws);
        vi.advanceTimersByTime(1500);
        expect(trigger).not.toHaveBeenCalled();
        commit?.();
        expect(trigger).toHaveBeenCalledExactlyOnceWith(182.4, 1_000_000);
    });

    it.each([
        ['Charge not ready', true, {}],
        ['already charged', false, { phase: 'roasting' as const }],
        ['disconnected', false, { sidecarConnected: false }],
        ['reconnecting', false, { reconnecting: true }],
    ])('refuses before sending when %s', (_, notReady, state) => {
        useRoastingStore.setState(state);
        expect(prepareDoorCharge(!notReady, 180, vi.fn(), ws)).toBeNull();
    });

    it('drops the Charge when the workspace changed before delivery', () => {
        const trigger = vi.fn();
        const commit = prepareDoorCharge(true, 180, trigger, ws);
        workspace = 'ws-b';
        commit?.();
        expect(trigger).not.toHaveBeenCalled();
    });

    it('keeps an auto or manual Charge that landed while waiting for delivery', () => {
        const trigger = vi.fn();
        const commit = prepareDoorCharge(true, 180, trigger, ws);
        useRoastingStore.setState({ phase: 'roasting' });
        commit?.();
        expect(trigger).not.toHaveBeenCalled();
    });
});
