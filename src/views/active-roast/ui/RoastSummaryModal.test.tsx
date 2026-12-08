// @vitest-environment jsdom
import { useBbpStore } from '@features/active-roast/model/bbp';
import { getRoastSettings, updateRoastSettings } from '@features/active-roast/model/settings';
import { useRoastingStore } from '@features/active-roast/model/status';
import type { PlanBatchHandoff } from '@shared/types/database.types';
import { act, createElement, createRef } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import { RoastSummaryModal, type RoastSummaryModalHandle } from './RoastSummaryModal';

vi.mock('@entities/blend', () => ({ useBlends: () => ({ data: [{ id: 'blend-1', name: 'Modern' }] }) }));
const profileMock = vi.hoisted(() => ({ profiles: [] as Array<Record<string, unknown>> }));
vi.mock('@entities/roast-profile', async () => ({
    ...(await vi.importActual<typeof import('@entities/roast-profile/lib/resolve-source-session')>(
        '@entities/roast-profile/lib/resolve-source-session',
    )),
    useRoastDayCounters: () => undefined,
    useRoastProfiles: () => ({ data: profileMock.profiles, batchCounters: { total: 12 } }),
}));

vi.mock('@entities/bean/queries', () => ({
    useBeans: () => ({
        data: [{ id: 'bean-1', name: 'Yirg', origin: 'ET', region: null, farm: null, variety: null, process: null }],
    }),
}));

vi.mock('@entities/organization', () => ({
    useActiveWorkspace: () => ({ workspaceOwnerId: 'user-1', isWorkspaceReady: true }),
}));

const planMock = vi.hoisted(() => ({
    batches: [] as Array<Record<string, unknown>>,
}));

vi.mock('@entities/plan', () => ({
    useDayBatches: () => ({ data: planMock.batches }),
}));

vi.mock('react-i18next', () => ({
    useTranslation: () => ({ t: (key: string) => key }),
}));

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const summaryData = {
    totalTime: '10:00',
    development: '2:00',
    finalBt: '205°C',
    logEntries: [],
};

const handoff: PlanBatchHandoff = {
    planBatchId: 'batch-1',
    planId: 'plan-1',
    beanId: 'bean-1',
    blendId: null,
    beanName: 'Yirg',
    batchCount: 2,
    completedSessions: 1,
    batchSizeKg: 5,
    profileId: null,
};

const baseProps = {
    open: true,
    summaryData,
    onClose: () => {},
    onDiscard: () => {},
    onCancelDrop: () => {},
    canCancelDrop: false,
    onSave: async () => {},
};

afterEach(() => {
    vi.unstubAllGlobals();
    planMock.batches = [];
    profileMock.profiles = [];
    useRoastingStore.getState().reset();
    useBbpStore.setState({ active: false, recording: false, startMs: 0, points: [] });
});

const renderModal = (props: Partial<Parameters<typeof RoastSummaryModal>[0]> = {}) => {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);
    act(() => root.render(createElement(RoastSummaryModal, { ...baseProps, ...props })));
    return {
        host,
        unmount: () => {
            act(() => root.unmount());
            host.remove();
        },
    };
};

it('keeps the wide two-column summary', () => {
    const { unmount } = renderModal();
    const dialog = document.querySelector('[role="dialog"]');
    const columns = dialog?.querySelector('.grid');
    expect(dialog?.className).not.toContain('@container');
    expect(document.querySelector('[data-testid="roast-summary-scroll-hint"]')).toBeNull();
    expect(columns?.className).toContain('grid-cols-2');
    expect(columns?.className).not.toContain('@min-');
    unmount();
});

it('keeps live BBP time visible and ticking inside the summary while saving', () => {
    vi.useFakeTimers();
    useBbpStore.setState({ active: true, recording: true, startMs: Date.now() - 15_000, points: [] });
    const { unmount } = renderModal({ bbpEnabled: true, isSaving: true, ambientTemp: 13, ambientHumidity: 60 });
    try {
        const dialog = document.querySelector('[role="dialog"]');
        const bbp = dialog?.querySelector('[data-testid="roast-summary-bbp"]');
        const save = dialog?.querySelector('[data-testid="roast-summary-save"]');
        expect(bbp?.parentElement?.contains(save ?? null)).toBe(true);
        expect(
            dialog?.querySelector('.overflow-y-auto')?.querySelector('[data-testid="roast-summary-bbp"]'),
        ).toBeNull();
        expect(bbp?.textContent).toContain('0:15');
        expect(bbp?.textContent).not.toContain('activeRoast.summary.temperature');
        act(() => vi.advanceTimersByTime(2_000));
        expect(bbp?.textContent).toContain('0:17');
        expect(dialog?.textContent).toContain('activeRoast.summary.temperature 13°C');
    } finally {
        unmount();
        vi.useRealTimers();
    }
});

it('hides the live BBP readout when BBP is disabled', () => {
    useBbpStore.setState({ active: true, recording: true, startMs: Date.now() - 15_000, points: [] });
    const { unmount } = renderModal({ bbpEnabled: false });
    expect(document.querySelector('[data-testid="roast-summary-bbp"]')).toBeNull();
    unmount();
});

it('keeps the overlay from passing clicks through to the roast screen', () => {
    const { unmount } = renderModal();
    const overlay = document.querySelector('[role="presentation"]');
    expect(overlay?.className).not.toContain('pointer-events-none');
    unmount();
});

it('shows stored TP in the summary log', () => {
    const { unmount } = renderModal({
        summaryData: {
            ...summaryData,
            logEntries: [
                { id: '1', time: '0:00', timeSec: 0, event: 'Charge', temp: '200°C', tempC: 200, note: '' },
                { id: '2', time: '1:00', timeSec: 60, event: 'TP', temp: '90°C', tempC: 90, note: '' },
            ],
        },
    });
    expect(document.body.textContent).toContain('Charge');
    expect(document.body.textContent).toContain('TP');
    unmount();
});

it('checks deductStock when schedule handoff is present', () => {
    const { unmount } = renderModal({ planBatchHandoff: handoff });
    const checkbox = document.querySelector('[data-testid="roast-summary-deduct"]') as HTMLInputElement;
    expect(checkbox.checked).toBe(true);
    unmount();
});

it('checks deductStock when selectedBeanId is set without handoff', () => {
    useRoastingStore.getState().recordAdhocSave({ beanId: 'bean-1', weightKg: 5, roastLevel: null });
    const { unmount } = renderModal({ selectedBeanId: 'bean-1' });
    const checkbox = document.querySelector('[data-testid="roast-summary-deduct"]') as HTMLInputElement;
    expect(checkbox.checked).toBe(true);
    unmount();
});

it('keeps the opened bean and weight when a later batch selection arrives', () => {
    useRoastingStore.getState().recordAdhocSave({ beanId: 'bean-1', weightKg: 5, roastLevel: null });
    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);
    const props = { ...baseProps, selectedBeanId: 'bean-1' as string | null };
    act(() => root.render(createElement(RoastSummaryModal, props)));
    act(() => {
        root.render(createElement(RoastSummaryModal, { ...props, selectedBeanId: 'bean-2' }));
    });
    const weight = document.querySelector('[data-testid="roast-summary-weight"]') as HTMLInputElement;
    const bean = document.querySelector('[data-testid="roast-summary-bean"] input') as HTMLInputElement;
    expect(weight.value).toBe('5');
    expect(bean.value).toBe('Yirg');
    act(() => root.unmount());
    host.remove();
});

const setInputValue = (el: HTMLInputElement | HTMLSelectElement, value: string) => {
    const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), 'value')?.set;
    setter?.call(el, value);
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
};

it('prefills the roast title and submits an edit', async () => {
    const onSave = vi.fn().mockResolvedValue(undefined);
    const { unmount } = renderModal({
        onSave,
        summaryData: { ...summaryData, batchName: 'Morning roast' },
        fallbackBeanName: 'Yirg',
    });
    const title = document.querySelector('[data-testid="roast-summary-title"]') as HTMLInputElement;
    expect(title.value).toBe('Morning roast');
    expect(title.maxLength).toBe(120);
    expect(title.placeholder).toBe('Yirg');
    act(() => setInputValue(title, 'Renamed roast'));
    const save = document.querySelector('[data-testid="roast-summary-save"]') as HTMLButtonElement;
    await act(async () => {
        save.click();
    });
    expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ batchName: 'Renamed roast' }));
    unmount();
});

it('shows the next batch number without adding it to the submitted title', async () => {
    const numbering = getRoastSettings().batchTitleNumbering;
    updateRoastSettings({ batchTitleNumbering: 'total' });
    const onSave = vi.fn().mockResolvedValue(undefined);
    const { unmount } = renderModal({ onSave, summaryData: { ...summaryData, batchName: 'Morning roast' } });
    try {
        expect(document.querySelector('[data-testid="roast-summary-batch-numbers"]')?.textContent).toBe('PR13');
        const save = document.querySelector<HTMLButtonElement>('[data-testid="roast-summary-save"]');
        await act(async () => save?.click());
        expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ batchName: 'Morning roast' }));
    } finally {
        unmount();
        updateRoastSettings({ batchTitleNumbering: numbering });
    }
});

it('applies a schedule batch, keeps a same-batch edit, and restores the opened weight on clear', () => {
    useRoastingStore.getState().recordAdhocSave({ beanId: 'bean-1', weightKg: 5, roastLevel: null });
    planMock.batches = [
        {
            id: 'batch-9',
            bean_id: 'bean-1',
            bean_name: 'Yirg',
            batch_size_kg: 8,
            batch_count: 2,
            completed_sessions: 0,
            blend_id: null,
        },
    ];
    const { unmount } = renderModal({ selectedBeanId: 'bean-1' });
    const weight = () => document.querySelector('[data-testid="roast-summary-weight"]') as HTMLInputElement;
    expect(weight().value).toBe('5');
    act(() => setInputValue(weight(), '6'));

    const schedule = [...document.querySelectorAll('button')].find(
        (b) => b.textContent === 'activeRoast.summary.linkSchedule',
    );
    act(() => schedule?.click());
    const chooseBatch = (id: string) => {
        const trigger = document.querySelector('[aria-label="activeRoast.summary.planBatchPlaceholder"]');
        trigger?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
        document
            .querySelector(`[role="option"][data-value="${id}"]`)
            ?.dispatchEvent(
                new PointerEvent('pointerup', { bubbles: true, button: 0, pointerId: 1, pointerType: 'mouse' }),
            );
    };
    Element.prototype.scrollIntoView = () => {};
    act(() => {
        document
            .querySelector('[aria-label="activeRoast.summary.planBatchPlaceholder"]')
            ?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    act(() => {
        const option = document.querySelector('[role="option"][data-value="batch-9"]');
        option?.dispatchEvent(
            new PointerEvent('pointerdown', { bubbles: true, button: 0, pointerId: 1, pointerType: 'mouse' }),
        );
        option?.dispatchEvent(
            new PointerEvent('pointerup', { bubbles: true, button: 0, pointerId: 1, pointerType: 'mouse' }),
        );
    });
    expect(weight().value).toBe('8');

    act(() => setInputValue(weight(), '7'));
    act(() => chooseBatch('batch-9'));
    expect(weight().value).toBe('7');

    const none = [...document.querySelectorAll('button')].find((b) => b.textContent === 'activeRoast.summary.linkNone');
    act(() => none?.click());
    expect(weight().value).toBe('5');
    unmount();
});

it('reopens from the opened batch after an edit', () => {
    useRoastingStore.getState().recordAdhocSave({ beanId: 'bean-1', weightKg: 5, roastLevel: null });
    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);
    const props = { ...baseProps, selectedBeanId: 'bean-1' as string | null };
    act(() => root.render(createElement(RoastSummaryModal, props)));
    const weight = () => document.querySelector('[data-testid="roast-summary-weight"]') as HTMLInputElement;
    act(() => setInputValue(weight(), '9'));
    act(() => root.render(createElement(RoastSummaryModal, { ...props, open: false })));
    act(() => root.render(createElement(RoastSummaryModal, props)));
    expect(weight().value).toBe('5');
    const bean = document.querySelector('[data-testid="roast-summary-bean"] input') as HTMLInputElement;
    expect(bean.value).toBe('Yirg');
    act(() => root.unmount());
    host.remove();
});

it('calls onClose from the header X without discarding', () => {
    const onClose = vi.fn();
    const onDiscard = vi.fn();
    const { unmount } = renderModal({ onClose, onDiscard });
    const close = document.querySelector('[data-testid="roast-summary-close"]') as HTMLButtonElement;
    expect(close).not.toBeNull();
    act(() => close.click());
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onDiscard).not.toHaveBeenCalled();
    unmount();
});

it('cancels Drop from the header X while the roast can be restored', () => {
    const onClose = vi.fn();
    const onCancelDrop = vi.fn();
    const { unmount } = renderModal({ canCancelDrop: true, onClose, onCancelDrop });
    const close = document.querySelector('[data-testid="roast-summary-close"]') as HTMLButtonElement;
    expect(close.getAttribute('aria-label')).toBe('activeRoast.unsaved.cancelDrop');
    act(() => close.click());
    expect(onCancelDrop).toHaveBeenCalledTimes(1);
    expect(onClose).not.toHaveBeenCalled();
    unmount();
});

it('saves through the handle with the form as edited, the same as the Save button', async () => {
    const onSave = vi.fn().mockResolvedValue(undefined);
    const ref = createRef<RoastSummaryModalHandle>();
    const { unmount } = renderModal({ ref, onSave, summaryData: { ...summaryData, batchName: 'Morning roast' } });
    const title = document.querySelector('[data-testid="roast-summary-title"]') as HTMLInputElement;
    act(() => setInputValue(title, 'Renamed roast'));
    await act(async () => ref.current?.save());
    expect(onSave).toHaveBeenCalledTimes(1);
    expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ batchName: 'Renamed roast' }));
    unmount();
});

it('does not save through the handle when the form is invalid, saving, or closed', async () => {
    const onSave = vi.fn().mockResolvedValue(undefined);
    const ref = createRef<RoastSummaryModalHandle>();
    const invalid = renderModal({ ref, onSave });
    const weight = document.querySelector('[data-testid="roast-summary-weight"]') as HTMLInputElement;
    act(() => setInputValue(weight, '-1'));
    await act(async () => ref.current?.save());
    expect(onSave).not.toHaveBeenCalled();
    invalid.unmount();

    const saving = renderModal({ ref, onSave, isSaving: true });
    await act(async () => ref.current?.save());
    expect(onSave).not.toHaveBeenCalled();
    saving.unmount();

    const closed = renderModal({ ref, onSave, open: false });
    await act(async () => ref.current?.save());
    expect(onSave).not.toHaveBeenCalled();
    closed.unmount();
});

it('cancels Drop from the summary only while it can be restored', () => {
    const onCancelDrop = vi.fn();
    const { unmount } = renderModal({ canCancelDrop: true, onCancelDrop });
    const cancel = document.querySelector('[data-testid="roast-summary-cancel-drop"]') as HTMLButtonElement;
    expect(cancel.textContent).toBe('activeRoast.unsaved.cancelDrop');
    act(() => cancel.click());
    expect(onCancelDrop).toHaveBeenCalledTimes(1);
    unmount();

    const unavailable = renderModal({ canCancelDrop: false, onCancelDrop });
    expect(document.querySelector('[data-testid="roast-summary-cancel-drop"]')).toBeNull();
    unavailable.unmount();
});

it('unchecks deductStock when a custom bean name is typed', () => {
    useRoastingStore.getState().recordAdhocSave({ beanId: 'bean-1', weightKg: 5, roastLevel: null });
    const { unmount } = renderModal({ selectedBeanId: 'bean-1' });
    const input = document.querySelector('[data-testid="roast-summary-bean"] input') as HTMLInputElement;
    expect(input).not.toBeNull();
    act(() => {
        const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
        setter?.call(input, 'Custom Sample');
        input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    const checkbox = document.querySelector('[data-testid="roast-summary-deduct"]') as HTMLInputElement;
    expect(checkbox.checked).toBe(false);
    unmount();
});

it('prefills an ad-hoc blend independently of the previous single-origin roast', async () => {
    useRoastingStore.getState().recordAdhocSave({ beanId: 'bean-1', weightKg: 5, roastLevel: 'Medium' });
    const onSave = vi.fn().mockResolvedValue(undefined);
    const { unmount } = renderModal({ selectedBlendId: 'blend-1', onSave });
    const input =
        document.querySelector<HTMLInputElement>('[data-testid="roast-summary-bean"] input') ??
        document.querySelector<HTMLInputElement>('input[role="combobox"]');
    expect(input?.value).toBe('Modern');
    const save =
        document.querySelector<HTMLButtonElement>('[data-testid="roast-summary-save"]') ??
        [...document.querySelectorAll('button')].find((b) => b.textContent?.includes('activeRoast.summary.save'));
    await act(async () => {
        save?.click();
    });
    expect(onSave).toHaveBeenCalledWith(
        expect.objectContaining({ beanId: null, blendId: 'blend-1', weightGrams: 5, deductStock: true }),
    );
    unmount();
});

const clickTestId = (id: string) => act(() => (document.querySelector(`[data-testid="${id}"]`) as HTMLElement).click());

it('confirms discard in an in-app modal before discarding', () => {
    updateRoastSettings({ confirmDiscard: true });
    const onDiscard = vi.fn();
    const { unmount } = renderModal({ onDiscard });
    clickTestId('roast-summary-discard');
    expect(onDiscard).not.toHaveBeenCalled();
    expect(document.querySelector('[data-testid="roast-summary-discard-modal"]')).not.toBeNull();
    clickTestId('roast-summary-discard-confirm');
    expect(onDiscard).toHaveBeenCalledTimes(1);
    expect(getRoastSettings().confirmDiscard).toBe(true);
    unmount();
});

it("turns off the discard confirmation when Don't ask again is checked", () => {
    updateRoastSettings({ confirmDiscard: true });
    const onDiscard = vi.fn();
    const { unmount } = renderModal({ onDiscard });
    clickTestId('roast-summary-discard');
    clickTestId('roast-summary-discard-dont-ask');
    clickTestId('roast-summary-discard-confirm');
    expect(onDiscard).toHaveBeenCalledTimes(1);
    expect(getRoastSettings().confirmDiscard).toBe(false);
    unmount();
});

it('discards immediately when the confirmation is turned off', () => {
    updateRoastSettings({ confirmDiscard: false });
    const onDiscard = vi.fn();
    const { unmount } = renderModal({ onDiscard });
    clickTestId('roast-summary-discard');
    expect(onDiscard).toHaveBeenCalledTimes(1);
    expect(document.querySelector('[data-testid="roast-summary-discard-modal"]')).toBeNull();
    updateRoastSettings({ confirmDiscard: true });
    unmount();
});

it('estimates output from the profile loss rate and follows green weight until output is typed', () => {
    profileMock.profiles = [{ id: 'profile-1', batch_size_kg: 20, loss_pct: 18 }];
    useRoastingStore.setState({
        completed: { snapshot: { selection: { profileId: 'profile-1' } } },
    } as unknown as Partial<ReturnType<typeof useRoastingStore.getState>>);
    const { host, unmount } = renderModal();
    const weight = host.ownerDocument.querySelector('[data-testid="roast-summary-weight"]') as HTMLInputElement;
    const output = host.ownerDocument.querySelector('input[name="outputWeightKg"]') as HTMLInputElement;
    expect(weight.value).toBe('20');
    expect(output.value).toBe('16.4');

    act(() => setInputValue(weight, '10'));
    expect(output.value).toBe('8.2');

    act(() => setInputValue(output, '9'));
    act(() => setInputValue(weight, '12'));
    expect(output.value).toBe('9');
    unmount();
});

it('follows the reference batch when the profile has no batch weight or loss of its own', () => {
    profileMock.profiles = [
        {
            id: 'profile-1',
            batch_size_kg: null,
            loss_pct: null,
            source_session: { tsv_path: null, weight_grams: 15000, output_weight_grams: 12750 },
        },
    ];
    useRoastingStore.setState({
        completed: { snapshot: { selection: { profileId: 'profile-1' } } },
    } as unknown as Partial<ReturnType<typeof useRoastingStore.getState>>);
    const { unmount } = renderModal();
    const weight = document.querySelector('[data-testid="roast-summary-weight"]') as HTMLInputElement;
    const output = document.querySelector('input[name="outputWeightKg"]') as HTMLInputElement;
    expect(weight.value).toBe('15');
    expect(output.value).toBe('12.75');
    unmount();
});
