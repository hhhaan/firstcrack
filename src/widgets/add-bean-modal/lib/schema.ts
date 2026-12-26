import { groupDecimal } from '@shared/lib/format';
import type { Bean } from '@shared/types/database.types';
import { z } from 'zod';

export const buildBeanFormSchema = (t: (key: string) => string) =>
    z.object({
        name: z.string().trim().min(1, t('addBeanModal.form.nameRequired')).max(200),
        origin: z.string().trim().max(100),
        region: z.string().trim().max(100),
        farm: z.string().trim().max(100),
        process: z.string().trim().max(100),
        variety: z.string().trim().max(100),
        altitude: z.string().max(10),
        /** Kilograms bought. Only asked for a new bean. */
        stock: z.string().max(20),
        costPerKg: z.string().max(20),
        purchasedOn: z.date(),
        vendor: z.string().trim().max(100),
        tastingNotes: z.string().trim().max(1000),
    });

export type BeanForm = z.infer<ReturnType<typeof buildBeanFormSchema>>;

export const beanFormValues = (bean: Bean | null): BeanForm => ({
    name: bean?.name ?? '',
    origin: bean?.origin ?? '',
    region: bean?.region ?? '',
    farm: bean?.farm ?? '',
    process: bean?.process ?? '',
    variety: bean?.variety ?? '',
    altitude: bean?.altitude_masl?.toString() ?? '',
    stock: '',
    costPerKg: bean?.cost_per_kg == null ? '' : groupDecimal(bean.cost_per_kg.toString()),
    purchasedOn: new Date(),
    vendor: bean?.vendor ?? '',
    tastingNotes: bean?.tasting_notes ?? '',
});
