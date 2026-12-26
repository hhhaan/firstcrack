// @vitest-environment jsdom
// Pins the Charge entry gates of useRoastLifecycle: chargePrepared (undefined / true / false),
// which warning `!== true` selects, and disarm → getStatus → rearm on failure.
import { useRoastingStore } from '@features/active-roast/model/status';
import { i18n } from '@shared/i18n';
import { sidecar } from '@shared/lib/sidecar';
import { message } from '@tauri-apps/plugin-dialog';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useRoastLifecycle } from './useRoastLifecycle';

vi.mock('@shared/lib/sidecar', () => ({
    sidecar: {
        resetRoast: vi.fn().mockResolvedValue({ ok: true }),
        enterStandby: vi.fn().mockResolvedValue({ ok: true }),
        getStatus: vi.fn(),
    },
}));

const feature = vi.hoisted(() => ({ writable: true, exceeded: false }));
vi.mock('@shared/lib/features', () => ({
    FEATURE: { bbp: 'bbp' },
    useFeature: () => false,
    useWriteAccess: () => feature.writable,
}));

vi.mock('@features/active-roast/model/useBatchQuota', () => ({
    useBatchQuota: () => ({ exceeded: feature.exceeded, isTrial: false, max: 99 }),
}));

vi.mock('@tauri-apps/plugin-dialog', () => ({ message: vi.fn(() => Promise.resolve()) }));

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const connected = {
    connected: true,
    roaster: '',
    display_name: '',
    brand: '',
    capabilities: [],
    uptime: 0,
    error: null,
};

const order: string[] = [];
const setConnected = vi.fn();
const triggerCharge = vi.fn((bt?: number | null) => {
    order.push(`trigger:${bt}`);
    useRoastingStore.setState({ phase: 'roasting' });
});

const render = (chargePrepared: boolean | undefined, onPlanBlocked?: () => void) => {
    const root = createRoot(document.createElement('div'));
    let latest: ReturnType<typeof useRoastLifecycle> | null = null;
    const Probe = () => {
        latest = useRoastLifecycle({
            phase: useRoastingStore.getState().phase,
            chargePrepared,
            onPlanBlocked,
            sidecarConnected: true,
            rawBT: 181,
            unit: 'C',
            enterStandby: () => useRoastingStore.getState().enterStandby(),
            setConnected,
            resetAutoDetectionRef: { current: () => order.push('reset') },
            disableAutoChargeRef: { current: () => order.push('disable-charge') },
            disableAutoDropRef: { current: () => undefined },
            rearmAutoChargeRef: { current: () => order.push('rearm-charge') },
            setZoomRange: vi.fn(),
            setHoveredChartIndex: vi.fn(),
            triggerChargeRef: { current: triggerCharge },
        });
        return null;
    };
    act(() => root.render(createElement(Probe)));
    const result = () => {
        if (!latest) throw new Error('lifecycle did not render');
        return latest;
    };
    return { result, unmount: () => act(() => root.unmount()) };
};

const readOnlyText = () => i18n.t('activeRoast.startBlocked.readOnly');
const quotaText = () => i18n.t('activeRoast.startBlocked.monthlyQuota', { max: 99 });
const notConnectedText = () => i18n.t('activeRoast.startBlocked.notConnected');

describe('useRoastLifecycle Charge entry', () => {
    let mounted: { unmount: () => void } | null = null;

    beforeEach(() => {
        Object.defineProperty(window, '__TAURI_INTERNALS__', { configurable: true, value: {} });
        feature.writable = true;
        feature.exceeded = false;
        order.length = 0;
        setConnected.mockClear();
        triggerCharge.mockClear();
        vi.mocked(message).mockClear();
        vi.mocked(sidecar.enterStandby).mockClear();
        vi.mocked(sidecar.getStatus)
            .mockReset()
            .mockImplementation(async () => {
                order.push('getStatus');
                return connected;
            });
        useRoastingStore.setState({ phase: 'standby', sessionId: null, sidecarConnected: true });
    });

    afterEach(() => {
        mounted?.unmount();
        mounted = null;
        Reflect.deleteProperty(window, '__TAURI_INTERNALS__');
    });

    const manualCharge = async (chargePrepared: boolean | undefined) => {
        mounted = render(chargePrepared);
        const h = mounted as ReturnType<typeof render>;
        let started = false;
        await act(async () => {
            started = await h.result().handleManualCharge();
        });
        return started;
    };

    const enterStandby = (chargePrepared: boolean | undefined) => {
        useRoastingStore.setState({ phase: 'preheating' });
        mounted = render(chargePrepared);
        const h = mounted as ReturnType<typeof render>;
        act(() => h.result().handleEnterStandby());
        return useRoastingStore.getState().phase;
    };

    it('disarms automatic Charge before getStatus, then Charges at the current BT', async () => {
        expect(await manualCharge(undefined)).toBe(true);
        expect(order).toEqual(['disable-charge', 'getStatus', 'trigger:181']);
    });

    it.each([
        ['not connected', async () => ({ ...connected, connected: false })],
        [
            'rejected',
            async () => {
                throw new Error('down');
            },
        ],
    ])('re-arms automatic Charge when getStatus is %s', async (_label, status) => {
        vi.mocked(sidecar.getStatus).mockImplementation(async () => {
            order.push('getStatus');
            return status();
        });
        expect(await manualCharge(true)).toBe(false);
        expect(order).toEqual(['disable-charge', 'getStatus', 'rearm-charge']);
        expect(setConnected).toHaveBeenCalledWith(false);
        expect(vi.mocked(message).mock.calls[0]?.[0]).toBe(notConnectedText());
        expect(triggerCharge).not.toHaveBeenCalled();
    });

    it('keeps a Charge that landed while getStatus was pending (#174)', async () => {
        vi.mocked(sidecar.getStatus).mockImplementation(async () => {
            order.push('getStatus');
            useRoastingStore.setState({ phase: 'roasting' });
            return connected;
        });
        expect(await manualCharge(undefined)).toBe(false);
        expect(order).toEqual(['disable-charge', 'getStatus']);
        expect(triggerCharge).not.toHaveBeenCalled();
    });

    it.each([
        [false, false],
        [undefined, false],
        [true, true],
    ])('a blocked plan with chargePrepared %s: Charge and Roast Ready start %s', async (prepared, starts) => {
        const onPlanBlocked = vi.fn();
        const charge = render(prepared, onPlanBlocked);
        await act(async () => {
            expect(await charge.result().handleManualCharge()).toBe(starts);
        });
        charge.unmount();
        useRoastingStore.setState({ phase: 'preheating' });
        const ready = render(prepared, onPlanBlocked);
        mounted = ready;
        act(() => ready.result().handleEnterStandby());
        expect(useRoastingStore.getState().phase).toBe(starts ? 'standby' : 'preheating');
        expect(onPlanBlocked).toHaveBeenCalledTimes(starts ? 0 : 2);
        expect(message).not.toHaveBeenCalled();
    });

    it('never offers a plan while a roast runs', async () => {
        const onPlanBlocked = vi.fn();
        useRoastingStore.setState({ phase: 'roasting' });
        const h = render(false, onPlanBlocked);
        mounted = h;
        await act(async () => {
            expect(await h.result().handleManualCharge()).toBe(false);
        });
        expect(onPlanBlocked).not.toHaveBeenCalled();
    });

    describe.each([
        // [chargePrepared, writable, exceeded, warning or null, starts]
        [false, true, false, null, false],
        [false, false, true, null, false],
        [undefined, true, false, null, true],
        [undefined, false, false, 'readOnly', false],
        [undefined, true, true, 'quota', false],
        [undefined, false, true, 'readOnly', false],
        [true, false, true, null, true],
    ] as const)(
        'chargePrepared %s, writable %s, quota exceeded %s',
        (prepared, writable, exceeded, warning, starts) => {
            beforeEach(() => {
                feature.writable = writable;
                feature.exceeded = exceeded;
            });

            const expectWarning = () => {
                const text = warning === 'readOnly' ? readOnlyText() : warning === 'quota' ? quotaText() : null;
                if (text === null) expect(message).not.toHaveBeenCalled();
                else
                    expect(vi.mocked(message).mock.calls).toEqual([
                        [text, expect.objectContaining({ kind: 'warning' })],
                    ]);
            };

            it(`manual Charge ${starts ? 'starts' : 'is refused'}${warning ? ` with the ${warning} warning` : ''}`, async () => {
                expect(await manualCharge(prepared)).toBe(starts);
                expect(order).toEqual(starts ? ['disable-charge', 'getStatus', 'trigger:181'] : []);
                expectWarning();
            });

            it(`Roast Ready ${starts ? 'enters standby' : 'stays in preheat'}`, () => {
                expect(enterStandby(prepared)).toBe(starts ? 'standby' : 'preheating');
                expect(vi.mocked(sidecar.enterStandby).mock.calls.length).toBe(starts ? 1 : 0);
                expectWarning();
            });
        },
    );
});
