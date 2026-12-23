// @vitest-environment jsdom
import type { StockSummary } from '@entities/bean-stock-event';
import type { Bean } from '@shared/types/database.types';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BeanDetail } from './BeanDetail';

type Usage = { data?: string[]; isFetching: boolean; isError: boolean };

const usage = vi.hoisted(() => ({ current: { isFetching: false, isError: false } as Usage, enabled: [] as boolean[] }));
const stock = vi.hoisted(() => ({
    summary: undefined as StockSummary | undefined,
}));

vi.mock('react-i18next', () => ({
    useTranslation: () => ({
        t: (key: string, opts?: Record<string, unknown>) =>
            opts?.names ? `${key}|${opts.names}` : opts?.kg ? `${key}|${opts.kg}` : key,
        i18n: { language: 'en' },
    }),
}));

vi.mock('@entities/bean-stock-event', () => ({
    useBeanStockEvents: () => ({ data: [] }),
    runningBalances: () => [],
}));

vi.mock('@entities/blend', () => ({
    useBlendNamesUsingBean: (_beanId: string, options: { enabled: boolean }) => {
        usage.enabled.push(options.enabled);
        return usage.current;
    },
}));

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const bean = {
    id: '11111111-1111-4111-8111-111111111111',
    user_id: 'user-1',
    name: 'Yirg',
    capacity_grams: 5000,
    low_stock_threshold_grams: 0,
} as Bean;

let host: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
const onDelete = vi.fn();
const onRestore = vi.fn();

const render = (shown: Bean = bean) =>
    act(() =>
        root.render(
            createElement(BeanDetail, {
                row: { bean: shown, currentGrams: null, daysLeft: null, outlook: 'unknown', asset: null },
                summary: stock.summary,
                usedGrams: 0,
                hidden: false,
                onToggleHidden: vi.fn(),
                onEdit: vi.fn(),
                onStartRoast: vi.fn(),
                onDelete,
                onRestore,
                onClose: vi.fn(),
            }),
        ),
    );

const summaryOf = (grams: number): StockSummary => ({
    currentGrams: grams,
    reservedGrams: 0,
    availableGrams: grams,
    effectiveGrams: grams,
});

const buttonByText = (text: string) =>
    [...document.querySelectorAll('button')].find((b) => b.textContent === text) as HTMLButtonElement | undefined;

const chooseMenu = (label: string) => {
    act(() => host.querySelector<HTMLButtonElement>('button[aria-label="common.more"]')?.click());
    act(() => buttonByText(label)?.click());
};
const openDelete = () => chooseMenu('common.delete');

beforeEach(() => {
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
    onDelete.mockReset();
    onRestore.mockReset();
    usage.enabled = [];
    stock.summary = undefined;
});

afterEach(() => {
    act(() => root.unmount());
    host.remove();
});

describe('BeanDetail delete guard', () => {
    it('blocks delete and names the blends when the bean is in a blend', () => {
        usage.current = { data: ['House', 'Espresso'], isFetching: false, isError: false };
        render();
        expect(usage.enabled[usage.enabled.length - 1]).toBe(false);
        openDelete();

        expect(usage.enabled[usage.enabled.length - 1]).toBe(true);
        expect(document.body.textContent).toContain('deleteBeanModal.blockedDescription|House, Espresso');
        expect(buttonByText('deleteBeanModal.confirm')).toBeUndefined();
        act(() => buttonByText('deleteBeanModal.close')?.click());
        expect(onDelete).not.toHaveBeenCalled();
        expect(document.body.textContent).not.toContain('deleteBeanModal.blockedTitle');
    });

    it('keeps confirm disabled while the membership check is in flight', () => {
        usage.current = { data: [], isFetching: true, isError: false };
        render();
        openDelete();
        expect(buttonByText('deleteBeanModal.checking')?.disabled).toBe(true);
        expect(onDelete).not.toHaveBeenCalled();
    });

    it('shows the checking state instead of nothing when the check has no data yet', () => {
        usage.current = { isFetching: false, isError: false };
        render();
        openDelete();
        expect(buttonByText('deleteBeanModal.checking')?.disabled).toBe(true);
    });

    it('does not delete when the membership check fails', () => {
        usage.current = { isFetching: false, isError: true };
        render();
        openDelete();
        expect(document.body.textContent).toContain('deleteBeanModal.checkFailedDescription');
        expect(buttonByText('deleteBeanModal.confirm')).toBeUndefined();
    });

    it('deletes as before when the bean is in no blend', () => {
        usage.current = { data: [], isFetching: false, isError: false };
        render();
        openDelete();
        act(() => buttonByText('deleteBeanModal.confirm')?.click());
        expect(onDelete).toHaveBeenCalledWith(bean.id);
    });

    it('warns with the amount when stock is not zero, negative included, and still allows removal', () => {
        usage.current = { data: [], isFetching: false, isError: false };
        stock.summary = summaryOf(-1200);
        render();
        openDelete();
        expect(document.body.textContent).toContain('deleteBeanModal.stockWarning|−1.20');
        act(() => buttonByText('deleteBeanModal.confirm')?.click());
        expect(onDelete).toHaveBeenCalledWith(bean.id);
    });

    it('shows no stock warning at zero stock or before the stock has loaded', () => {
        usage.current = { data: [], isFetching: false, isError: false };
        render();
        openDelete();
        expect(document.body.textContent).not.toContain('deleteBeanModal.stockWarning');
        act(() => buttonByText('deleteBeanModal.cancel')?.click());
        stock.summary = summaryOf(0);
        render();
        openDelete();
        expect(document.body.textContent).not.toContain('deleteBeanModal.stockWarning');
    });

    it('offers unarchive instead of delete for an archived bean', () => {
        render({ ...bean, archived_at: '2026-11-27T00:00:00Z' });
        chooseMenu('common.delete');
        expect(buttonByText('common.delete')).toBeUndefined();
        act(() => buttonByText('catalog.unarchive')?.click());
        expect(onRestore).toHaveBeenCalledWith(bean.id);
        expect(usage.enabled.every((enabled) => !enabled)).toBe(true);
    });
});
