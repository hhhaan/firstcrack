import { PACKAGING_CHECKLIST_KEYS, type PackagingRunInput } from '@entities/packaging-run';
import { z } from 'zod';

const MAX_UNITS = 100_000;
/** Whole number at or above zero, kept as the input string. Blank counts as zero. */
const count = z.string().refine((v) => /^\d*$/.test(v.trim()) && Number(v) <= MAX_UNITS);

export const packRunSchema = z
    .object({
        unitsPacked: count,
        unitsDefect: count,
        lossGrams: count,
        assigneeId: z.string(),
        lots: z.array(z.string()),
        checklist: z.array(z.enum(PACKAGING_CHECKLIST_KEYS)),
        note: z.string().trim().max(500),
    })
    .refine((v) => Number(v.unitsPacked) + Number(v.unitsDefect) + Number(v.lossGrams) > 0);

export type PackRunForm = z.infer<typeof packRunSchema>;

export const packRunDefaults = (units: number): PackRunForm => ({
    unitsPacked: units > 0 ? String(units) : '',
    unitsDefect: '',
    lossGrams: '',
    assigneeId: '',
    lots: [],
    checklist: [],
    note: '',
});

export const toPackRunInput = (productId: string, v: PackRunForm): PackagingRunInput => ({
    product_id: productId,
    units_packed: Number(v.unitsPacked),
    units_defect: Number(v.unitsDefect),
    loss_grams: Number(v.lossGrams),
    source_session_ids: v.lots,
    checklist: v.checklist,
    assignee_id: v.assigneeId || null,
    note: v.note,
});
