// @vitest-environment jsdom
import { beanStockEventApi, type StockSummary, stockEventKeys } from '@entities/bean-stock-event';
import type { BlendWithComponents } from '@entities/blend';
import type { PlanBatchWithProgress } from '@shared/types/database.types';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { addDays, format } from 'date-fns';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AddBatchModal } from './AddBatchModal';
import type { BatchFormHeader } from './BatchFormHeader';
import type { BatchQuantityFields } from './BatchQuantityFields';
import type { BatchSourceFields } from './BatchSourceFields';
import type { BatchStockPanel } from './BatchStockPanel';
import type { BatchTypeTabs } from './BatchTypeTabs';

const state = vi.hoisted(() => ({
    ownerId: 'owner',
    componentCount: 1,
    beans: [{ id: 'bean-0', name: 'Bean' }] as { id: string; name: string }[],
    source: undefined as Parameters<typeof BatchSourceFields>[0] | undefined,
    panel: undefined as Parameters<typeof BatchStockPanel>[0] | undefined,
    tabs: undefined as Parameters<typeof BatchTypeTabs>[0] | undefined,
    quantity: undefined as Parameters<typeof BatchQuantityFields>[0] | undefined,
    header: undefined as Parameters<typeof BatchFormHeader>[0] | undefined,
}));

vi.mock('@entities/bean-stock-event/api', () => ({
    beanStockEventApi: { getStockSummariesByUser: vi.fn(), getStockSummary: vi.fn() },
}));
vi.mock('@entities/bean/queries', () => ({ useBeans: () => ({ data: state.beans }) }));
vi.mock('@entities/blend', () => ({
    useBlends: () => ({
        data: [
            {
                id: 'blend',
                name: 'Blend',
                blend_components: Array.from({ length: state.componentCount }, (_, i) => ({
                    bean_id: `bean-${i}`,
                    ratio_pct: 100 / state.componentCount,
                    beans: { name: `Bean ${i}` },
                })),
            } as BlendWithComponents,
        ],
    }),
}));
vi.mock('@entities/organization', () => ({ useActiveWorkspace: () => ({ workspaceOwnerId: state.ownerId }) }));
vi.mock('@entities/machine', () => ({
    useMachines: () => ({ machines: [] }),
    useVisibleMachines: () => [],
}));
vi.mock('@entities/profile', () => ({ useProfile: () => ({}) }));
vi.mock('@entities/roast-profile/queries', () => ({ useRoastProfiles: () => ({ data: [] }) }));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('./BatchSourceFields', () => ({
    BatchSourceFields: (props: Parameters<typeof BatchSourceFields>[0]) => {
        state.source = props;
        return null;
    },
}));
vi.mock('./BatchStockPanel', () => ({
    BatchStockPanel: (props: Parameters<typeof BatchStockPanel>[0]) => {
        state.panel = props;
        return null;
    },
}));
vi.mock('./BatchTypeTabs', () => ({
    BatchTypeTabs: (props: Parameters<typeof BatchTypeTabs>[0]) => {
        state.tabs = props;
        return null;
    },
}));
vi.mock('./BatchQuantityFields', () => ({
    BatchQuantityFields: (props: Parameters<typeof BatchQuantityFields>[0]) => {
        state.quantity = props;
        return null;
    },
}));
vi.mock('./BatchFormHeader', () => ({
    BatchFormHeader: (props: Parameters<typeof BatchFormHeader>[0]) => {
        state.header = props;
        return null;
    },
}));

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const summary = (effectiveGrams: number): StockSummary => ({
    currentGrams: effectiveGrams,
    availableGrams: effectiveGrams,
    reservedGrams: 0,
    effectiveGrams,
});

describe('AddBatchModal shared stock query', () => {
    let qc: QueryClient;
    let root: ReturnType<typeof createRoot>;
    const flush = async () =>
        act(async () => {
            await new Promise((resolve) => setTimeout(resolve, 10));
        });
    const render = async () => {
        await act(async () =>
            root.render(
                <QueryClientProvider client={qc}>
                    <AddBatchModal open onClose={() => {}} />
                </QueryClientProvider>,
            ),
        );
        await flush();
    };
    beforeEach(() => {
        state.ownerId = 'owner';
        state.beans = [{ id: 'bean-0', name: 'Bean' }];
        state.source = undefined;
        state.panel = undefined;
        qc = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
        root = createRoot(document.createElement('div'));
        vi.mocked(beanStockEventApi.getStockSummary).mockReset();
        vi.mocked(beanStockEventApi.getStockSummariesByUser)
            .mockReset()
            .mockResolvedValue({ 'bean-0': summary(1000) });
    });
    afterEach(() => {
        act(() => root.unmount());
        qc.clear();
    });

    it('omits optimistic beans from the lot picker and ignores opt_ selection', async () => {
        const OPT = 'opt_11111111-1111-4111-8111-111111111111';
        state.beans = [
            { id: OPT, name: 'Pending lot' },
            { id: 'bean-0', name: 'Bean' },
        ];
        await render();
        expect(state.source?.beanItems.map((b) => b.id)).toEqual(['bean-0']);
        act(() => state.source?.onBeanSelect('bean-0'));
        expect(state.source?.beanId).toBe('bean-0');
        act(() => state.source?.onBeanSelect(OPT));
        expect(state.source?.beanId).toBe('bean-0');
    });

    it('shows the missing source only after save is clicked', async () => {
        const onSave = vi.fn();
        await act(async () =>
            root.render(
                <QueryClientProvider client={qc}>
                    <AddBatchModal open onClose={() => {}} onSave={onSave} />
                </QueryClientProvider>,
            ),
        );
        await flush();
        act(() => {
            state.header?.onDateChange(new Date(2026, 9, 15));
            state.header?.onMachineSelect('machine-1');
            state.quantity?.onTargetRoastedChange('1');
        });
        const submit = [...document.querySelectorAll('button')].find(
            (button) => button.textContent === 'addBatchModal.addBatch',
        );
        expect(submit?.disabled).toBe(false);
        expect(state.source?.sourceInvalid).toBe(false);

        act(() => submit?.click());
        expect(state.source?.sourceInvalid).toBe(true);
        expect(onSave).not.toHaveBeenCalled();

        act(() => state.source?.onBeanSelect('bean-0'));
        expect(state.source?.sourceInvalid).toBe(false);
        act(() => state.tabs?.onBatchTypeChange('Pre-roast Blend'));
        expect(submit?.disabled).toBe(false);
        expect(state.source?.sourceInvalid).toBe(true);
        act(() => state.source?.onBlendSelect('blend'));
        expect(state.source?.sourceInvalid).toBe(false);
        act(() => state.tabs?.onBatchTypeChange('Post-roast Blend'));
        expect(state.source?.sourceInvalid).toBe(false);
        act(() => state.source?.onBlendSelect(null));
        expect(submit?.disabled).toBe(false);
        expect(state.source?.sourceInvalid).toBe(true);
    });

    it.each([1, 3, 10])(
        'uses one summary query for %i blend components and Single Origin selections',
        async (count) => {
            state.componentCount = count;
            await render();
            act(() => {
                state.source?.onBeanSelect('bean-0');
                state.quantity?.onTargetRoastedChange('1');
            });
            expect(state.source?.stockSummaryEffectiveGrams).toBe(1000);
            act(() => {
                state.source?.onBlendSelect('blend');
                state.tabs?.onBatchTypeChange('Pre-roast Blend');
            });
            expect(state.source?.stockChecks.blendShortages).toHaveLength(count);
            expect(state.source?.stockChecks.blendShortages[0].isShort).toBe(true);
            expect(state.source?.stockChecks.blendShortages.slice(1).every((s) => !s.isShort)).toBe(true);
            act(() => state.tabs?.onBatchTypeChange('Post-roast Blend'));
            expect(state.source?.stockChecks.blendShortages).toHaveLength(count);
            expect(beanStockEventApi.getStockSummariesByUser).toHaveBeenCalledTimes(1);
            expect(beanStockEventApi.getStockSummary).not.toHaveBeenCalled();
        },
    );

    it('does not confirm zero stock or shortage while loading, on failure, or for missing beans', async () => {
        vi.mocked(beanStockEventApi.getStockSummariesByUser).mockImplementation(() => new Promise(() => {}));
        await render();
        act(() => {
            state.source?.onBeanSelect('bean-0');
            state.quantity?.onTargetRoastedChange('1');
        });
        expect(state.source?.stockSummaryEffectiveGrams).toBeUndefined();
        expect(state.source?.stockChecks.isShortage).toBe(false);
        expect(state.panel?.selectedBean).toBeUndefined();
        await act(async () => {
            qc.setQueryData(stockEventKeys.summariesByUser('owner'), {});
        });
        await flush();
        expect(state.source?.stockSummaryEffectiveGrams).toBeUndefined();
        expect(state.source?.stockChecks.isShortage).toBe(false);
        expect(state.panel?.selectedBean).toBeUndefined();
        vi.mocked(beanStockEventApi.getStockSummariesByUser).mockRejectedValue(new Error('unavailable'));
        await act(async () => {
            await qc.invalidateQueries({ queryKey: stockEventKeys.summariesRoot });
        });
        await flush();
        expect(qc.getQueryState(stockEventKeys.summariesByUser('owner'))?.status).toBe('error');
        expect(state.source?.stockSummaryEffectiveGrams).toBeUndefined();
        expect(state.source?.stockChecks.isShortage).toBe(false);
        expect(state.panel?.selectedBean).toBeUndefined();
    });

    it('updates selections after stock invalidation and isolates workspace caches', async () => {
        await render();
        act(() => state.source?.onBeanSelect('bean-0'));
        vi.mocked(beanStockEventApi.getStockSummariesByUser).mockResolvedValue({ 'bean-0': summary(2000) });
        await act(async () => {
            await qc.invalidateQueries({ queryKey: stockEventKeys.summariesRoot });
        });
        await flush();
        expect(state.source?.stockSummaryEffectiveGrams).toBe(2000);
        state.ownerId = 'other';
        vi.mocked(beanStockEventApi.getStockSummariesByUser).mockResolvedValue({});
        await render();
        expect(state.source?.stockSummaryEffectiveGrams).toBeUndefined();
        expect(state.panel?.selectedBean).toBeUndefined();
        expect(state.source?.stockChecks.isShortage).toBe(false);
        expect(qc.getQueryData(stockEventKeys.summariesByUser('owner'))).toEqual({ 'bean-0': summary(2000) });
        expect(qc.getQueryData(stockEventKeys.summariesByUser('other'))).toEqual({});
        expect(beanStockEventApi.getStockSummariesByUser).toHaveBeenLastCalledWith('other');
        expect(beanStockEventApi.getStockSummary).not.toHaveBeenCalled();
    });

    describe('editing a pending batch', () => {
        // 10 kg on hand, this batch reserves 8 kg (2 × 4 kg) → the server reports 2 kg effective.
        const pendingBatch = (over: Partial<PlanBatchWithProgress> = {}): PlanBatchWithProgress =>
            ({
                id: '0b6f2f5e-8a51-4c1b-9d43-2a7c5e1f3d90',
                plan_id: 'plan-1',
                bean_id: 'bean-0',
                blend_id: null,
                batch_type: 'Single Origin',
                status: 'pending',
                exception_type: null,
                scheduled_date: format(addDays(new Date(), 1), 'yyyy-MM-dd'),
                target_roasted_kg: 6.56,
                batch_size_kg: 4,
                yield_pct: 0.82,
                batch_count: 2,
                completed_sessions: 0,
                machine_id: null,
                roast_profile_id: null,
                rrule: null,
                notes: null,
                ...over,
            }) as PlanBatchWithProgress;
        const reserved = (effectiveGrams: number): StockSummary => ({
            currentGrams: 10000,
            availableGrams: 10000,
            reservedGrams: 10000 - effectiveGrams,
            effectiveGrams,
            horizonDays: 28,
        });
        const renderEdit = async (editingBatch: PlanBatchWithProgress | null) => {
            await act(async () =>
                root.render(
                    <QueryClientProvider client={qc}>
                        <AddBatchModal open onClose={() => {}} editingBatch={editingBatch} />
                    </QueryClientProvider>,
                ),
            );
            await flush();
        };

        it("does not count the batch's own reservation twice when nothing changed", async () => {
            vi.mocked(beanStockEventApi.getStockSummariesByUser).mockResolvedValue({ 'bean-0': reserved(2000) });
            await renderEdit(pendingBatch());
            expect(state.panel?.greenNeeded).toBe(8);
            expect(state.panel?.effectiveStockKg).toBe(10);
            expect(state.panel?.stockSufficient).toBe(true);
            expect(state.source?.stockChecks.isShortage).toBe(false);
        });

        it('still flags a shortage when the edit needs more than is on hand', async () => {
            vi.mocked(beanStockEventApi.getStockSummariesByUser).mockResolvedValue({ 'bean-0': reserved(2000) });
            await renderEdit(pendingBatch());
            act(() => state.quantity?.onTargetRoastedChange('9.84'));
            expect(state.panel?.greenNeeded).toBe(12);
            expect(state.panel?.effectiveStockKg).toBe(10);
            expect(state.panel?.stockSufficient).toBe(false);
            expect(state.source?.stockChecks.isShortage).toBe(true);
            expect(state.source?.stockSummaryEffectiveGrams).toBe(10000);
            expect(state.source?.plannedGrams).toBe(12000);
        });

        it("does not add the old bean's reservation to a newly chosen bean", async () => {
            state.beans = [
                { id: 'bean-0', name: 'Bean' },
                { id: 'bean-1', name: 'Other' },
            ];
            vi.mocked(beanStockEventApi.getStockSummariesByUser).mockResolvedValue({
                'bean-0': reserved(2000),
                'bean-1': { ...summary(3000), horizonDays: 28 },
            });
            await renderEdit(pendingBatch());
            act(() => state.source?.onBeanSelect('bean-1'));
            expect(state.panel?.effectiveStockKg).toBe(3);
            expect(state.panel?.stockSufficient).toBe(false);
        });

        it('adds nothing back for a batch beyond the reservation horizon', async () => {
            vi.mocked(beanStockEventApi.getStockSummariesByUser).mockResolvedValue({ 'bean-0': reserved(2000) });
            await renderEdit(pendingBatch({ scheduled_date: format(addDays(new Date(), 40), 'yyyy-MM-dd') }));
            expect(state.panel?.effectiveStockKg).toBe(2);
            expect(state.panel?.stockSufficient).toBe(false);
        });

        it('leaves create mode unchanged', async () => {
            vi.mocked(beanStockEventApi.getStockSummariesByUser).mockResolvedValue({ 'bean-0': reserved(2000) });
            await renderEdit(null);
            act(() => {
                state.source?.onBeanSelect('bean-0');
                state.quantity?.onTargetRoastedChange('6.56');
            });
            expect(state.panel?.effectiveStockKg).toBe(2);
            expect(state.panel?.stockSufficient).toBe(false);
        });
    });
});
