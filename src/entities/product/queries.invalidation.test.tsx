// @vitest-environment jsdom
import { orderKeys } from '@shared/lib/query-keys';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { describe, expect, it, vi } from 'vitest';
import { productApi } from './api';
import { useUpdateProduct } from './queries';

vi.mock('./api', () => ({
    productApi: { update: vi.fn(), list: vi.fn(), create: vi.fn(), delete: vi.fn() },
    productChannelSkuApi: { list: vi.fn(), upsert: vi.fn(), delete: vi.fn() },
}));

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe('product mutation invalidation', () => {
    it('update refreshes roasting requirements (yield, net weight, bean and profile feed the RPC)', async () => {
        vi.mocked(productApi.update).mockResolvedValue({ id: 'p1' } as never);
        const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
        const spy = vi.spyOn(qc, 'invalidateQueries');
        let mutate!: (vars: Parameters<ReturnType<typeof useUpdateProduct>['mutateAsync']>[0]) => Promise<unknown>;
        const Probe = () => {
            mutate = useUpdateProduct('user-1').mutateAsync;
            return null;
        };
        const root = createRoot(document.createElement('div'));
        await act(async () => {
            root.render(
                <QueryClientProvider client={qc}>
                    <Probe />
                </QueryClientProvider>,
            );
        });

        await act(async () => {
            await mutate({ id: 'p1', patch: { yield_pct: 0.7 } });
        });
        act(() => root.unmount());

        const keys = spy.mock.calls.map((c) => (c[0] as { queryKey?: readonly unknown[] })?.queryKey);
        expect(keys).toContainEqual(orderKeys.requirements('user-1'));
    });
});
