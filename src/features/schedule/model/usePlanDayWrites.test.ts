// @vitest-environment jsdom
import type { PlanBatchWithProgress } from '@shared/types/database.types';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { NewBatchData } from '../lib/types';
import { usePlanDayWrites } from './usePlanDayWrites';

const mocks = vi.hoisted(() => {
    const mutation = () => ({ mutateAsync: vi.fn().mockResolvedValue(undefined), mutate: vi.fn() });
    return {
        getOrCreate: vi.fn(),
        create: vi.fn(),
        move: vi.fn(),
        invalidatePlanScope: vi.fn(),
        createBatch: mutation(),
        createRecurring: mutation(),
        reorder: mutation(),
        deleteSingle: mutation(),
        deleteFromThis: mutation(),
        deleteAll: mutation(),
        updateSingle: mutation(),
        updateFromThis: mutation(),
        updateAll: mutation(),
    };
});

vi.mock('@entities/plan', () => ({
    dayPlanApi: { getOrCreate: mocks.getOrCreate },
    planBatchApi: { create: mocks.create, move: mocks.move },
    invalidatePlanScope: mocks.invalidatePlanScope,
    planKeys: { dayBatches: (userId: string, date: string) => ['plan_batches', userId, date] },
    useCreatePlanBatch: () => mocks.createBatch,
    useCreateRecurringBatches: () => mocks.createRecurring,
    useReorderPlanBatches: () => mocks.reorder,
    useDeleteSingleBatch: () => mocks.deleteSingle,
    useDeleteFromThis: () => mocks.deleteFromThis,
    useDeleteAllBatches: () => mocks.deleteAll,
    useUpdateSingleBatch: () => mocks.updateSingle,
    useUpdateFromThis: () => mocks.updateFromThis,
    useUpdateAllBatches: () => mocks.updateAll,
}));
vi.mock('@shared/lib/logger', () => ({ logger: { capture: vi.fn(), error: vi.fn() } }));

const USER = 'user-1';
const VIEWED = '2026-12-14';
const VIEWED_PLAN = 'plan-14';

const formData = (date: Date, extra: Partial<NewBatchData> = {}): NewBatchData => ({
    date,
    machineId: 'm1',
    machineName: 'M1',
    batchType: 'Single Origin',
    profileId: null,
    profileName: '',
    beanId: 'bean-1',
    blendId: null,
    beanName: 'Kenya',
    targetRoasted: 10,
    batchSize: 5,
    yieldPct: 85,
    batchCount: 3,
    greenNeeded: 12,
    greenLot: '',
    notes: '',
    recurringInterval: null,
    ...extra,
});

const batch = (extra: Partial<PlanBatchWithProgress>): PlanBatchWithProgress =>
    ({
        id: 'b1',
        plan_id: 'plan-10',
        bean_name: 'Kenya',
        recurrence_rule_id: null,
        scheduled_date: '2026-12-10',
        order_index: 1,
        ...extra,
    }) as PlanBatchWithProgress;

let cleanup = () => {};
afterEach(() => cleanup());
beforeEach(() => {
    vi.clearAllMocks();
    mocks.getOrCreate.mockImplementation(async (_user: string, date: string) => ({ id: `plan-${date.slice(8)}` }));
    mocks.create.mockResolvedValue({ id: 'new' });
    mocks.move.mockResolvedValue(undefined);
});

const render = () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    let latest!: ReturnType<typeof usePlanDayWrites>;
    const Probe = () => {
        latest = usePlanDayWrites({ userId: USER, dateKey: VIEWED, planId: VIEWED_PLAN, batches: [] });
        return null;
    };
    const root = createRoot(document.createElement('div'));
    act(() => root.render(createElement(QueryClientProvider, { client }, createElement(Probe))));
    cleanup = () => act(() => root.unmount());
    return () => latest;
};

describe('usePlanDayWrites — writes follow the batch date, not the viewed day', () => {
    it('one-off create on another date goes to that date plan, without the viewed-day optimistic insert', async () => {
        const writes = render();
        await act(() => writes().createBatch(formData(new Date(2026, 11, 20))));

        expect(mocks.getOrCreate).toHaveBeenCalledWith(USER, '2026-12-20');
        expect(mocks.create).toHaveBeenCalledWith(expect.objectContaining({ plan_id: 'plan-20' }));
        expect(mocks.createBatch.mutateAsync).not.toHaveBeenCalled();
        expect(mocks.invalidatePlanScope).toHaveBeenCalled();
    });

    it('one-off create on the viewed day uses the viewed plan id', async () => {
        const writes = render();
        await act(() => writes().createBatch(formData(new Date(2026, 11, 14))));

        expect(mocks.getOrCreate).not.toHaveBeenCalled();
        expect(mocks.create).not.toHaveBeenCalled();
        expect(mocks.createBatch.mutateAsync).toHaveBeenCalledWith(expect.objectContaining({ plan_id: VIEWED_PLAN }));
    });

    it('editing an overdue one-off to the viewed day moves it to that day plan', async () => {
        const writes = render();
        await act(() => writes().editBatch(batch({}), formData(new Date(2026, 11, 14))));

        expect(mocks.getOrCreate).toHaveBeenCalledWith(USER, '2026-12-14');
        expect(mocks.move).toHaveBeenCalledWith('b1', 'plan-14');
        expect(mocks.updateSingle.mutateAsync).toHaveBeenCalledWith(
            expect.objectContaining({ patch: expect.objectContaining({ plan_id: 'plan-14' }) }),
        );
    });

    it('editing an overdue one-off without changing its date does not move it', async () => {
        const writes = render();
        await act(() => writes().editBatch(batch({}), formData(new Date(2026, 11, 10))));

        expect(mocks.getOrCreate).not.toHaveBeenCalled();
        expect(mocks.move).not.toHaveBeenCalled();
        expect(mocks.updateSingle.mutateAsync).toHaveBeenCalledWith(
            expect.objectContaining({ patch: expect.objectContaining({ plan_id: 'plan-10' }) }),
        );
    });

    it('editing a viewed-day one-off without changing its date does not move it', async () => {
        const writes = render();
        const today = batch({ plan_id: VIEWED_PLAN, scheduled_date: VIEWED });
        await act(() => writes().editBatch(today, formData(new Date(2026, 11, 14))));

        expect(mocks.move).not.toHaveBeenCalled();
    });

    it('delete "this and later" on an overdue recurring instance starts from that instance date', async () => {
        const writes = render();
        const overdue = batch({ id: 'rule-1:2026-12-10', plan_id: '', recurrence_rule_id: 'rule-1' });
        await act(() => writes().deleteRecurring(overdue, 'from_this'));

        expect(mocks.deleteFromThis.mutateAsync).toHaveBeenCalledWith({ ruleId: 'rule-1', fromDate: '2026-12-10' });
    });
});
