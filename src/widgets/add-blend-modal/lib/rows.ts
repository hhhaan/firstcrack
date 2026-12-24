import type { BlendWithComponents } from '@entities/blend';

export type BlendRow = {
    key: string;
    bean_id: string;
    ratio_pct: number;
    /** The user typed this ratio. Untyped rows split whatever is left of 100. */
    typed: boolean;
};

export const rowTotal = (rows: readonly BlendRow[]): number => rows.reduce((sum, row) => sum + row.ratio_pct, 0);

const newRow = (): BlendRow => ({ key: crypto.randomUUID(), bean_id: '', ratio_pct: 0, typed: false });

const share = (rows: BlendRow[]): BlendRow[] => {
    const free = rows.filter((row) => !row.typed).length;
    const left = Math.max(0, 100 - rowTotal(rows.filter((row) => row.typed)));
    let nth = 0;
    return rows.map((row) => {
        if (row.typed) return row;
        const ratio = Math.floor(left / free) + (nth < left % free ? 1 : 0);
        nth += 1;
        return { ...row, ratio_pct: ratio };
    });
};

export const initialRows = (blend: BlendWithComponents | null): BlendRow[] =>
    blend
        ? blend.blend_components.map((c) => ({
              key: c.id,
              bean_id: c.bean_id,
              ratio_pct: Number(c.ratio_pct),
              typed: true,
          }))
        : share([newRow(), newRow()]);

export const typeRatio = (rows: BlendRow[], index: number, text: string): BlendRow[] =>
    share(rows.map((row, i) => (i === index ? { ...row, ratio_pct: Number(text), typed: text !== '' } : row)));

/** A finished blend has nothing left for a new row, so all rows share again. */
export const addRow = (rows: BlendRow[]): BlendRow[] => {
    const full = rows.every((row) => row.typed) && rowTotal(rows) === 100;
    return share([...(full ? rows.map((row) => ({ ...row, typed: false })) : rows), newRow()]);
};

export const removeRow = (rows: BlendRow[], index: number): BlendRow[] => {
    const rest = rows.filter((_, i) => i !== index);
    const allTyped = rest.every((row) => row.typed);
    return share(rest.map((row, i) => (allTyped && i === rest.length - 1 ? { ...row, typed: false } : row)));
};
