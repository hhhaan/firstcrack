// @vitest-environment jsdom
import { productKeys } from '@entities/product';
import { productStockKeys, roastedStockKeys } from '@shared/lib/query-keys';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { usePackageProduct } from './usePackageProduct';

const { getProduct, getStock, insertPackagingOp } = vi.hoisted(() => ({
    getProduct: vi.fn(),
    getStock: vi.fn(),
    insertPackagingOp: vi.fn(),
}));
vi.mock('@entities/organization', () => ({
    useActiveWorkspace: () => ({ workspaceOwnerId: 'owner', isWorkspaceReady: true }),
}));
vi.mock('@entities/product', () => ({
    productApi: { get: getProduct },
    productKeys: { all: (owner: string) => ['products', owner] },
}));
vi.mock('@entities/product-stock-event', async () => ({
    productStockEventApi: { insertPackagingOp },
    productStockKeys: (await import('@shared/lib/query-keys')).productStockKeys,
}));
vi.mock('@entities/roasted-stock-event/api', () => ({
    roastedStockEventApi: { getUserRoastedStock: getStock },
}));

Reflect.set(globalThis, 'IS_REACT_ACT_ENVIRONMENT', true);

describe('packaging shortage warnings', () => {
    let qc: QueryClient;
    let root: ReturnType<typeof createRoot>;
    let packaging: ReturnType<typeof usePackageProduct>;

    beforeEach(() => {
        vi.clearAllMocks();
        insertPackagingOp.mockResolvedValue(undefined);
        qc = new QueryClient({
            defaultOptions: { queries: { staleTime: Infinity, retry: false }, mutations: { retry: false } },
        });
        function Probe() {
            packaging = usePackageProduct();
            return null;
        }
        root = createRoot(document.createElement('div'));
        act(() =>
            root.render(
                <QueryClientProvider client={qc}>
                    <Probe />
                </QueryClientProvider>,
            ),
        );
    });

    afterEach(() => {
        act(() => root.unmount());
        qc.clear();
    });

    it.each([
        { warmProduct: true, warmStock: true, available: 1000, shortage: null },
        { warmProduct: true, warmStock: true, available: 600, shortage: null },
        { warmProduct: true, warmStock: true, available: 500, shortage: 100 },
        { warmProduct: true, warmStock: true, available: -100, shortage: 700 },
        { warmProduct: true, warmStock: true, available: null, shortage: 600 },
        { warmProduct: false, warmStock: true, available: 1000, shortage: null },
        { warmProduct: false, warmStock: true, available: 500, shortage: 100 },
        { warmProduct: true, warmStock: false, available: 1000, shortage: null },
        { warmProduct: true, warmStock: false, available: 500, shortage: 100 },
        { warmProduct: false, warmStock: false, available: 500, shortage: 100 },
    ])(
        'compares 600g against stock before this packaging: %j',
        async ({ warmProduct, warmStock, available, shortage }) => {
            const product = { id: 'product', bean_id: 'bean', blend_id: null, net_weight_grams: 200 };
            const stock = available === null ? {} : { 'bean:bean': { grams: available, hasEstimate: false } };
            getProduct.mockResolvedValue(product);
            getStock.mockResolvedValue(stock);
            if (warmProduct) qc.setQueryData(productKeys.all('owner'), [product]);
            if (warmStock) qc.setQueryData(roastedStockKeys.byUser('owner'), stock);

            let result: Awaited<ReturnType<typeof packaging.packageProduct>> | undefined;
            await act(async () => {
                result = await packaging.packageProduct({ productId: 'product', units: 3 });
            });

            expect(result).toEqual({ shortageGrams: shortage });
            expect(getProduct).toHaveBeenCalledTimes(warmProduct ? 0 : 1);
            expect(getStock).toHaveBeenCalledTimes(warmStock ? 0 : 1);
            expect(insertPackagingOp).toHaveBeenCalledWith(
                [expect.objectContaining({ product_id: 'product', delta_units: 3 })],
                [expect.objectContaining({ bean_id: 'bean', delta_grams: -600 })],
            );
            expect(qc.getQueryData(productStockKeys.byUser('owner'))).toEqual({ product: 3 });
            if (warmProduct && warmStock) {
                expect(qc.getQueryData(roastedStockKeys.byUser('owner'))).toEqual({
                    'bean:bean': { grams: (available ?? 0) - 600, hasEstimate: false },
                });
            }
        },
    );

    it('uses the blend stock source for a blend product', async () => {
        qc.setQueryData(productKeys.all('owner'), [
            { id: 'product', bean_id: null, blend_id: 'blend', net_weight_grams: 200 },
        ]);
        qc.setQueryData(roastedStockKeys.byUser('owner'), { 'blend:blend': { grams: 1000, hasEstimate: true } });
        await act(async () => {
            await expect(packaging.packageProduct({ productId: 'product', units: 3 })).resolves.toEqual({
                shortageGrams: null,
            });
        });
        expect(insertPackagingOp.mock.calls[0][1]).toEqual([
            expect.objectContaining({ bean_id: null, blend_id: 'blend', delta_grams: -600 }),
        ]);
        expect(qc.getQueryData(roastedStockKeys.byUser('owner'))).toEqual({
            'blend:blend': { grams: 400, hasEstimate: true },
        });
    });
});
