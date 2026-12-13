// @vitest-environment jsdom
import { inventoryQueryRoots, orderKeys } from '@shared/lib/query-keys';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { describe, expect, it, vi } from 'vitest';
import { blendApi } from './api';
import { useUpdateBlend } from './queries';

vi.mock('./api', () => ({
    blendApi: { update: vi.fn(), list: vi.fn(), create: vi.fn(), delete: vi.fn(), restore: vi.fn() },
}));

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe('blend mutation invalidation', () => {
    it('update refreshes roasting requirements and bean stock summaries (ratio feeds both)', async () => {
        vi.mocked(blendApi.update).mockResolvedValue(undefined as never);
        const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
        const spy = vi.spyOn(qc, 'invalidateQueries');
        let mutate!: (vars: Parameters<ReturnType<typeof useUpdateBlend>['mutateAsync']>[0]) => Promise<unknown>;
        const Probe = () => {
            mutate = useUpdateBlend('user-1').mutateAsync;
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
            await mutate({ id: 'b1', fields: {} as never, components: [] });
        });
        act(() => root.unmount());

        const keys = spy.mock.calls.map((c) => (c[0] as { queryKey?: readonly unknown[] })?.queryKey);
        expect(keys).toContainEqual(orderKeys.requirements('user-1'));
        expect(keys).toContainEqual(inventoryQueryRoots.beanStockSummaries);
        expect(keys).toContainEqual(inventoryQueryRoots.beanStockSummary);
    });
});
