import { z } from 'zod';

export const buildBeanFormSchema = (t: (key: string) => string) =>
    z.object({
        name: z.string().min(1, t('addBeanModal.form.lotNameRequired')).max(200),
        origin: z.string().max(100),
        region: z.string().max(100),
        farm: z.string().max(100),
        process: z.string().max(100),
        variety: z.string().max(100),
        altitude: z.string().max(10),
        stock: z.string().max(20),
        capacity: z.string().max(20),
        costPerKg: z.string().max(20),
        vendor: z.string().max(100),
        tastingNotes: z.string().max(1000),
    });

export type BeanForm = z.infer<ReturnType<typeof buildBeanFormSchema>>;

export const EMPTY_BEAN_FORM: BeanForm = {
    name: '',
    origin: '',
    region: '',
    farm: '',
    process: 'Washed',
    variety: '',
    altitude: '',
    stock: '',
    capacity: '5',
    costPerKg: '',
    vendor: '',
    tastingNotes: '',
};
