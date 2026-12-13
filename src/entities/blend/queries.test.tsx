// @vitest-environment jsdom
import { inventoryQueryRoots, orderKeys } from '@shared/lib/query-keys';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { describe, expect, it, vi } from 'vitest';

const compute = vi.hoisted(() => vi.fn(async () => {}));
vi.mock('@shared/lib/inventory-alerts', () => ({ inventoryAlertsApi: { compute } }));
vi.mock('./api', () => ({
    blendApi: {
        update: vi.fn(async () => {}),
        delete: vi.fn(async () => {}),
        restore: vi.fn(async () => {}),
    },
}));

import { useDeleteBlend, useRestoreBlend, useUpdateBlend } from './queries';

type Mutation = { mutateAsync: (vars: never) => Promise<unknown> };

const keys = {
    requirements: orderKeys.requirements('u'),
    summaries: [...inventoryQueryRoots.beanStockSummaries, 'u'],
    summary: [...inventoryQueryRoots.beanStockSummary, 'b1'],
    alerts: [...inventoryQueryRoots.inventoryAlerts, 'u'],
};

/** Runs one mutation against a cache holding every read a blend's composition feeds and reports which went stale. */
const staleAfter = async (useHook: () => Mutation, vars: unknown) => {
    compute.mockClear();
    const qc = new QueryClient({ defaultOptions: { queries: { staleTime: Number.POSITIVE_INFINITY } } });
    for (const key of Object.values(keys)) qc.setQueryData(key, {});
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
    // The alert recompute settles after the mutation and invalidates alerts when it does.
    await act(() => new Promise((resolve) => setTimeout(resolve, 0)));
    root.unmount();
    return {
        alerts: qc.getQueryState(keys.alerts)?.isInvalidated,
        requirements: qc.getQueryState(keys.requirements)?.isInvalidated,
        summaries: qc.getQueryState(keys.summaries)?.isInvalidated,
        summary: qc.getQueryState(keys.summary)?.isInvalidated,
        recomputed: compute.mock.calls.length,
    };
};

const expected = { alerts: true, requirements: true, summaries: true, summary: true, recomputed: 1 };

describe('blend mutations refresh requirements, bean reservations and alerts', () => {
    it('update (composition ratios)', async () => {
        const vars = { id: 'bl', fields: { name: 'x' }, components: [{ bean_id: 'b1', ratio_pct: 70 }] };
        expect(await staleAfter(() => useUpdateBlend('u'), vars)).toEqual(expected);
    });

    it('delete', async () => {
        expect(await staleAfter(() => useDeleteBlend('u'), 'bl')).toEqual(expected);
    });

    it('restore', async () => {
        expect(await staleAfter(() => useRestoreBlend('u'), 'bl')).toEqual(expected);
    });
});
