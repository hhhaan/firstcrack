// @vitest-environment jsdom
import type { Bean } from '@shared/types/database.types';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BeanDetail } from './BeanDetail';

const stock = vi.hoisted(() => ({ count: 6 }));

vi.mock('react-i18next', () => ({
    useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'en' } }),
}));
vi.mock('@entities/bean-stock-event', () => ({
    runningBalances: (events: unknown[]) => events.map(() => 0),
    useBeanStockEvents: () => ({
        data: Array.from({ length: stock.count }, (_, i) => ({
            id: `event-${i}`,
            delta_grams: i === 0 ? 1000 : -100,
            event_type: i === 0 ? 'purchase' : 'roast',
            note: `history-${i}`,
            created_at: '2026-12-13T00:00:00Z',
        })),
    }),
}));
vi.mock('@entities/blend', () => ({
    useBlendNamesUsingBean: () => ({ data: [], isFetching: false, isError: false }),
}));

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
const render = (id = 'bean-1') => {
    const bean = { id, name: id } as Bean;
    act(() =>
        root.render(
            createElement(BeanDetail, {
                key: id,
                row: { bean: bean, currentGrams: null, daysLeft: null, outlook: 'unknown', asset: null },
                summary: { currentGrams: 1000, reservedGrams: 0, availableGrams: 1000, effectiveGrams: 1000 },
                usedGrams: 0,
                hidden: false,
                onToggleHidden: vi.fn(),
                onEdit: vi.fn(),
                onStartRoast: vi.fn(),
                onDelete: vi.fn(),
                onRestore: vi.fn(),
                onClose: vi.fn(),
            }),
        ),
    );
};
const toggle = () =>
    [...host.querySelectorAll('button')].find((b) => b.textContent?.startsWith('beanDetail.stockHistory.')) ?? null;
const visibleHistory = () => [...host.querySelectorAll('tr')].map((row) => row.title);

beforeEach(() => {
    stock.count = 6;
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
});
afterEach(() => {
    act(() => root.unmount());
    host.remove();
});

describe('BeanDetail stock history', () => {
    it('shows four recent entries, expands to all, and collapses again', () => {
        render();
        expect(visibleHistory()).toEqual(['history-0', 'history-1', 'history-2', 'history-3']);
        expect(toggle()?.getAttribute('aria-expanded')).toBe('false');

        act(() => toggle()?.click());
        expect(visibleHistory()).toHaveLength(6);
        expect(toggle()?.getAttribute('aria-expanded')).toBe('true');

        act(() => toggle()?.click());
        expect(visibleHistory()).toHaveLength(4);
    });

    it('resets expansion when switching beans, including switching back', () => {
        render();
        act(() => toggle()?.click());
        expect(visibleHistory()).toHaveLength(6);
        render('bean-2');
        expect(visibleHistory()).toHaveLength(4);
        expect(toggle()?.getAttribute('aria-expanded')).toBe('false');
        render('bean-1');
        expect(visibleHistory()).toHaveLength(4);
    });

    it.each([0, 4])('hides the toggle for %i events', (count) => {
        stock.count = count;
        render();
        expect(toggle()).toBeNull();
        expect(visibleHistory()).toHaveLength(count);
    });
});
