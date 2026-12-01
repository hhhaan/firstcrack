// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { describe, expect, it, vi } from 'vitest';
import { useBulkFulfillOrders } from './useOrderStatusMutation';

const fulfill = vi.hoisted(() => vi.fn());
vi.mock('@entities/order', () => ({ orderApi: { fulfill, cancel: vi.fn() } }));
vi.mock('@entities/organization', () => ({
    useActiveWorkspace: () => ({ workspaceOwnerId: 'owner', isWorkspaceReady: true }),
}));

Reflect.set(globalThis, 'IS_REACT_ACT_ENVIRONMENT', true);

describe('useBulkFulfillOrders', () => {
    it('keeps going after a failed order and rethrows the first error', async () => {
        const boom = new Error('order_has_unmapped_lines');
        fulfill.mockImplementation(async (id: string) => {
            if (id === 'b') throw boom;
        });
        let mutation!: ReturnType<typeof useBulkFulfillOrders>;
        function Probe() {
            mutation = useBulkFulfillOrders();
            return null;
        }
        const root = createRoot(document.createElement('div'));
        act(() => root.render(createElement(QueryClientProvider, { client: new QueryClient() }, createElement(Probe))));

        await expect(mutation.mutateAsync(['a', 'b', 'c'])).rejects.toBe(boom);
        expect(fulfill.mock.calls.map(([id]) => id)).toEqual(['a', 'b', 'c']);
        act(() => root.unmount());
    });
});
