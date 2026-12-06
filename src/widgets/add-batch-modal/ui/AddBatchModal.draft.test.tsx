// @vitest-environment jsdom
import type { PlanBatchWithProgress } from '@shared/types/database.types';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AddBatchModal } from './AddBatchModal';
import type { BatchFormHeader } from './BatchFormHeader';
import type { BatchQuantityFields } from './BatchQuantityFields';

const state = vi.hoisted(() => ({
    machines: [] as { id: string; name: string }[],
    header: undefined as Parameters<typeof BatchFormHeader>[0] | undefined,
    quantity: undefined as Parameters<typeof BatchQuantityFields>[0] | undefined,
}));

vi.mock('@entities/bean/queries', () => ({ useBeans: () => ({ data: [] }) }));
vi.mock('@entities/bean-stock-event', () => ({ useBeanStockSummaries: () => ({ data: {} }) }));
vi.mock('@entities/blend', () => ({ useBlends: () => ({ data: [] }) }));
vi.mock('@entities/organization', () => ({ useActiveWorkspace: () => ({ workspaceOwnerId: 'owner' }) }));
vi.mock('@entities/machine', () => ({ useVisibleMachines: () => state.machines }));
vi.mock('@entities/profile', () => ({ useProfile: () => ({}) }));
vi.mock('@entities/roast-profile/queries', () => ({ useRoastProfiles: () => ({ data: [] }) }));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('./BatchFormHeader', () => ({
    BatchFormHeader: (props: Parameters<typeof BatchFormHeader>[0]) => {
        state.header = props;
        return null;
    },
}));
vi.mock('./BatchQuantityFields', () => ({
    BatchQuantityFields: (props: Parameters<typeof BatchQuantityFields>[0]) => {
        state.quantity = props;
        return null;
    },
}));
vi.mock('./BatchSourceFields', () => ({ BatchSourceFields: () => null }));
vi.mock('./BatchStockPanel', () => ({ BatchStockPanel: () => null }));
vi.mock('./BatchTypeTabs', () => ({ BatchTypeTabs: () => null }));

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const batch = (id: string, targetKg: number) =>
    ({
        id,
        scheduled_date: '2026-08-20',
        machine_id: 'machine-1',
        batch_type: 'Single Origin',
        target_roasted_kg: targetKg,
        batch_size_kg: 5,
        yield_pct: 0.82,
        rrule: null,
    }) as unknown as PlanBatchWithProgress;

describe('AddBatchModal draft lifecycle', () => {
    let root: ReturnType<typeof createRoot>;
    let qc: QueryClient;
    const render = (props: { open?: boolean; editingBatch?: PlanBatchWithProgress; currentDateKey?: string } = {}) =>
        act(async () =>
            root.render(
                <QueryClientProvider client={qc}>
                    <AddBatchModal open onClose={() => {}} currentDateKey="2026-08-30" {...props} />
                </QueryClientProvider>,
            ),
        );

    beforeEach(() => {
        state.machines = [];
        state.header = undefined;
        state.quantity = undefined;
        qc = new QueryClient();
        root = createRoot(document.createElement('div'));
    });
    afterEach(() => {
        act(() => root.unmount());
        qc.clear();
    });

    it('fills a late default machine without losing the draft, and starts fresh when reopened', async () => {
        await render();
        expect(state.header?.machineId).toBe('');
        act(() => state.quantity?.onTargetRoastedChange('12'));

        state.machines = [{ id: 'machine-1', name: 'Roaster' }];
        await render();
        expect(state.header?.machineId).toBe('machine-1');
        expect(state.quantity?.targetRoasted).toBe('12');

        await render({ open: false });
        await render();
        expect(state.quantity?.targetRoasted).toBe('');
        expect(state.header?.machineId).toBe('machine-1');
    });

    it('keeps the draft when the same batch refetches, and restarts for another batch or day', async () => {
        await render({ editingBatch: batch('batch-1', 4) });
        expect(state.quantity?.targetRoasted).toBe('4');
        act(() => state.quantity?.onTargetRoastedChange('9'));

        await render({ editingBatch: batch('batch-1', 4) });
        expect(state.quantity?.targetRoasted).toBe('9');

        await render({ editingBatch: batch('batch-2', 6) });
        expect(state.quantity?.targetRoasted).toBe('6');

        await render({ currentDateKey: '2026-09-01' });
        expect(state.quantity?.targetRoasted).toBe('');
    });
});
