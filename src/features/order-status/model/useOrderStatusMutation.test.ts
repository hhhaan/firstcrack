// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { describe, expect, it, vi } from 'vitest';
import { useBulkFulfillOrders } from './useOrderStatusMutation';

const fulfillMany = vi.hoisted(() => vi.fn());
vi.mock('@entities/order', () => ({ orderApi: { fulfill: vi.fn(), fulfillMany, cancel: vi.fn() } }));
vi.mock('@entities/organization', () => ({
    useActiveWorkspace: () => ({ workspaceOwnerId: 'owner', isWorkspaceReady: true }),
}));

Reflect.set(globalThis, 'IS_REACT_ACT_ENVIRONMENT', true);

describe('useBulkFulfillOrders', () => {
    it('fulfils every order in one bulk call and surfaces the first refusal', async () => {
        fulfillMany.mockResolvedValue([
            { order_id: 'a', ok: true },
            { order_id: 'b', ok: false, error: 'order_has_unmapped_lines' },
            { order_id: 'c', ok: true },
        ]);
        let mutation!: ReturnType<typeof useBulkFulfillOrders>;
        function Probe() {
            mutation = useBulkFulfillOrders();
            return null;
        }
        const root = createRoot(document.createElement('div'));
        act(() => root.render(createElement(QueryClientProvider, { client: new QueryClient() }, createElement(Probe))));

        await expect(mutation.mutateAsync(['a', 'b', 'c'])).rejects.toThrow('order_has_unmapped_lines');
        expect(fulfillMany).toHaveBeenCalledTimes(1);
        expect(fulfillMany).toHaveBeenCalledWith(['a', 'b', 'c']);
        act(() => root.unmount());
    });
});
