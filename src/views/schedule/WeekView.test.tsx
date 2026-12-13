// @vitest-environment jsdom
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { WeekView } from './WeekView';

vi.mock('@entities/plan', () => ({
    useWeekSummary: () => ({
        data: [{ date: '2026-12-16', batches: [{ id: 'batch', bean_name: 'Bourbon', target_roasted_kg: 2 }] }],
    }),
}));
vi.mock('@shared/i18n', () => ({ getDateFnsLocale: () => undefined }));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

it('exposes all seven days with date, selection and batch descriptions and supports keyboard and pointer selection', () => {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);
    const onSelectDay = vi.fn();
    const render = (selectedDate: Date) =>
        act(() => root.render(createElement(WeekView, { selectedDate, userId: 'owner', onSelectDay })));
    try {
        render(new Date(2026, 11, 16));
        const days = [...host.querySelectorAll<HTMLElement>('[role="button"]')];
        expect(days).toHaveLength(7);
        expect(days.every((day) => day.tabIndex === 0)).toBe(true);
        expect(days[2].getAttribute('aria-label')).toBe('Wednesday, December 16th, 2026');
        expect(days[2].getAttribute('aria-pressed')).toBe('true');
        const description = document.getElementById(days[2].getAttribute('aria-describedby') ?? '');
        expect(description?.textContent).toContain('Bourbon');
        days[0].focus();
        expect(document.activeElement).toBe(days[0]);
        for (const [index, key] of [
            [0, 'Enter'],
            [1, ' '],
        ] as const) {
            const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true });
            act(() => days[index].dispatchEvent(event));
            expect(event.defaultPrevented).toBe(true);
            expect(onSelectDay).toHaveBeenLastCalledWith(new Date(2026, 11, 14 + index));
        }
        act(() => days[3].dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })));
        expect(onSelectDay).toHaveBeenCalledTimes(2);
        act(() => days[3].click());
        expect(onSelectDay).toHaveBeenLastCalledWith(new Date(2026, 11, 17));
        render(new Date(2026, 11, 17));
        expect(days[2].getAttribute('aria-pressed')).toBe('false');
        expect(days[3].getAttribute('aria-pressed')).toBe('true');
    } finally {
        act(() => root.unmount());
        host.remove();
    }
});
