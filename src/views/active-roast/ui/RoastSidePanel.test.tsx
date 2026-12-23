// @vitest-environment jsdom

import type { RoastAlertKind } from '@features/active-roast/lib/roastAlerts';
import { getRoastSettings, updateRoastSettings } from '@features/active-roast/model/settings';
import type { LogEntry } from '@shared/types/roast';
import { act, type ComponentProps, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { RoastSidePanel } from './RoastSidePanel';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock('react-i18next', () => ({
    useTranslation: () => ({ t: (key: string) => key.split('.').pop() ?? key }),
}));

vi.mock('@shared/lib/settings-store', () => ({
    settingsGet: vi.fn().mockResolvedValue(undefined),
    settingsSet: vi.fn().mockResolvedValue(undefined),
}));

const noop = () => undefined;

const baseProps = {
    rawBT: 200,
    rawET: 180,
    displayRoR: '12.0',
    timeStr: '8:00',
    unit: 'C' as const,
    phase: 'roasting',
    charged: true,
    roastEnded: false,
    // deltaBT: '1.0',
    // deltaET: '0.5',
    targetDelta: null,
    activeAlerts: [] as RoastAlertKind[],
    dtrPct: null as number | null,
    devTimeStr: '—',
    logEntries: [],
    pressedButtons: new Set<string>(),
    roastLogDisplayEntries: [] as LogEntry[],
    noteInput: '',
    onNoteChange: noop,
    onNoteSubmit: noop,
    onMarkEvent: noop,
    onHandleDrop: noop,
    onRemoveLogEntry: noop,
    onEnterStandby: noop,
    onManualCharge: noop,
    onEndRoast: noop,
    bbpTimer: null as string | null,
    bbpChargeWait: false,
};

describe('RoastSidePanel live readings (#358)', () => {
    let container: HTMLDivElement;
    let root: Root;

    beforeEach(() => {
        updateRoastSettings({ logExpanded: false, hiddenReadings: [] });
        container = document.createElement('div');
        document.body.appendChild(container);
        root = createRoot(container);
    });

    afterEach(() => {
        void act(() => root.unmount());
        container.remove();
    });

    const renderPanel = (override: Partial<ComponentProps<typeof RoastSidePanel>> = {}) => {
        void act(() => root.render(createElement(RoastSidePanel, { ...baseProps, ...override })));
    };

    it('labels held readings once without changing sensor values or colors, and clears on recovery', () => {
        renderPanel();
        const original = container.querySelector('[data-roast-metric="BT"] > div:last-child');
        const color = (original as HTMLElement).style.color;
        renderPanel({ readingsStale: true });
        const readings = container.querySelector('[data-testid="roast-readings"]');
        expect(readings?.querySelectorAll('[role="status"]')).toHaveLength(1);
        expect(readings?.querySelector('[role="status"]')?.textContent).toBe('lastReading');
        expect(readings?.querySelector('svg')).toBeNull();
        const bt = readings?.querySelector('[data-roast-metric="BT"] > div:last-child') as HTMLElement;
        expect(bt.textContent).toBe('200.0');
        expect(bt.style.color).toBe(color);
        renderPanel({ readingsStale: false });
        expect(container.querySelector('[data-testid="roast-readings"] [role="status"]')).toBeNull();
    });

    it('does not label saved review or absent temperatures as held live readings', () => {
        renderPanel({ readingsStale: true, reviewing: true });
        expect(container.querySelector('[data-testid="roast-readings"] [role="status"]')).toBeNull();
        renderPanel({ readingsStale: true, rawBT: null, rawET: null, displayRoR: '—' });
        expect(container.querySelector('[data-testid="roast-readings"] [role="status"]')).toBeNull();
    });

    it('does not label the clock when every sensor reading is hidden', () => {
        updateRoastSettings({ hiddenReadings: ['et', 'bt', 'ror'] });
        renderPanel({ readingsStale: true });
        expect(container.querySelector('[data-testid="roast-readings"] [role="status"]')).toBeNull();
    });

    it('hides 30-second probe deltas while keeping readings and session feedback', () => {
        renderPanel({
            targetDelta: { deltaDisplay: 1.2, status: 'within' },
            readFeedback: createElement('div', null, 'Gas feedback'),
            bbpTimer: '1:05',
            dtrPct: 20.5,
            devTimeStr: '2:00',
        });
        const readings = container.querySelector('[data-testid="roast-readings"]');
        const et = readings?.querySelector('[data-roast-metric="ET"]');
        const bt = readings?.querySelector('[data-roast-metric="BT"]');
        expect(et?.textContent).toContain('ET (°C)');
        expect(et?.textContent).toContain('180.0');
        expect(et?.textContent).not.toContain('180.0°C');
        expect(readings?.textContent).not.toContain('ΔET');
        expect(et?.textContent).not.toContain('ΔBT');
        expect(bt?.textContent).toContain('200.0');
        expect(readings?.textContent).not.toContain('ΔBT');
        expect(bt?.textContent).not.toContain('Δ Target');
        expect(readings?.querySelector('[data-testid="target-delta"]')).toBeNull();
        expect(
            container.querySelector('[data-testid="roast-summary"] [data-testid="target-delta"]')?.textContent,
        ).toContain('1.2');
        expect(readings?.querySelectorAll('[data-roast-metric]')).toHaveLength(4);
        expect(readings?.textContent).not.toContain('Gas feedback');
        expect(readings?.querySelector('[data-testid="bbp-timer"]')).toBeNull();
        expect(readings?.querySelector('[data-testid="dtr-row"]')).toBeNull();
        expect(container.querySelector('[data-testid="dtr-row"]')?.textContent).toContain('20.5%');

        renderPanel({ phase: 'standby', charged: false, bbpChargeWait: true, bbpTimer: '1:05' });
        expect(container.querySelectorAll('[data-roast-metric]')).toHaveLength(3);
        expect(container.querySelector('[data-roast-metric="RoR"]')?.textContent).toContain('12.0');
        expect(container.querySelector('[data-roast-metric="Time"]')).toBeNull();
        expect(container.querySelector('[data-testid="bbp-timer"]')?.textContent).toContain('1:05');
    });

    it('signs the target delta and separates over from under', () => {
        const delta = (deltaDisplay: number, status: 'within' | 'over' | 'under') => {
            renderPanel({ targetDelta: { deltaDisplay, status } });
            return container.querySelector('[data-testid="target-delta"] > span:last-child') as HTMLElement;
        };
        expect(delta(3, 'over').textContent).toBe('+3.0');
        const over = delta(3, 'over').className;
        expect(delta(-3, 'under').textContent).toBe('−3.0');
        expect(delta(-3, 'under').className).not.toBe(over);
        expect(delta(-0.04, 'within').textContent).toBe('+0.0');
    });

    it('keeps roast buttons outside the readings scroller, with End last and Charge first', () => {
        renderPanel({ phase: 'standby', charged: false });
        const actions = container.querySelector('[data-testid="roast-actions"]') as HTMLElement;
        const scroller = container.querySelector('[data-testid="roast-readings"]')?.closest('.overflow-y-auto');
        expect(scroller?.contains(actions)).toBe(false);
        const buttons = [...actions.querySelectorAll('button')];
        expect(buttons[0].dataset.testid).toBe('roast-charge');
        expect(buttons[buttons.length - 1].dataset.testid).toBe('roast-end');
        expect(buttons.some((button) => button.textContent?.includes('Mark Drop'))).toBe(true);
    });

    it('shows RoR after charge and during BBP charge wait, not in first preheat', () => {
        renderPanel({ phase: 'preheating', charged: false });
        expect(container.querySelector('[data-roast-metric="RoR"]')).toBeNull();
        expect(container.textContent).not.toContain('RoR');
        expect(container.textContent).not.toContain('12.0');
        expect(container.querySelector('[data-roast-metric="Time"]')).not.toBeNull();

        renderPanel({ phase: 'roasting', charged: true });
        expect(container.querySelector('[data-roast-metric="RoR"]')?.textContent).toContain('12.0');
    });

    it('hides DTR and Dev until they are calculated', () => {
        renderPanel();
        expect(container.querySelector('[data-testid="roast-summary"]')).toBeNull();
        expect(container.querySelector('[data-testid="dtr-row"]')).toBeNull();
        expect(container.querySelector('[data-testid="dev-row"]')).toBeNull();

        renderPanel({ dtrPct: 20.5, devTimeStr: '2:00' });
        expect(container.querySelector('[data-testid="dtr-row"]')?.textContent).toContain('20.5%');
        expect(container.querySelector('[data-testid="dev-row"]')?.textContent).toContain('2:00');
    });

    it('hides chosen readings in both widths and keeps choices across remounts', () => {
        updateRoastSettings({ hiddenReadings: ['et', 'ror', 'dtr', 'target-delta', 'bbp'] });
        const props = {
            targetDelta: { deltaDisplay: 1.2, status: 'within' as const },
            dtrPct: 20.5,
            devTimeStr: '2:00',
            bbpTimer: '1:05',
        };
        renderPanel(props);
        const readings = container.querySelector('[data-testid="roast-readings"]');
        expect(readings?.textContent).not.toContain('ET');
        expect(readings?.textContent).not.toContain('RoR');
        expect(readings?.querySelector('[data-roast-metric="BT"]')).not.toBeNull();
        expect(readings?.querySelector('[data-roast-metric="Time"]')?.className).not.toContain('col-start-2');
        expect(container.querySelector('[data-testid="dtr-row"]')).toBeNull();
        expect(container.querySelector('[data-testid="dev-row"]')).not.toBeNull();
        expect(container.querySelector('[data-testid="target-delta"]')).toBeNull();
        expect(container.querySelector('[data-testid="bbp-timer"]')).toBeNull();
        act(() => root.render(null));
        renderPanel(props);
        expect(container.querySelector('[data-roast-metric="ET"]')).toBeNull();
        expect(container.querySelector('[data-testid="dev-row"]')).not.toBeNull();
    });

    it('keeps the display picker, alerts and roast actions when every reading is hidden', () => {
        updateRoastSettings({ hiddenReadings: ['et', 'bt', 'ror', 'time', 'dtr', 'dev', 'target-delta', 'bbp'] });
        renderPanel({
            phase: 'standby',
            charged: false,
            dtrPct: 20.5,
            devTimeStr: '2:00',
            bbpTimer: '1:05',
            activeAlerts: ['bt-over'],
        });
        expect(container.querySelector('[data-testid="roast-readings"]')).toBeNull();
        expect(container.querySelector('[data-testid="roast-summary"]')).toBeNull();
        expect(container.querySelector('[data-testid="reading-visibility-trigger"]')).not.toBeNull();
        expect(container.querySelector('[role="status"]')?.textContent).toContain('btOver');
        expect(container.querySelector('[data-testid="roast-charge"]')).not.toBeNull();
        expect(container.querySelector('[data-testid="roast-end"]')).not.toBeNull();
    });

    it('keeps the complete development pair for long roasts', () => {
        renderPanel({ dtrPct: 99.9, devTimeStr: '442:58' });

        const cells = container.querySelector('[data-testid="roast-summary"]')?.children;
        expect(cells).toHaveLength(2);
        expect(Array.from(cells ?? [], (cell) => cell.textContent)).toEqual(['DTR99.9%', 'Dev442:58']);
    });

    it('hides BBP until a timer is active, then shows mm:ss', () => {
        renderPanel();
        expect(container.querySelector('[data-testid="bbp-timer"]')).toBeNull();

        renderPanel({ bbpTimer: '1:05' });
        const row = container.querySelector('[data-testid="bbp-timer"]');
        expect(row?.textContent).toContain('1:05');
    });

    it('hides turned-off mark buttons and shows an enabled custom name', () => {
        act(() => {
            updateRoastSettings({
                eventButtons: {
                    yellow: false,
                    fcStart: true,
                    fcEnd: false,
                    scStart: false,
                    custom: [
                        { id: 'aroma', name: 'Aroma', enabled: true },
                        { id: 'off', name: 'Hidden', enabled: false },
                    ],
                },
            });
        });
        renderPanel();
        const labels = [...container.querySelectorAll('button')].map((button) => button.textContent ?? '');
        expect(labels.some((label) => label.includes('Yellow'))).toBe(false);
        expect(labels.some((label) => label.includes('FC End'))).toBe(false);
        expect(labels.some((label) => label.includes('FC Start'))).toBe(true);
        expect(labels.some((label) => label.includes('SC Start'))).toBe(false);
        expect(labels.some((label) => label.includes('Aroma'))).toBe(true);
        expect(labels.some((label) => label.includes('Hidden'))).toBe(false);
        expect(labels.some((label) => label.includes('Mark Drop'))).toBe(true);
        act(() => {
            updateRoastSettings({
                eventButtons: { yellow: true, fcStart: true, fcEnd: true, scStart: true, custom: [] },
            });
        });
    });

    it('shows the second-crack button by default', () => {
        renderPanel();
        const labels = [...container.querySelectorAll('button')].map((button) => button.textContent ?? '');
        expect(labels.some((label) => label.includes('SC Start'))).toBe(true);
    });

    it('BBP wait shows Charge, not Roast Ready', () => {
        renderPanel({
            phase: 'preheating',
            charged: false,
            roastEnded: false,
            bbpTimer: '2:10',
            bbpChargeWait: true,
        });
        expect(container.querySelector('[data-testid="roast-ready"]')).toBeNull();
        expect(container.querySelector('[data-testid="roast-charge"]')).not.toBeNull();
    });

    it('첫 배치 예열은 Roast Ready를 유지한다', () => {
        renderPanel({
            phase: 'preheating',
            charged: false,
            roastEnded: false,
            bbpTimer: null,
            bbpChargeWait: false,
        });
        expect(container.querySelector('[data-testid="roast-ready"]')).not.toBeNull();
        expect(container.querySelector('[data-testid="roast-charge"]')).toBeNull();
    });

    it('#484 Drop 이후 Charge wait: Charge 표시, Time 숨김, End Roast는 abort 전용으로 비활성', () => {
        renderPanel({
            phase: 'standby',
            charged: false,
            roastEnded: false,
            bbpTimer: '1:05',
            bbpChargeWait: true,
            timeStr: '8:42',
        });
        const end = container.querySelector('[data-testid="roast-end"]');
        expect(end).not.toBeNull();
        expect((end as HTMLButtonElement).disabled).toBe(true);
        expect(container.querySelector('[data-testid="roast-charge"]')).not.toBeNull();
        expect(container.querySelector('[data-testid="return-to-charge-wait"]')).toBeNull();
        expect(container.querySelector('[data-testid="roast-time"]')).toBeNull();
        expect(container.querySelector('[data-testid="bbp-timer"]')?.textContent).toContain('1:05');
    });

    it('saved-curve review replaces Charge with return to the wait chart', () => {
        const onDismissReview = vi.fn();
        renderPanel({
            phase: 'standby',
            charged: false,
            roastEnded: false,
            bbpChargeWait: true,
            reviewing: true,
            onDismissReview,
        });
        const back = container.querySelector('[data-testid="return-to-charge-wait"]') as HTMLButtonElement;
        expect(container.querySelector('[data-testid="roast-charge"]')).toBeNull();
        expect(back.textContent).toContain('return');
        act(() => back.click());
        expect(onDismissReview).toHaveBeenCalledOnce();
    });

    it('saved-curve review adds Yellow and does not drop', () => {
        const onMarkEvent = vi.fn();
        const onAddEvent = vi.fn();
        const onHandleDrop = vi.fn();
        renderPanel({
            phase: 'standby',
            charged: false,
            roastEnded: false,
            bbpChargeWait: true,
            reviewing: true,
            onMarkEvent,
            onAddEvent,
            logEditOptions: { unit: 'C', livePoints: [], maxTimeSec: 600, onEditEntry: vi.fn() },
            onHandleDrop,
        });
        const button = (label: string) =>
            [...container.querySelectorAll('button')].find((item) =>
                (item.textContent ?? '').includes(label),
            ) as HTMLButtonElement;
        const yellow = button('Yellow');
        expect(yellow.disabled).toBe(false);
        act(() => yellow.click());
        const time = container.querySelector<HTMLInputElement>('input[name="time"]');
        expect(time).not.toBeNull();
        act(() => {
            Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(time, '2:00');
            time?.dispatchEvent(new Event('input', { bubbles: true }));
        });
        act(() =>
            container.querySelector('form')?.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })),
        );
        expect(onAddEvent).toHaveBeenCalledWith('Yellow', 120, undefined);
        expect(onMarkEvent).not.toHaveBeenCalled();
        const drop = button('Mark Drop');
        expect(drop.disabled).toBe(true);
        act(() => drop.click());
        expect(onHandleDrop).not.toHaveBeenCalled();
    });

    it.each(['Aroma'])('adds %s to a snapshot without calling live marking', (event) => {
        const previous = getRoastSettings().eventButtons;
        const onAddEvent = vi.fn();
        const onMarkEvent = vi.fn();
        try {
            updateRoastSettings({
                eventButtons: { ...previous, custom: [{ id: 'aroma', name: 'Aroma', enabled: true }] },
            });
            renderPanel({
                reviewing: true,
                phase: 'standby',
                logEntries: [{ id: 'fc', event: 'FC Start', time: '1:00', timeSec: 60, temp: '', note: '' }],
                onAddEvent,
                onMarkEvent,
                logEditOptions: { unit: 'C', livePoints: [], maxTimeSec: 600, onEditEntry: vi.fn() },
            });
            const button = [...container.querySelectorAll('button')].find((item) => item.textContent?.includes(event));
            expect(button?.disabled).toBe(false);
            act(() => button?.click());
            const time = container.querySelector<HTMLInputElement>('input[name="time"]');
            act(() => {
                Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(time, '2:00');
                time?.dispatchEvent(new Event('input', { bubbles: true }));
            });
            act(() => time?.closest('form')?.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })));
            expect(onAddEvent).toHaveBeenCalledWith(event, 120, undefined);
            expect(onMarkEvent).not.toHaveBeenCalled();
        } finally {
            updateRoastSettings({ eventButtons: previous });
        }
    });

    it('saved-curve review deletes phase marks, notes, and custom marks but protects End', () => {
        renderPanel({
            reviewing: true,
            phase: 'standby',
            roastLogDisplayEntries: [
                { id: 'c', time: '0:00', event: 'Charge', temp: '', note: '' },
                { id: 'tp', time: '0:30', event: 'TP', temp: '', note: '' },
                { id: 'y', time: '1:00', event: 'Yellow', temp: '', note: '' },
                { id: 'n', time: '2:00', event: 'Note', temp: '', note: 'hi' },
                { id: 's', time: '3:00', event: '시바', temp: '', note: '' },
                { id: 'e', time: '4:00', event: 'End', temp: '', note: '' },
                { id: 'd', time: '5:00', event: 'Drop', temp: '', note: '' },
            ],
        });
        const side = container.querySelector('[data-testid="roast-side-panel"]') as HTMLElement;
        expect((side.querySelector('[aria-label="Delete tp"]') as HTMLButtonElement).disabled).toBe(true);
        expect(side.querySelector('[aria-label="Delete yellow"]')).not.toBeNull();
        expect(side.querySelector('[aria-label="Delete note"]')).not.toBeNull();
        expect(side.querySelector('[aria-label="Delete 시바"]')).not.toBeNull();
        expect(side.querySelector('[aria-label="Delete end"]')).toBeNull();
        expect(side.querySelector('[aria-label="Delete charge"]')).toBeNull();
        expect(side.querySelector('[aria-label="Delete drop"]')).toBeNull();
    });

    it('disables End Roast while reviewing a completed snapshot', () => {
        const onEndRoast = vi.fn();
        renderPanel({ reviewing: true, roastEnded: true, onEndRoast });
        const end = container.querySelector<HTMLButtonElement>('[data-testid="roast-end"]');
        expect(end?.disabled).toBe(true);
        act(() => end?.click());
        expect(onEndRoast).not.toHaveBeenCalled();
    });

    it('saved-curve review leaves an existing Yellow disabled without deleting it', () => {
        const onMarkEvent = vi.fn();
        renderPanel({
            reviewing: true,
            phase: 'standby',
            bbpChargeWait: true,
            logEntries: [{ id: 'y', time: '1:00', event: 'Yellow', temp: '', note: '' }],
            onMarkEvent,
            onAddEvent: vi.fn(),
            logEditOptions: { unit: 'C', livePoints: [], maxTimeSec: 600, onEditEntry: vi.fn() },
        });
        const yellow = [...container.querySelectorAll('button')].find((item) =>
            (item.textContent ?? '').includes('Yellow'),
        ) as HTMLButtonElement;
        expect(yellow.disabled).toBe(true);
        act(() => yellow.click());
        expect(onMarkEvent).not.toHaveBeenCalled();
    });
    it('opens a separate chronological log and ignores Escape and restores focus on collapse without losing the note draft', () => {
        const onRemoveLogEntry = vi.fn();
        const entries: LogEntry[] = [
            { id: 'charge', time: '0:00', event: 'Charge', temp: '180°C', note: '' },
            { id: 'note', time: '1:00', event: 'Note', temp: '190°C', note: 'aroma' },
        ];
        renderPanel({ roastLogDisplayEntries: entries, noteInput: 'draft', onRemoveLogEntry });
        const sidePanel = container.querySelector('[data-testid="roast-side-panel"]') as HTMLDivElement;
        const trigger = sidePanel.querySelector('[aria-label="expand"]') as HTMLButtonElement;
        const noteInput = sidePanel.querySelector('textarea');
        expect(noteInput?.compareDocumentPosition(trigger)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
        expect(sidePanel.textContent).toContain('aroma');
        act(() => trigger.click());
        const log = container.querySelector('[data-testid="roast-log-panel"]') as HTMLElement;
        expect(log.parentElement).toBe(sidePanel.parentElement);
        expect(sidePanel.textContent).not.toContain('aroma');
        expect(trigger.getAttribute('aria-controls')).toBe(log.id);
        expect(sidePanel.querySelector('[aria-label="expand"]')).toBeNull();
        expect(sidePanel.textContent).not.toContain('title');
        expect((log.textContent ?? '').indexOf('0:00')).toBeLessThan((log.textContent ?? '').indexOf('aroma'));
        expect(document.activeElement).toBe(log.querySelector('button'));
        expect(sidePanel.querySelector('textarea')).toBe(noteInput);
        expect(noteInput?.value).toBe('draft');
        act(() => (log.querySelector('[aria-label="Delete note"]') as HTMLButtonElement).click());
        expect(onRemoveLogEntry).toHaveBeenCalledWith('note');
        act(() => log.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })));
        expect(container.querySelector('[data-testid="roast-log-panel"]')).toBe(log);
        act(() => (log.querySelector('button') as HTMLButtonElement).click());
        expect(container.querySelector('[data-testid="roast-log-panel"]')).toBeNull();
        const restoredTrigger = sidePanel.querySelector('[aria-label="expand"]') as HTMLButtonElement;
        expect(document.activeElement).toBe(restoredTrigger);
        expect(restoredTrigger.getAttribute('aria-expanded')).toBe('false');
        expect(sidePanel.textContent).toContain('aroma');
        expect(noteInput?.value).toBe('draft');
        act(() => restoredTrigger.click());
        act(() => (container.querySelector('[data-testid="roast-log-panel"] button') as HTMLButtonElement).click());
        expect(document.activeElement).toBe(sidePanel.querySelector('[aria-label="expand"]'));
        expect(container.querySelector('[data-testid="roast-log-panel"]')).toBeNull();
    });
    it('keeps expanded and collapsed log choices across remounts', () => {
        renderPanel();
        act(() => (container.querySelector('[aria-label="expand"]') as HTMLButtonElement).click());
        act(() => root.render(null));
        renderPanel();
        expect(container.querySelector('[data-testid="roast-log-panel"]')).not.toBeNull();
        act(() => (container.querySelector('[data-testid="roast-log-panel"] button') as HTMLButtonElement).click());
        act(() => root.render(null));
        renderPanel();
        expect(container.querySelector('[data-testid="roast-log-panel"]')).toBeNull();
        expect(container.querySelector('[aria-label="expand"]')?.getAttribute('aria-expanded')).toBe('false');
    });
});
