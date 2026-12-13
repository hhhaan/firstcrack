import { describe, expect, it } from 'vitest';
import { productFormDefaults, productFormSchema, toProductPayload } from './schema';

const valid = { ...productFormDefaults(null), name: 'House 200g' };
const ok = (patch: Partial<typeof valid>) => productFormSchema.safeParse({ ...valid, ...patch }).success;

describe('productFormSchema', () => {
    it('accepts the new-product defaults once a name is entered', () => {
        expect(ok({})).toBe(true);
    });

    it('rejects a whitespace-only name and trims name and SKU', () => {
        expect(ok({ name: '   ' })).toBe(false);
        const parsed = productFormSchema.parse({ ...valid, name: ' A ', sku: ' S1 ' });
        expect(parsed).toMatchObject({ name: 'A', sku: 'S1' });
    });

    it('requires a whole number of grams above zero (net_weight_grams is an integer column)', () => {
        for (const netWeight of ['', 'abc', '0', '-5', '0.5', '250.5']) expect(ok({ netWeight })).toBe(false);
        expect(ok({ netWeight: '250' })).toBe(true);
    });

    it('requires yield in (0, 100]', () => {
        for (const yieldPct of ['', '0', '101']) expect(ok({ yieldPct })).toBe(false);
        for (const yieldPct of ['100', '85.5']) expect(ok({ yieldPct })).toBe(true);
    });

    it('saves the stored yield unchanged when an unrelated field is edited', () => {
        for (const yieldPct of [0.825, 0.85, 0.855, 0.07, 1]) {
            const editing = { name: 'P', sku: null, bean_id: 'b1', blend_id: null, roast_profile_id: null } as const;
            const form = productFormDefaults({ ...editing, net_weight_grams: 250, yield_pct: yieldPct } as never);
            const saved = toProductPayload(productFormSchema.parse({ ...form, name: 'P renamed' }));
            expect(saved.yield_pct).toBe(yieldPct);
        }
    });

    it('maps the source value to bean_id / blend_id', () => {
        const parse = (source: string) => toProductPayload(productFormSchema.parse({ ...valid, source }));
        expect(parse('')).toMatchObject({ bean_id: null, blend_id: null, sku: null, roast_profile_id: null });
        expect(parse('bean:b1')).toMatchObject({ bean_id: 'b1', blend_id: null });
        expect(parse('blend:x1')).toMatchObject({ bean_id: null, blend_id: 'x1', yield_pct: 0.85 });
        expect(ok({ source: 'other:1' })).toBe(false);
    });
});
