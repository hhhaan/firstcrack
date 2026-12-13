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

describe('a failed bean mutation rolls back only its own row', () => {
    const deferred = () => {
        let res: (v: unknown) => void = () => {};
        let rej: (e: unknown) => void = () => {};
        const promise = new Promise((a, b) => {
            res = a;
            rej = b;
        });
        return { promise, res, rej };
    };

    it('keeps another archive that succeeded while this one was pending', async () => {
        const a = deferred();
        const b = deferred();
        api.delete.mockReturnValueOnce(a.promise).mockReturnValueOnce(b.promise);
        const qc = new QueryClient();
        qc.setQueryData(beanKeys.all('owner'), [
            { id: 'A', name: 'A', archived_at: null },
            { id: 'B', name: 'B', archived_at: null },
        ] as Bean[]);
        const hook = await mountHook(qc, () => useDeleteBean('owner'));

        await act(async () => {
            hook.current.mutate('A');
            hook.current.mutate('B');
        });
        await act(async () => b.res('archived'));
        await act(async () => a.rej(new Error('net')));

        const list = qc.getQueryData<Bean[]>(beanKeys.all('owner')) ?? [];
        expect(list.find((x) => x.id === 'A')?.archived_at).toBeNull();
        expect(list.find((x) => x.id === 'B')?.archived_at).toEqual(expect.any(String));
    });

    it('keeps another edit that succeeded while this one was pending', async () => {
        const a = deferred();
        const b = deferred();
        api.update.mockReturnValueOnce(a.promise).mockReturnValueOnce(b.promise);
        const qc = new QueryClient();
        qc.setQueryData(beanKeys.all('owner'), [
            { id: 'A', name: 'A', cost_per_kg: 1 },
            { id: 'B', name: 'B', cost_per_kg: 1 },
        ] as Bean[]);
        const hook = await mountHook(qc, () => useUpdateBean('owner'));

        await act(async () => {
            hook.current.mutate({ id: 'A', cost_per_kg: 2 });
            hook.current.mutate({ id: 'B', cost_per_kg: 9 });
        });
        await act(async () => b.res({ id: 'B', name: 'B', cost_per_kg: 9 }));
        await act(async () => a.rej(new Error('net')));

        const list = qc.getQueryData<Bean[]>(beanKeys.all('owner')) ?? [];
        expect(list.map((x) => [x.id, x.cost_per_kg])).toEqual([
            ['A', 1],
            ['B', 9],
        ]);
    });

    it('keeps another bean dropped by a hard delete that succeeded meanwhile', async () => {
        const forB = deferred();
        const forC = deferred();
        api.delete.mockReturnValueOnce(forB.promise).mockReturnValueOnce(forC.promise);
        const qc = new QueryClient();
        const start = [
            { id: 'A', name: 'A', archived_at: null },
            { id: 'B', name: 'B', archived_at: null },
            { id: 'C', name: 'C', archived_at: null },
        ] as Bean[];
        qc.setQueryData(beanKeys.all('owner'), start);
        const hook = await mountHook(qc, () => useDeleteBean('owner'));

        await act(async () => {
            hook.current.mutate('B');
            hook.current.mutate('C');
        });
        await act(async () => forC.res('deleted'));
        await act(async () => forB.rej(new Error('net')));

        expect(qc.getQueryData<Bean[]>(beanKeys.all('owner'))?.map((x) => [x.id, x.archived_at])).toEqual([
            ['A', null],
            ['B', null],
        ]);
    });

    it('does not bring back a bean that a delete removed while its edit was pending', async () => {
        const edit = deferred();
        api.update.mockReturnValueOnce(edit.promise);
        api.delete.mockResolvedValueOnce('deleted');
        const qc = new QueryClient();
        qc.setQueryData(beanKeys.all('owner'), [
            { id: 'A', name: 'A', cost_per_kg: 1 },
            { id: 'B', name: 'B', cost_per_kg: 1 },
        ] as Bean[]);
        const update = await mountHook(qc, () => useUpdateBean('owner'));
        const remove = await mountHook(qc, () => useDeleteBean('owner'));

        await act(async () => {
            update.current.mutate({ id: 'B', cost_per_kg: 9 });
            await remove.current.mutateAsync('B');
        });
        await act(async () => edit.rej(new Error('net')));

        expect(qc.getQueryData<Bean[]>(beanKeys.all('owner'))?.map((x) => x.id)).toEqual(['A']);
    });

    it('drops only its own optimistic row when a create fails', async () => {
        api.create.mockRejectedValueOnce(new Error('net'));
        api.update.mockResolvedValueOnce({ id: 'A', name: 'A', cost_per_kg: 9 } as Bean);
        const qc = new QueryClient();
        qc.setQueryData(beanKeys.all('owner'), [{ id: 'A', name: 'A', cost_per_kg: 1 }] as Bean[]);
        const create = await mountHook(qc, () => useCreateBean('owner'));
        const update = await mountHook(qc, () => useUpdateBean('owner'));

        await act(async () => {
            create.current.mutate({ user_id: 'owner', name: 'Kenya' });
            await update.current.mutateAsync({ id: 'A', cost_per_kg: 9 });
        });

        expect(qc.getQueryData<Bean[]>(beanKeys.all('owner'))?.map((x) => [x.id, x.cost_per_kg])).toEqual([['A', 9]]);
    });
});
