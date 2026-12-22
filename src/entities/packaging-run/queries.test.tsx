// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { packagingApi } from './api';
import { useRecordPackaging } from './queries';

vi.mock('@shared/lib/supabase', () => ({ supabase: {} }));
vi.mock('@shared/lib/inventory-alerts', () => ({ inventoryAlertsApi: { compute: vi.fn().mockResolvedValue(null) } }));
(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

it('reuses the request id for a retry, renews it after success and refreshes both stocks and the need', async () => {
    const record = vi
        .spyOn(packagingApi, 'record')
        .mockRejectedValueOnce(new Error('network'))
        .mockResolvedValue(undefined);
    const qc = new QueryClient();
    const invalidate = vi.spyOn(qc, 'invalidateQueries');
    let hook!: ReturnType<typeof useRecordPackaging>;
    const Probe = () => {
        hook = useRecordPackaging('o');
        return null;
    };
    const root = createRoot(document.createElement('div'));
    await act(async () => root.render(createElement(QueryClientProvider, { client: qc }, createElement(Probe))));

    const runs = [{ product_id: 'p1', units_packed: 3 }];
    await act(async () => void (await hook.mutateAsync(runs).catch(() => null)));
    await act(async () => void (await hook.mutateAsync(runs)));
    await act(async () => void (await hook.mutateAsync(runs)));
    const ids = record.mock.calls.map((c) => c[1]);
    expect(ids[1]).toBe(ids[0]);
    expect(ids[2]).not.toBe(ids[1]);

    const keys = invalidate.mock.calls.map((c) => JSON.stringify(c[0]?.queryKey));
    for (const key of [
        ['roasted-stock', 'o'],
        ['product-stock', 'o'],
        ['roasting-requirements', 'o'],
    ]) {
        expect(keys).toContain(JSON.stringify(key));
    }
    await act(async () => root.unmount());
});
