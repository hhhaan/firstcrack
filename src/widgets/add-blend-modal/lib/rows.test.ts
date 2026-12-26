import { describe, expect, it } from 'vitest';
import { addRow, type BlendRow, initialRows, removeRow, typeRatio } from './rows';

const ratios = (rows: BlendRow[]) => rows.map((row) => row.ratio_pct);

describe('blend rows', () => {
    it('gives untyped rows what the typed ones leave', () => {
        const start = initialRows(null);
        expect(ratios(start)).toEqual([50, 50]);
        const typed = typeRatio(start, 0, '60');
        expect(ratios(typed)).toEqual([60, 40]);
        expect(ratios(addRow(typed))).toEqual([60, 20, 20]);
        expect(ratios(typeRatio(typed, 0, ''))).toEqual([50, 50]);
    });

    it('keeps typed ratios as they are, even past 100', () => {
        const rows = typeRatio(typeRatio(typeRatio(addRow(initialRows(null)), 0, '60'), 1, '30'), 2, '20');
        expect(ratios(rows)).toEqual([60, 30, 20]);
    });

    it('splits 100 without a remainder lost', () => {
        expect(ratios(addRow(initialRows(null)))).toEqual([34, 33, 33]);
    });

    it('hands a removed share to the last row when all were typed', () => {
        const rows = typeRatio(typeRatio(typeRatio(addRow(initialRows(null)), 0, '60'), 1, '30'), 2, '10');
        expect(ratios(removeRow(rows, 1))).toEqual([60, 40]);
    });

    it('shares again when a row joins a finished blend', () => {
        const done = typeRatio(typeRatio(initialRows(null), 0, '70'), 1, '30');
        expect(ratios(addRow(done))).toEqual([34, 33, 33]);
    });
});
