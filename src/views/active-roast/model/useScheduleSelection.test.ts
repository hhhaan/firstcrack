// @vitest-environment jsdom
import { useRoastingStore } from '@features/active-roast/model/status';
import { useToastStore } from '@shared/store/toast';
import type { PlanBatchHandoff, PlanBatchWithProgress } from '@shared/types/database.types';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { type ScheduleSelection, useScheduleSelection } from './useScheduleSelection';

const plan = vi.hoisted(() => ({ rows: [] as unknown[], start: vi.fn() }));
vi.mock('@entities/plan', () => ({
    useDayBatches: () => ({ data: plan.rows }),
    invalidateScheduledBatchQueries: vi.fn(),
}));
vi.mock('@features/active-roast/lib/startNextFromContinue', () => ({ startSelectedContinueBatch: plan.start }));

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const row = (id: string, completed = 0) =>
    ({
        id,
        bean_id: `bean-${id}`,
        blend_id: null,
        status: 'pending',
        batch_count: 3,
        completed_sessions: completed,
    }) as unknown as PlanBatchWithProgress;
const handoff = (id: string): PlanBatchHandoff => ({
    planBatchId: id,
    planId: 'plan',
    beanId: `bean-${id}`,
    blendId: null,
    beanName: id,
    batchSizeKg: 5,
    profileId: null,
    batchCount: 3,
    completedSessions: 0,
});
const linkedId = () => useRoastingStore.getState().prepared.planBatchHandoff?.planBatchId ?? null;

describe('useScheduleSelection', () => {
    let root: Root;
    let selection: ScheduleSelection;
    const Probe = () => {
        selection = useScheduleSelection('owner', true);
        return null;
    };
    beforeEach(() => {
        plan.rows = [row('a'), row('b'), row('c', 1), row('d', 3)];
        plan.start.mockReset();
        useToastStore.setState({ toasts: [] });
        useRoastingStore.getState().reset();
        useRoastingStore.getState().prepareWorkspace('owner');
        root = createRoot(document.createElement('div'));
        act(() => root.render(createElement(QueryClientProvider, { client: new QueryClient() }, createElement(Probe))));
    });
    afterEach(() => {
        act(() => root.unmount());
        useRoastingStore.getState().reset();
        useToastStore.setState({ toasts: [] });
    });

    it('lists started batches first and leaves out finished ones', () => {
        expect(selection.batches.map((batch) => batch.id)).toEqual(['c', 'a', 'b']);
    });

    it('links the chosen batch and reports a failure of the current request', async () => {
        plan.start.mockResolvedValueOnce(handoff('a'));
        await selection.onChoose(row('a'));
        expect(linkedId()).toBe('a');
        plan.start.mockRejectedValueOnce(new Error('gone'));
        await selection.onChoose(row('b'));
        expect(linkedId()).toBe('a');
        expect(useToastStore.getState().toasts).toHaveLength(1);
    });

    it('ignores the failure of a request that a newer pick replaced', async () => {
        let fail: (error: Error) => void = () => {};
        plan.start.mockReturnValueOnce(
            new Promise((_, reject) => {
                fail = reject;
            }),
        );
        const stale = selection.onChoose(row('a'));
        plan.start.mockResolvedValueOnce(handoff('b'));
        await selection.onChoose(row('b'));
        fail(new Error('gone'));
        await stale;
        expect(linkedId()).toBe('b');
        expect(useToastStore.getState().toasts).toHaveLength(0);
    });

    it.each([
        ['a Charge', () => useRoastingStore.getState().startCharge(undefined, 'owner')],
        ['a bean pick', () => useRoastingStore.getState().prepareBean('other', 'Other')],
        ['a target pick', () => useRoastingStore.getState().commitProfile('profile', null, 'owner')],
    ])('does not link a batch after %s during the request', async (_, interrupt) => {
        let finish: (value: PlanBatchHandoff) => void = () => {};
        plan.start.mockReturnValueOnce(
            new Promise((resolve) => {
                finish = resolve;
            }),
        );
        const pending = selection.onChoose(row('a'));
        interrupt();
        finish(handoff('a'));
        await pending;
        expect(linkedId()).toBeNull();
    });

    it('still links the batch when defaults load or clear during the request', async () => {
        useRoastingStore.getState().initializeBean('stale-bean');
        let finish: (value: PlanBatchHandoff) => void = () => {};
        plan.start.mockReturnValueOnce(
            new Promise((resolve) => {
                finish = resolve;
            }),
        );
        const pending = selection.onChoose(row('a'));
        useRoastingStore.getState().initializeProfile('default-profile');
        useRoastingStore.getState().invalidatePreparedBean('stale-bean');
        finish(handoff('a'));
        await pending;
        expect(linkedId()).toBe('a');
    });

    it('still links the batch when the target fills in its bean during the request', async () => {
        useRoastingStore.getState().commitProfile('profile', null, 'owner');
        const request = useRoastingStore.getState().prepared.profileSourceRequest;
        let finish: (value: PlanBatchHandoff) => void = () => {};
        plan.start.mockReturnValueOnce(
            new Promise((resolve) => {
                finish = resolve;
            }),
        );
        const pending = selection.onChoose(row('a'));
        useRoastingStore
            .getState()
            .applyProfileSource({ beanId: 'target-bean', blendId: null, name: 'Target bean' }, false, request);
        expect(useRoastingStore.getState().prepared.beanId).toBe('target-bean');
        finish(handoff('a'));
        await pending;
        expect(linkedId()).toBe('a');
    });
});
