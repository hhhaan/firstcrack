import { isSplitNeeded } from '@shared/lib/production-batches';
import { z } from 'zod';
import type { PlanDraftGroup } from './build-plan-draft';

const groupShape = z.object({
    include: z.boolean(),
    beanId: z.string(),
    roastProfileId: z.string().nullable(),
    roastedNeededGrams: z.number(),
    yieldRatio: z.number().gt(0).lte(1),
    batchCount: z.coerce.number().int().min(1).max(100),
    batchSizeKg: z.coerce.number().gt(0).lte(1000),
    greenLot: z.string().trim().max(120),
});

export type ProductionPlanForm = {
    date: string;
    groups: z.infer<typeof groupShape>[];
};

export const buildProductionPlanSchema = (t: (key: string) => string) =>
    z
        .object({
            date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, t('orders.productionPlan.errDate')),
            groups: z.array(groupShape),
        })
        .superRefine((form, ctx) => {
            if (!form.groups.some((g) => g.include)) {
                ctx.addIssue({ code: 'custom', path: ['groups'], message: t('orders.productionPlan.errNone') });
            }
            form.groups.forEach((g, idx) => {
                if (g.include && !isSplitNeeded(g, g.yieldRatio, g.roastedNeededGrams)) {
                    ctx.addIssue({
                        code: 'custom',
                        path: ['groups', idx, 'batchCount'],
                        message: t('orders.productionPlan.errTooMany'),
                    });
                }
            });
        });

export const toFormGroups = (draft: PlanDraftGroup[]): ProductionPlanForm['groups'] =>
    draft.map((g) => ({
        include: true,
        beanId: g.beanId,
        roastProfileId: g.roastProfileId,
        roastedNeededGrams: g.roastedNeededGrams,
        yieldRatio: g.yieldRatio,
        batchCount: g.batchCount,
        batchSizeKg: g.batchSizeKg,
        greenLot: '',
    }));
