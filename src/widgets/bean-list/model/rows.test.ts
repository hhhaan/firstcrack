import type { StockSummary } from '@entities/bean-stock-event';
import type { Bean } from '@shared/types/database.types';
import { describe, expect, it } from 'vitest';
import { buildBeanRow, nextBeanSort, sortBeanRows } from './rows';

const now = Date.parse('2026-12-23T00:00:00Z');
const bean = (id: string, created_at = '2026-01-01T00:00:00Z') => ({ id, name: id, created_at }) as Bean;
const grams = (currentGrams: number) => ({ currentGrams }) as StockSummary;

const stock = {
    negative: grams(-2_400),
    soon: grams(9_600),
    later: grams(30_000),
    empty: grams(0),
    fresh: grams(5_000),
    idle: grams(3_000),
};
const usage = { negative: 31_200, soon: 42_800, later: 11_300 };
const build = (b: Bean) => buildBeanRow(b, { stock, assets: {}, usage, now });
const rows = [
    bean('idle'),
    bean('later'),
    bean('fresh', '2026-12-20T00:00:00Z'),
    bean('unloaded'),
    bean('empty'),
    bean('soon'),
    bean('negative'),
].map(build);

describe('bean rows', () => {
    it('describes how long each bean lasts', () => {
        expect(Object.fromEntries(rows.map((r) => [r.bean.id, r.outlook]))).toEqual({
            negative: 'negative',
            soon: 'days',
            later: 'days',
            empty: 'empty',
            fresh: 'new',
            idle: 'idle',
            unloaded: 'unknown',
        });
        expect(rows.find((r) => r.bean.id === 'soon')?.daysLeft).toBe(6);
    });

    it('does not call a bean unused while usage is still loading', () => {
        expect(buildBeanRow(bean('idle'), { stock, assets: {}, usage: undefined, now }).outlook).toBe('unknown');
    });

    it('puts the most urgent bean first', () => {
        const ids = sortBeanRows(rows, { key: 'depletion', desc: false }).map((r) => r.bean.id);
        expect(ids).toEqual(['negative', 'soon', 'later', 'empty', 'fresh', 'idle', 'unloaded']);
    });

    it('starts number columns from the largest and flips on the second press', () => {
        const first = nextBeanSort({ key: 'depletion', desc: false }, 'stock');
        expect(first).toEqual({ key: 'stock', desc: true });
        expect(nextBeanSort(first, 'stock')).toEqual({ key: 'stock', desc: false });
        expect(sortBeanRows(rows, first)[0].bean.id).toBe('later');
    });
});
