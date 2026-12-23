// @vitest-environment jsdom
import { useNavigationStore } from '@shared/store/navigation';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useScheduleNav } from './useScheduleNav';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock('@shared/i18n', () => ({
    getDateFnsLocale: () => undefined,
    i18n: { t: (key: string) => (key === 'schedule.monthFormat' ? 'yyyy-MM' : 'yyyy-MM-dd') },
}));

let nav: ReturnType<typeof useScheduleNav>;
let host: HTMLDivElement;
let root: Root;
const Harness = ({ onNav }: { onNav: (value: ReturnType<typeof useScheduleNav>) => void }) => {
    onNav(useScheduleNav());
    return null;
};
const keepNav = (value: ReturnType<typeof useScheduleNav>) => {
    nav = value;
};

beforeEach(() => {
    useNavigationStore.setState(useNavigationStore.getInitialState(), true);
    host = document.createElement('div');
    root = createRoot(host);
});

afterEach(() => {
    act(() => root.unmount());
    vi.useRealTimers();
});

it.each(['day', 'week', 'month'] as const)(
    'keeps %s and date across Settings, navigation and a roast roundtrip',
    async (view) => {
        await act(async () => root.render(createElement(Harness, { onNav: keepNav })));
        const date = new Date(2026, 10, 15);
        act(() => {
            nav.handleSelectDay(date);
            nav.setView(view);
        });
        act(() => nav.handleNav(1));
        const remembered = nav.selectedDate;
        expect(remembered).not.toEqual(date);
        const expected =
            view === 'day' ? new Date(2026, 10, 16) : view === 'week' ? new Date(2026, 10, 22) : new Date(2026, 11, 15);
        expect(remembered).toEqual(expected);

        for (const destination of ['settings', 'dashboard', 'roast'] as const) {
            await act(async () => root.render(null));
            useNavigationStore.getState().showView(destination);
            useNavigationStore.getState().showView('schedule');
            await act(async () => root.render(createElement(Harness, { onNav: keepNav })));
            expect(nav.view).toBe(view);
            expect(nav.selectedDate).toEqual(remembered);
        }
    },
);

it('selects today on the first visit even if the app started the day before, and after reset', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 11, 15, 12));
    await act(async () => root.render(createElement(Harness, { onNav: keepNav })));
    expect(nav.selectedDate).toEqual(new Date());
    act(() => {
        nav.handleSelectDay(new Date(2026, 0, 1));
        nav.setView('month');
    });
    vi.setSystemTime(new Date(2026, 11, 16, 12));
    act(() => useNavigationStore.getState().resetScreenState());
    expect(nav.view).toBe('day');
    expect(nav.selectedDate).toEqual(new Date());
});

it('selects a day from the calendar and Today preserves the view', async () => {
    await act(async () => root.render(createElement(Harness, { onNav: keepNav })));
    act(() => nav.setView('month'));
    const date = new Date(2026, 3, 8);
    act(() => nav.handleSelectDay(date));
    expect(nav.view).toBe('day');
    expect(nav.selectedDate).toEqual(date);
    act(() => nav.setView('week'));
    act(() => nav.goToday());
    expect(nav.view).toBe('week');
    expect(nav.isTodaySelected).toBe(true);
});
