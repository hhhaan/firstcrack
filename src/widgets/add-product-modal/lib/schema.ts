import type { Product } from '@entities/product';
import { PRODUCT_GRINDS } from '@shared/lib/product-grind';
import { z } from 'zod';

/**
 * Product draft. Numbers stay as the input strings and are parsed with `Number()` at submit.
 * `source` is the source select's value: `''` (no source), `bean:<id>` or `blend:<id>`.
 * The modal shows no inline errors (Save just stays disabled), so the schema carries no messages.
 */
export const productFormSchema = z.object({
    name: z.string().trim().min(1),
    sku: z.string().trim(),
    source: z.string().regex(/^((bean|blend):.+)?$/),
    profileId: z.string(),
    /** `''` = not specified. */
    grind: z.enum(['', ...PRODUCT_GRINDS]),
    packageMaterial: z.string().trim().max(80),
    netWeight: z.string().refine((v) => Number(v) > 0),
    yieldPct: z.string().refine((v) => Number(v) > 0 && Number(v) <= 100),
});

export type ProductForm = z.infer<typeof productFormSchema>;

export const productFormDefaults = (editing: Product | null | undefined): ProductForm => {
    if (!editing) {
        return {
            name: '',
            sku: '',
            source: '',
            profileId: '',
            grind: '',
            packageMaterial: '',
            netWeight: '200',
            yieldPct: '85',
        };
    }
    return {
        name: editing.name,
        sku: editing.sku ?? '',
        source: editing.bean_id ? `bean:${editing.bean_id}` : editing.blend_id ? `blend:${editing.blend_id}` : '',
        profileId: editing.roast_profile_id ?? '',
        grind: (editing.grind ?? '') as ProductForm['grind'],
        packageMaterial: editing.package_material ?? '',
        netWeight: String(editing.net_weight_grams),
        yieldPct: String(Math.round(Number(editing.yield_pct) * 100)),
    };
};

/** Form values → the product columns written on create and update. */
export const toProductPayload = (data: ProductForm) => {
    const [kind, id] = data.source.split(':');
    return {
        name: data.name,
        sku: data.sku || null,
        bean_id: kind === 'bean' ? id : null,
        blend_id: kind === 'blend' ? id : null,
        roast_profile_id: data.profileId || null,
        grind: data.grind || null,
        package_material: data.packageMaterial || null,
        net_weight_grams: Number(data.netWeight),
        yield_pct: Number(data.yieldPct) / 100,
    };
};
