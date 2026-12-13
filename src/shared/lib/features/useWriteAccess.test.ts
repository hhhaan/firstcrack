// @vitest-environment jsdom
import { useAuthStore } from '@shared/store/auth';
import { useWorkspaceStore } from '@shared/store/workspace';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useWriteAccess } from './useWriteAccess';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const { usage, plan } = vi.hoisted(() => ({
    usage: vi.fn(),
    plan: { value: 'pro' },
}));
vi.mock('./useRoastChargeUsage', () => ({ useRoastChargeUsage: usage }));
vi.mock('./useEffectivePlan', () => ({ useEffectivePlan: () => plan.value }));

const NOW = new Date('2026-12-10T00:00:00Z');
const row = (patch: Partial<{ period_end: string; used_batches: number; batch_cap: number | null }> = {}) => ({
    data: { period_end: '2026-12-31T00:00:00Z', used_batches: 3, batch_cap: 30, ...patch },
});

let root: ReturnType<typeof createRoot>;
let seen: boolean[];

const mount = async () => {
    function Probe() {
        seen.push(useWriteAccess());
        return null;
    }
    root = createRoot(document.createElement('div'));
    await act(async () => {
        root.render(createElement(Probe));
    });
};
const current = () => seen[seen.length - 1];

beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    seen = [];
    plan.value = 'pro';
    usage.mockReset();
    usage.mockReturnValue({ data: undefined });
    useAuthStore.setState({ user: { id: 'me' } as never });
    useWorkspaceStore.setState({ activeOwnerId: null, ownerPlanById: {} });
});

afterEach(() => {
    act(() => root.unmount());
    vi.useRealTimers();
});

describe('useWriteAccess', () => {
    it.each(['pro', 'free', 'starter'])('writable %s plan writes without usage data', async (p) => {
        plan.value = p;
        await mount();
        expect(current()).toBe(true);
    });

    it.each(['read_only', ''])('plan %j is read-only', async (p) => {
        plan.value = p;
        await mount();
        expect(current()).toBe(false);
    });

    it.each(['trial', 'trial-event'])('%s is read-only while usage is loading or failed', async (p) => {
        plan.value = p;
        usage.mockReturnValue({ data: undefined });
        await mount();
        expect(current()).toBe(false);
    });

    it.each(['trial', 'trial-event'])('%s writes while within period and batch cap', async (p) => {
        plan.value = p;
        usage.mockReturnValue(row());
        await mount();
        expect(current()).toBe(true);
    });

    it('trial is read-only at or after period_end', async () => {
        plan.value = 'trial';
        usage.mockReturnValue(row({ period_end: NOW.toISOString() }));
        await mount();
        expect(current()).toBe(false);
    });

    it('trial is read-only once used_batches reaches batch_cap', async () => {
        plan.value = 'trial';
        usage.mockReturnValue(row({ used_batches: 30, batch_cap: 30 }));
        await mount();
        expect(current()).toBe(false);
    });

    it('trial with batch_cap null is unlimited', async () => {
        plan.value = 'trial';
        usage.mockReturnValue(row({ used_batches: 9999, batch_cap: null }));
        await mount();
        expect(current()).toBe(true);
    });

    it('trial flips from writable to read-only when the clock passes period_end', async () => {
        plan.value = 'trial';
        usage.mockReturnValue(row({ period_end: '2026-12-10T00:00:10Z' }));
        await mount();
        expect(current()).toBe(true);
        await act(async () => {
            await vi.advanceTimersByTimeAsync(9_000);
        });
        expect(current()).toBe(true);
        await act(async () => {
            await vi.advanceTimersByTimeAsync(2_000);
        });
        expect(current()).toBe(false);
    });

    it('paid plans ignore usage (the server, not this hook, enforces monthly caps)', async () => {
        // Current behaviour: only trial plans read usage. A paid plan past its cap or period_end stays writable here.
        plan.value = 'pro';
        usage.mockReturnValue(row({ period_end: '2026-12-01T00:00:00Z', used_batches: 99, batch_cap: 30 }));
        await mount();
        expect(current()).toBe(true);
    });

    it('queries usage for the signed-in user with the plan and a trial flag', async () => {
        plan.value = 'trial';
        usage.mockReturnValue(row());
        await mount();
        expect(usage).toHaveBeenCalledWith('me', 'trial', true);
        expect(usage).not.toHaveBeenCalledWith('me', 'trial', false);
    });

    it('org workspace reads the host usage, not the member usage', async () => {
        plan.value = 'trial';
        useWorkspaceStore.setState({ activeOwnerId: 'host', ownerPlanById: { host: 'trial' } });
        usage.mockImplementation((ownerId: string) =>
            ownerId === 'host' ? row() : row({ used_batches: 30, batch_cap: 30 }),
        );
        await mount();
        expect(usage).toHaveBeenCalledWith('host', 'trial', true);
        expect(current()).toBe(true);
    });

    it('active workspace the user is not a member of falls back to own usage', async () => {
        plan.value = 'trial';
        useWorkspaceStore.setState({ activeOwnerId: 'stranger', ownerPlanById: {} });
        usage.mockReturnValue(row());
        await mount();
        expect(usage).toHaveBeenCalledWith('me', 'trial', true);
    });

    it('does not request usage for non-trial plans', async () => {
        plan.value = 'pro';
        await mount();
        expect(usage).toHaveBeenCalledWith('me', 'pro', false);
    });
});
