// @vitest-environment jsdom
import { isOptimisticId } from '@shared/lib/optimistic-id';
import type { Bean } from '@shared/types/database.types';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { describe, expect, it, vi } from 'vitest';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const api = vi.hoisted(() => ({ create: vi.fn(), delete: vi.fn(), update: vi.fn() }));
vi.mock('./api', () => ({ beanApi: api }));

import { beanKeys, useCreateBean, useDeleteBean, useUpdateBean } from './queries';

const mountHook = async <T,>(qc: QueryClient, use: () => T): Promise<{ current: T }> => {
    const ref = {} as { current: T };
    function Probe() {
        ref.current = use();
        return null;
    }
    await act(async () => {
        createRoot(document.createElement('div')).render(
            <QueryClientProvider client={qc}>
                <Probe />
            </QueryClientProvider>,
        );
    });
    return ref;
};

const CLIENT_ID = '33333333-3333-4333-8333-333333333333';

describe('useCreateBean with a client-chosen id', () => {
    it('keeps the row optimistic until the server answers, then swaps in the saved row', async () => {
        let resolve: (bean: Bean) => void = () => {};
        api.create.mockReturnValueOnce(new Promise<Bean>((r) => (resolve = r)));
        const qc = new QueryClient();
        qc.setQueryData<Bean[]>(beanKeys.all('owner'), []);
        const hook = await mountHook(qc, () => useCreateBean('owner'));

        await act(async () => hook.current.mutate({ id: CLIENT_ID, user_id: 'owner', name: 'Kenya' }));
        const pending = qc.getQueryData<Bean[]>(beanKeys.all('owner')) ?? [];
        expect(pending).toHaveLength(1);
        expect(isOptimisticId(pending[0]?.id)).toBe(true);

        await act(async () => resolve({ id: CLIENT_ID, name: 'Kenya' } as Bean));
        expect(qc.getQueryData<Bean[]>(beanKeys.all('owner'))?.map((b) => b.id)).toEqual([CLIENT_ID]);
    });
});

describe('useDeleteBean', () => {
    const cached = [{ id: CLIENT_ID, name: 'Kenya', archived_at: null }] as Bean[];

    it('keeps an archived bean cached with archived_at set, so past records still find its name', async () => {
        api.delete.mockResolvedValueOnce('archived');
        const qc = new QueryClient();
        qc.setQueryData(beanKeys.all('owner'), cached);
        const hook = await mountHook(qc, () => useDeleteBean('owner'));

        await act(async () => hook.current.mutateAsync(CLIENT_ID));
        const [row] = qc.getQueryData<Bean[]>(beanKeys.all('owner')) ?? [];
        expect(row?.id).toBe(CLIENT_ID);
        expect(row?.archived_at).toEqual(expect.any(String));
    });

    it('drops a deleted bean from the cache', async () => {
        api.delete.mockResolvedValueOnce('deleted');
        const qc = new QueryClient();
        qc.setQueryData(beanKeys.all('owner'), cached);
        const hook = await mountHook(qc, () => useDeleteBean('owner'));

        await act(async () => hook.current.mutateAsync(CLIENT_ID));
        expect(qc.getQueryData<Bean[]>(beanKeys.all('owner'))).toEqual([]);
    });

    it('restores the row when the server refuses', async () => {
        api.delete.mockRejectedValueOnce(new Error('bean_in_active_blend'));
        const qc = new QueryClient();
        qc.setQueryData(beanKeys.all('owner'), cached);
        const hook = await mountHook(qc, () => useDeleteBean('owner'));

        await act(async () => hook.current.mutateAsync(CLIENT_ID).catch(() => {}));
        expect(qc.getQueryData<Bean[]>(beanKeys.all('owner'))).toEqual(cached);
    });
});

describe('useUpdateBean', () => {
    it('marks saved roasts stale, since they join the bean name and origin', async () => {
        api.update.mockResolvedValueOnce({ id: 'b1', name: 'Kenya AA' } as Bean);
        const qc = new QueryClient();
        qc.setQueryData<Bean[]>(beanKeys.all('owner'), [{ id: 'b1', name: 'Kenya' } as Bean]);
        qc.setQueryData(['roast_sessions', 'owner', 'paginated'], { data: [], total: 0 });
        const hook = await mountHook(qc, () => useUpdateBean('owner'));

        await act(async () => {
            await hook.current.mutateAsync({ id: 'b1', name: 'Kenya AA' });
        });

        expect(qc.getQueryState(['roast_sessions', 'owner', 'paginated'])?.isInvalidated).toBe(true);
    });
});
