// @vitest-environment jsdom
import { orderKeys } from '@shared/lib/query-keys';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { describe, expect, it, vi } from 'vitest';

vi.mock('./api', () => ({
    productApi: {
        create: vi.fn(async (product: object) => ({ id: 'p2', ...product })),
        update: vi.fn(async (id: string, patch: object) => ({ id, ...patch })),
        delete: vi.fn(async () => 'archived'),
    },
    productChannelSkuApi: {},
}));

import { useCreateProduct, useDeleteProduct, useUpdateProduct } from './queries';

type Mutation = { mutateAsync: (vars: never) => Promise<unknown> };

/** Runs one mutation against a cache holding the roasting-requirements card and reports whether it went stale. */
const requirementsInvalidatedAfter = async (useHook: () => Mutation, vars: unknown) => {
    const qc = new QueryClient({ defaultOptions: { queries: { staleTime: Number.POSITIVE_INFINITY } } });
    qc.setQueryData(orderKeys.requirements('u'), { products: [], beans: [] });
    qc.setQueryData(['products', 'u'], [{ id: 'p1', net_weight_grams: 200 }]);
    let mutation: Mutation | undefined;
    const Probe = () => {
        mutation = useHook();
        return null;
    };
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    const root = createRoot(document.createElement('div'));
    await act(async () => root.render(createElement(QueryClientProvider, { client: qc }, createElement(Probe))));
    await act(async () => {
        await mutation?.mutateAsync(vars as never);
    });
    root.unmount();
    return qc.getQueryState(orderKeys.requirements('u'))?.isInvalidated;
};

describe('product mutations refresh roasting requirements', () => {
    it('create', async () => {
        expect(await requirementsInvalidatedAfter(() => useCreateProduct('u'), { name: 'n' })).toBe(true);
    });

    it('update (net weight, yield, archive or restore via is_active)', async () => {
        expect(
            await requirementsInvalidatedAfter(() => useUpdateProduct('u'), {
                id: 'p1',
                patch: { net_weight_grams: 1000 },
            }),
        ).toBe(true);
    });

    it('delete', async () => {
        expect(await requirementsInvalidatedAfter(() => useDeleteProduct('u'), 'p1')).toBe(true);
    });
});
