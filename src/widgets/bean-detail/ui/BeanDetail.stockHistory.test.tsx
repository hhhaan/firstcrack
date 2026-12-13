// @vitest-environment jsdom
import type { Bean } from '@shared/types/database.types';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BeanDetail } from './BeanDetail';

const stock = vi.hoisted(() => ({ count: 5 }));

vi.mock('react-i18next', () => ({
    useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'en' } }),
}));
vi.mock('@entities/bean-stock-event', () => ({
    useBeanStockSummary: () => ({ data: undefined }),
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
const render = (id = 'bean-1') =>
    act(() =>
        root.render(
            createElement(BeanDetail, {
                bean: { id, name: id, capacity_grams: 5000, low_stock_threshold_grams: 0 } as Bean,
                hasAny: true,
                isLoading: false,
                onEdit: vi.fn(),
                onRestock: vi.fn(),
                onStartRoast: vi.fn(),
                onDelete: vi.fn(),
                onRestore: vi.fn(),
            }),
        ),
    );
const toggle = () => host.querySelector<HTMLButtonElement>('button[aria-expanded]');
const visibleHistory = () => host.textContent?.match(/history-\d/g) ?? [];

beforeEach(() => {
    stock.count = 5;
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
});
afterEach(() => {
    act(() => root.unmount());
    host.remove();
});

describe('BeanDetail stock history', () => {
    it('shows three recent events, expands all, and collapses with an accessible toggle', () => {
        render();
        expect(visibleHistory()).toEqual(['history-0', 'history-1', 'history-2']);
        expect(toggle()?.getAttribute('aria-expanded')).toBe('false');
        expect(toggle()?.getAttribute('aria-label')).toBe('beanDetail.stockHistory.showMore');
        const controlledId = toggle()?.getAttribute('aria-controls');
        expect(document.getElementById(controlledId ?? '')?.textContent).toContain('history-0');

        act(() => toggle()?.click());
        expect(visibleHistory()).toHaveLength(5);
        expect(toggle()?.getAttribute('aria-expanded')).toBe('true');
        expect(toggle()?.getAttribute('aria-label')).toBe('beanDetail.stockHistory.showLess');

        act(() => toggle()?.click());
        expect(visibleHistory()).toHaveLength(3);
    });

    it('resets expansion when switching beans, including switching back', () => {
        render();
        act(() => toggle()?.click());
        expect(visibleHistory()).toHaveLength(5);
        render('bean-2');
        expect(visibleHistory()).toHaveLength(3);
        expect(toggle()?.getAttribute('aria-expanded')).toBe('false');
        render('bean-1');
        expect(visibleHistory()).toHaveLength(3);
    });

    it.each([0, 3])('hides the toggle for %i events', (count) => {
        stock.count = count;
        render();
        expect(toggle()).toBeNull();
        expect(visibleHistory()).toHaveLength(count);
    });
});
