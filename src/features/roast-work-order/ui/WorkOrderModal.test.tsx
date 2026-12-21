// @vitest-environment jsdom
import type { PlanBatchWithProgress } from '@shared/types/database.types';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import { WorkOrderModal } from './WorkOrderModal';

const show = vi.hoisted(() => vi.fn());
const downloadPdf = vi.hoisted(() => vi.fn());
const composeWorkOrderPdf = vi.hoisted(() => vi.fn());
const capture = vi.hoisted(() => vi.fn());

const queryState = vi.hoisted(() => ({ allocations: { isLoading: false, isError: false } }));

vi.mock('@entities/roast-profile', () => ({
    useRoastProfiles: () => ({
        isLoading: false,
        isError: false,
        data: [{ id: 'light', name: 'Light', source_session: { duration_seconds: 600 } }],
    }),
}));
vi.mock('@entities/machine', () => ({
    useMachines: (sel: (s: unknown) => unknown) =>
        sel({ machines: [{ id: 'm1', name: 'Giesen W6', displayName: 'Giesen W6' }] }),
}));
vi.mock('@entities/order', () => ({
    useBatchOrderAllocations: () => ({
        ...queryState.allocations,
        data: [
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
        ],
    }),
}));
vi.mock('@shared/store/toast', () => ({ useToastStore: { getState: () => ({ show }) } }));
vi.mock('@shared/lib/download', () => ({ downloadPdf }));
vi.mock('@shared/lib/logger', () => ({ logger: { capture } }));
vi.mock('../lib/export-pdf', () => ({ composeWorkOrderPdf }));
vi.mock('react-i18next', () => ({
    useTranslation: () => ({ t: (key: string) => key }),
}));

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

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
        batch_size_kg: 4,
        target_roasted_kg: 13.6,
        yield_pct: 0.85,
        batch_count: 4,
        completed_sessions: 0,
        order_index: 0,
        status: 'pending',
        exception_type: null,
        recurrence_rule_id: null,
        recurrence_group_id: null,
        rrule: null,
        scheduled_date: '2099-01-05',
        original_date: null,
        roast_profile_id: 'light',
        source: 'orders',
        created_at: '',
        updated_at: '',
        ...over,
    }) as PlanBatchWithProgress;

const render = (batches: PlanBatchWithProgress[]) => {
    const onStart = vi.fn();
    const onClose = vi.fn();
    const host = document.createElement('div');
    document.body.appendChild(host);
    act(() =>
        createRoot(host).render(
            createElement(WorkOrderModal, { open: true, onClose, userId: 'u', date: '2099-01-05', batches, onStart }),
        ),
    );
    return { onStart, onClose };
};

const buttonByText = (text: string) =>
    [...document.querySelectorAll('button')].find((b) => b.textContent?.includes(text)) as HTMLButtonElement;

afterEach(() => {
    queryState.allocations = { isLoading: false, isError: false };
    vi.clearAllMocks();
    document.body.replaceChildren();
});

it('lists the day in order with machine, profile time and linked order numbers only', () => {
    render([
        batch({
            id: 'b2',
            order_index: 1,
            bean_name: 'Kenya',
            green_lot: 'KEN-02',
            status: 'done',
            completed_sessions: 4,
            source: 'manual',
        }),
        batch({}),
    ]);
    const rows = [...document.querySelectorAll('tbody tr')];
    expect(rows.map((r) => r.querySelector('td:nth-child(2)')?.textContent)).toEqual(['EthiopiaETH-01', 'KenyaKEN-02']);
    const first = rows[0]?.textContent ?? '';
    expect(first).toContain('Giesen W6');
    expect(first).toContain('3.40');
    expect(first).toContain('15.0%');
    expect(first).toContain('10:00');
    expect(first).toContain('2099-A · 8.00 kg');
    // Done batches cannot be started again.
    expect(rows[1]?.querySelector('button')).toBeNull();
});

it('hands Start to the schedule start path instead of starting anything itself', () => {
    const b = batch({});
    const { onStart } = render([b]);
    act(() => buttonByText('schedule.workOrder.start').click());
    expect(onStart).toHaveBeenCalledWith(b);
});

it('downloads the PDF named after the work order number', async () => {
    composeWorkOrderPdf.mockResolvedValue(new Uint8Array([1]));
    render([batch({})]);
    await act(async () => {
        buttonByText('schedule.workOrder.print').click();
        await new Promise((r) => setTimeout(r, 0));
    });
    expect(composeWorkOrderPdf.mock.calls[0]?.[0].workOrder.number).toBe('WO-20990105');
    expect(downloadPdf).toHaveBeenCalledWith(expect.any(Uint8Array), 'WO-20990105.pdf');
    expect(show).toHaveBeenCalledWith('schedule.workOrder.saved', 'success');
});

it('reports a PDF failure once and tells the user', async () => {
    composeWorkOrderPdf.mockRejectedValue(new Error('font'));
    render([batch({})]);
    await act(async () => {
        buttonByText('schedule.workOrder.print').click();
        await new Promise((r) => setTimeout(r, 0));
    });
    expect(capture).toHaveBeenCalledTimes(1);
    expect(downloadPdf).not.toHaveBeenCalled();
    expect(show).toHaveBeenCalledWith('schedule.workOrder.printFailed', 'error');
});

it('keeps printing off until linked orders have loaded', () => {
    queryState.allocations = { isLoading: true, isError: false };
    render([batch({})]);
    expect(buttonByText('schedule.workOrder.printing').disabled).toBe(true);
});

it('says so when linked orders fail to load instead of printing a sheet without them', () => {
    queryState.allocations = { isLoading: false, isError: true };
    render([batch({})]);
    expect(document.querySelector('[role="alert"]')?.textContent).toBe('schedule.workOrder.loadFailed');
    expect(buttonByText('schedule.workOrder.print').disabled).toBe(true);
});
