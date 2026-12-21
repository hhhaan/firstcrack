import type { PlanBatchWithProgress } from '@shared/types/database.types';
import { describe, expect, it } from 'vitest';
import {
    composeActual,
    composeWorkOrder,
    formatDuration,
    formatOrderRef,
    toWorkOrderProfile,
    workOrderNumber,
} from './compose';

const batch = (over: Partial<PlanBatchWithProgress>): PlanBatchWithProgress =>
    ({
        id: 'b1',
        plan_id: 'p1',
        bean_id: 'eth',
        blend_id: null,
        bean_name: 'Ethiopia',
        green_lot: 'ETH-01',
        machine_id: 'm1',
        notes: '',
        batch_type: 'Single Origin',
        batch_size_kg: 3.9,
        target_roasted_kg: 13.26,
        yield_pct: 0.85,
        batch_count: 4,
        completed_sessions: 1,
        order_index: 0,
        status: 'pending',
        exception_type: null,
        recurrence_rule_id: null,
        recurrence_group_id: null,
        rrule: null,
        scheduled_date: null,
        original_date: null,
        roast_profile_id: 'light',
        source: 'orders',
        created_at: '',
        updated_at: '',
        ...over,
    }) as PlanBatchWithProgress;

describe('composeWorkOrder', () => {
    it('lists batches in schedule order with targets, loss and linked orders', () => {
        const wo = composeWorkOrder({
            date: '2099-01-05',
            batches: [
                batch({ id: 'b2', order_index: 1, bean_name: 'Kenya', source: 'manual', machine_id: null }),
                batch({}),
            ],
            profiles: [{ id: 'light', name: 'Light', durationSeconds: 600 }],
            machineName: (id) => (id === 'm1' ? 'Giesen W6' : null),
            allocations: [
                {
                    plan_batch_id: 'b1',
                    roasted_grams: 8000,
                    order_line_id: 'l1',
                    quantity: 40,
                    title: 'Eth 200g',
                    platform: 'cafe24',
                    platform_order_id: '2099-A',
                    order_status: 'paid',
                },
                {
                    plan_batch_id: 'b1',
                    roasted_grams: 1000,
                    order_line_id: 'l2',
                    quantity: 5,
                    title: 'Eth 200g',
                    platform: 'cafe24',
                    platform_order_id: '2099-A',
                    order_status: 'paid',
                },
                {
                    plan_batch_id: 'b1',
                    roasted_grams: 500,
                    order_line_id: 'l3',
                    quantity: 3,
                    title: 'Eth 200g',
                    platform: 'cafe24',
                    platform_order_id: '2099-B',
                    order_status: 'cancelled',
                },
            ],
        });
        expect(wo.number).toBe('WO-20990105');
        expect(wo.rows.map((r) => [r.sequence, r.beanName])).toEqual([
            [1, 'Ethiopia'],
            [2, 'Kenya'],
        ]);
        const [first] = wo.rows;
        expect(first).toMatchObject({
            status: 'in-progress',
            machineName: 'Giesen W6',
            targetRoastedKg: 3.315,
            expectedLossPct: 15,
            profileName: 'Light',
            durationSeconds: 600,
            fromOrders: true,
            orders: [
                { label: '2099-A', roastedGrams: 9000, closed: false },
                { label: '2099-B', roastedGrams: 500, closed: true },
            ],
        });
        expect(wo.totals).toEqual({
            batches: 8,
            remainingBatches: 6,
            greenKg: 31.2,
            targetRoastedKg: 26.52,
            durationSeconds: 4800,
        });
    });

    it('leaves out skipped and cancelled batches and never invents a duration', () => {
        const wo = composeWorkOrder({
            date: '2099-01-05',
            batches: [
                batch({ id: 'skip', status: 'skipped' }),
                batch({ id: 'cancel', exception_type: 'cancelled' }),
                batch({ id: 'rule-1:2099-01-05', roast_profile_id: null, completed_sessions: 0 }),
            ],
            profiles: [],
            machineName: () => null,
            allocations: [],
        });
        expect(wo.rows).toHaveLength(1);
        expect(wo.rows[0]).toMatchObject({ isVirtual: true, durationSeconds: null, profileName: null });
        expect(wo.totals.durationSeconds).toBeNull();
    });
});

describe('composeActual', () => {
    const session = (over: Partial<Parameters<typeof composeActual>[0][number]>) => ({
        id: 's',
        plan_batch_id: 'b1',
        weight_grams: 4000,
        output_weight_grams: 3400 as number | null,
        roast_level: 'Medium' as string | null,
        duration_seconds: 600,
        roasted_at: null,
        ...over,
    });

    it('is empty before any roast is saved', () => {
        expect(composeActual([], 6.8, 2)).toEqual({
            sessions: 0,
            measuredSessions: 0,
            failedSessions: 0,
            unrecordedSlots: 0,
            inputKg: 0,
            outputKg: 0,
            lossPct: null,
            varianceKg: null,
        });
    });

    it('holds the gap open while a slot is unroasted or a roast is not weighed', () => {
        // 1 of 2 slots roasted: no verdict yet.
        expect(composeActual([session({})], 6.8, 2).varianceKg).toBeNull();
        // Both roasted, one not weighed: output carries the stock estimate (Medium 0.85), loss uses weighed only.
        const partly = composeActual([session({}), session({ id: 's2', output_weight_grams: null })], 6.8, 2);
        expect(partly).toMatchObject({
            sessions: 2,
            measuredSessions: 1,
            outputKg: 6.8,
            lossPct: 15,
            varianceKg: null,
        });
    });

    it('flags slots a completed batch closed without a saved roast, and gives no verdict', () => {
        const done = composeActual([session({})], 6.8, 2, true);
        expect(done).toMatchObject({ sessions: 1, unrecordedSlots: 1, varianceKg: null });
        expect(composeActual([], 6.8, 2, true).unrecordedSlots).toBe(2);
        expect(composeActual([session({})], 6.8, 2, false).unrecordedSlots).toBe(0);
    });

    it('leaves a failed roast out of output and shows the gap it leaves', () => {
        const failed = composeActual(
            [session({}), session({ id: 's2', output_weight_grams: null })],
            6.8,
            2,
            false,
            new Set(['s2']),
        );
        // s2 is not weighed but failed: it neither blocks the verdict nor counts as output.
        expect(failed).toMatchObject({ failedSessions: 1, measuredSessions: 1, outputKg: 3.4, varianceKg: -3.4 });
    });

    it('reports a shortfall or surplus once every slot is roasted and weighed', () => {
        const short = composeActual([session({}), session({ id: 's2', output_weight_grams: 3200 })], 6.8, 2);
        expect(short).toMatchObject({ outputKg: 6.6, lossPct: 17.5, varianceKg: -0.2 });
        const surplus = composeActual(
            [session({}), session({ id: 's2' }), session({ id: 's3', output_weight_grams: 3000 })],
            6.8,
            2,
        );
        expect(surplus.varianceKg).toBe(3);
    });
});

describe('helpers', () => {
    it('reads the reference duration from an array join', () => {
        expect(toWorkOrderProfile({ id: 'p', name: 'P', source_session: [{ duration_seconds: 612 }] })).toEqual({
            id: 'p',
            name: 'P',
            durationSeconds: 612,
        });
        expect(toWorkOrderProfile({ id: 'p', name: 'P', source_session: null }).durationSeconds).toBeNull();
    });

    it('formats durations and numbers', () => {
        expect(formatDuration(612)).toBe('10:12');
        expect(formatDuration(null)).toBe('—');
        expect(workOrderNumber('2026-12-21')).toBe('WO-20261221');
    });
});

it('prints each linked order with the kg this row covers and marks closed orders', () => {
    expect(formatOrderRef({ label: '2099-A', roastedGrams: 9000, closed: false }, 'closed')).toBe('2099-A · 9.00 kg');
    expect(formatOrderRef({ label: '2099-B', roastedGrams: 500, closed: true }, 'closed')).toBe(
        '2099-B · 0.50 kg (closed)',
    );
});
