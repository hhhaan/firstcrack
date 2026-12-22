import type { PackagingProduct, PackagingSource } from '@entities/packaging-run';
import { describe, expect, it } from 'vitest';
import { composePackaging, formatLot } from './compose';
import { packRunDefaults, packRunSchema, toPackRunInput } from './schema';

const product = (over: Partial<PackagingProduct>): PackagingProduct => ({
    product_id: 'p1',
    name: 'Eth 200g',
    sku: null,
    bean_id: 'eth',
    blend_id: null,
    source_name: 'Ethiopia',
    net_weight_grams: 200,
    grind: null,
    package_material: null,
    ordered_units: 10,
    on_hand_units: 0,
    shortfall_units: 10,
    bulk_grams: 3000,
    orders: [{ order_id: 'o1', platform: 'cafe24', platform_order_id: 'A-1', units: 10 }],
    ...over,
});
const source = { session_id: 's1abcdefgh', bean_id: 'eth', blend_id: null, output_grams: 1 } as PackagingSource;

describe('composePackaging', () => {
    it('splits the bulk of one bean instead of promising it to every product', () => {
        const { rows, unitsReady } = composePackaging({
            products: [
                product({}),
                product({ product_id: 'p2', net_weight_grams: 500, shortfall_units: 4 }),
                product({ product_id: 'p3', bean_id: 'ken', bulk_grams: 400, shortfall_units: 1 }),
            ],
            sources: [],
            runs: [],
        });
        // 3000 g: 10 x 200 g, then 1000 g left makes 2 of the 4 x 500 g.
        expect(rows.map((r) => r.readyUnits)).toEqual([10, 2, 1]);
        expect(rows.map((r) => r.waitingFor)).toEqual([null, 'roast', null]);
        expect(unitsReady).toBe(13);
    });

    it('packs nothing from negative bulk and asks for blending on a blend product', () => {
        const { rows } = composePackaging({
            products: [
                product({ bulk_grams: -500 }),
                product({ product_id: 'b', bean_id: null, blend_id: 'house', bulk_grams: 0 }),
            ],
            sources: [source],
            runs: [],
        });
        expect(rows.map((r) => [r.readyUnits, r.waitingFor, r.lots.length])).toEqual([
            [0, 'roast', 1],
            [0, 'blend', 0],
        ]);
    });

    it('derives status from stock on hand and never calls non-coffee goods ready', () => {
        const { rows } = composePackaging({
            products: [
                product({ on_hand_units: 10, shortfall_units: 0 }),
                product({ on_hand_units: 3, shortfall_units: 7 }),
                product({ bean_id: null, bulk_grams: null }),
            ],
            sources: [],
            runs: [],
        });
        expect(rows.map((r) => r.status)).toEqual(['covered', 'partial', 'pending']);
        expect(rows[2]).toMatchObject({ readyUnits: 0, waitingFor: null });
    });

    it('groups the same lines by order', () => {
        const { orders } = composePackaging({
            products: [product({}), product({ product_id: 'p2', name: 'Eth 500g' })],
            sources: [],
            runs: [],
        });
        expect(orders).toHaveLength(1);
        expect(orders[0]?.items.map((i) => i.name)).toEqual(['Eth 200g', 'Eth 500g']);
    });

    it('names a lot by title, then batch number, then id', () => {
        const lot = { ...source, roasted_at: null, total_batch_number: 12, batch_name: ' Morning ' };
        expect(formatLot(lot)).toBe('Morning');
        expect(formatLot({ ...lot, batch_name: null })).toBe('PR12');
        expect(formatLot({ ...lot, batch_name: null, total_batch_number: null })).toBe('s1abcdef');
    });
});

describe('packRunSchema', () => {
    const base = packRunDefaults(5);
    it('accepts whole numbers only and refuses an empty completion', () => {
        expect(packRunSchema.safeParse(base).success).toBe(true);
        for (const unitsPacked of ['-1', '1.5', 'x', '100001', '', '0']) {
            expect(packRunSchema.safeParse({ ...base, unitsPacked }).success).toBe(false);
        }
        expect(packRunSchema.safeParse({ ...base, unitsPacked: '', lossGrams: '30' }).success).toBe(true);
    });

    it('sends blanks as zero', () => {
        expect(toPackRunInput('p1', base)).toMatchObject({
            units_packed: 5,
            units_defect: 0,
            loss_grams: 0,
            assignee_id: null,
        });
    });
});
