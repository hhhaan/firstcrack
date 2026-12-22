// @vitest-environment jsdom
import { orderKeys, roastedStockKeys, roastSessionQueryRoot } from '@shared/lib/query-keys';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import { roastQcApi } from './api';
import { useRecordRoastQc } from './queries';

vi.mock('@shared/lib/inventory-alerts', () => ({
    inventoryAlertsApi: { compute: vi.fn().mockResolvedValue(undefined) },
}));

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const mount = () => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
    const invalidate = vi.spyOn(qc, 'invalidateQueries');
    const hook: { current: ReturnType<typeof useRecordRoastQc> | null } = { current: null };
    const Probe = () => {
        hook.current = useRecordRoastQc('owner');
        return null;
    };
    act(() =>
        createRoot(document.createElement('div')).render(
            createElement(QueryClientProvider, { client: qc }, createElement(Probe)),
        ),
    );
    const keys = () => invalidate.mock.calls.map((c) => (c[0] as { queryKey?: readonly unknown[] }).queryKey);
    return { hook, keys };
};

afterEach(() => vi.restoreAllMocks());

it('replays a failed write with the same event id, and starts fresh after a confirmed one', async () => {
    const record = vi
        .spyOn(roastQcApi, 'record')
        .mockRejectedValueOnce(new Error('network'))
        .mockResolvedValue({ stockAfter: null });
    const { hook, keys } = mount();
    const input = { sessionId: 's1', decision: 'fail' as const, reason: 'scorched' };

    await act(async () => {
        await hook.current?.mutateAsync(input).catch(() => undefined);
    });
    await act(async () => {
        await hook.current?.mutateAsync(input);
    });
    await act(async () => {
        await hook.current?.mutateAsync(input);
    });

    const ids = record.mock.calls.map((c) => c[0]);
    expect(ids[0]).toBe(ids[1]);
    expect(ids[2]).not.toBe(ids[1]);
    expect(keys()).toContainEqual([...roastSessionQueryRoot('owner'), 'qc']);
    expect(keys()).toContainEqual(roastedStockKeys.byUser('owner'));
    expect(keys()).toContainEqual(orderKeys.requirements('owner'));
});
