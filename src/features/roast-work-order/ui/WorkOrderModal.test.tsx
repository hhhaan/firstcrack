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
const workStates = vi.hoisted(() => ({ rows: [] as unknown[] }));
const mutate = vi.hoisted(() => vi.fn());
const batchSessions = vi.hoisted(() => ({ rows: [] as unknown[], isError: false }));
const qcStates = vi.hoisted(() => ({ rows: [] as unknown[] }));
const recordQc = vi.hoisted(() => vi.fn());

vi.mock('@entities/plan', async (importOriginal) => ({
    ...(await importOriginal<typeof import('@entities/plan')>()),
    useBatchWorkStates: () => ({ isLoading: false, isError: false, data: workStates.rows }),
    useBatchSessions: () => ({ isLoading: false, isError: batchSessions.isError, data: batchSessions.rows }),
    useRoastQcStates: () => ({ isLoading: false, isError: false, data: qcStates.rows }),
    useRecordRoastQc: () => ({ mutate: recordQc, isPending: false }),
    useSaveBatchWorkState: () => ({ mutate, isPending: false }),
}));
vi.mock('@entities/organization', () => ({
    useWorkspaceMembers: () => ({
        data: [
            { user_id: 'roaster-1', display_name: 'Mina', business_name: null },
            { user_id: 'abcdef12-0000', display_name: null, business_name: null },
        ],
    }),
}));
vi.mock('@shared/ui/FormSelect', async () => {
    const { createElement: h } = await import('react');
    return { FormSelect: (props: Record<string, unknown>) => h('select', props) };
});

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
    workStates.rows = [];
    batchSessions.rows = [];
    batchSessions.isError = false;
    qcStates.rows = [];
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
    expect(rows[1]?.textContent).not.toContain('schedule.workOrder.start');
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

const held = (reason: string) => ({
    plan_batch_id: 'b1',
    assignee_id: 'roaster-1',
    hold_reason: reason,
    held_at: '2099-01-05T08:00:00Z',
    held_by: 'u',
    checklist: ['preheat'],
});

const openDetails = () =>
    act(() => (document.querySelector('[aria-label="schedule.workOrder.details"]') as HTMLButtonElement).click());

it('shows the hold and assignee, and refuses Start while held', () => {
    workStates.rows = [held('green lot short')];
    const { onStart } = render([batch({})]);
    const row = document.querySelector('tbody tr')?.textContent ?? '';
    expect(row).toContain('schedule.workOrder.onHold');
    expect(row).toContain('Mina');
    const start = buttonByText('schedule.workOrder.start');
    expect(start.disabled).toBe(true);
    act(() => start.click());
    expect(onStart).not.toHaveBeenCalled();
});

it('releases a hold by hand and keeps checklist keys in a stable order', () => {
    workStates.rows = [held('green lot short')];
    const b = batch({});
    render([b]);
    openDetails();
    act(() => buttonByText('schedule.workOrder.release').click());
    expect(mutate).toHaveBeenLastCalledWith({ batch: b, patch: { hold_reason: null } }, expect.anything());

    const weigh = [...document.querySelectorAll('label')]
        .find((l) => l.textContent === 'schedule.workOrder.checklist.weigh')
        ?.querySelector('input') as HTMLInputElement;
    act(() => weigh.click());
    expect(mutate).toHaveBeenLastCalledWith(
        { batch: b, patch: { checklist: ['preheat', 'weigh'] } },
        expect.anything(),
    );
});

it('puts a batch on hold with a reason and assigns a team member', () => {
    const b = batch({});
    render([b]);
    openDetails();
    const input = document.querySelector('input[aria-label="schedule.workOrder.holdReason"]') as HTMLInputElement;
    act(() => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(input, '  drum noise ');
        input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    act(() => input.form?.requestSubmit());
    expect(mutate).toHaveBeenLastCalledWith({ batch: b, patch: { hold_reason: 'drum noise' } }, expect.anything());

    const select = document.querySelector('select') as HTMLSelectElement;
    expect([...select.options].map((o) => o.textContent)).toEqual([
        'schedule.workOrder.unassigned',
        'schedule.workOrder.owner',
        'Mina',
        'schedule.workOrder.member',
    ]);
    act(() => {
        select.value = 'roaster-1';
        select.dispatchEvent(new Event('change', { bubbles: true }));
    });
    expect(mutate).toHaveBeenLastCalledWith({ batch: b, patch: { assignee_id: 'roaster-1' } }, expect.anything());
});

it('explains a refused assignee', () => {
    render([batch({})]);
    openDetails();
    act(() => {
        const select = document.querySelector('select') as HTMLSelectElement;
        select.value = 'roaster-1';
        select.dispatchEvent(new Event('change', { bubbles: true }));
    });
    const options = mutate.mock.lastCall?.[1] as { onError: (e: unknown) => void };
    options.onError({ message: 'work_assignee_not_member' });
    expect(show).toHaveBeenCalledWith('schedule.workOrder.assigneeNotMember', 'error');
});

it('shows what the saved roasts produced against the plan', () => {
    const roast = (id: string, output: number | null) => ({
        id,
        plan_batch_id: 'b1',
        weight_grams: 4000,
        output_weight_grams: output,
        roast_level: 'Medium',
        duration_seconds: 600,
        roasted_at: null,
    });
    batchSessions.rows = [roast('s1', 3300), roast('s2', 3300)];
    render([batch({ batch_count: 2, completed_sessions: 2 })]);
    const text = document.body.textContent ?? '';
    expect(text).toContain('6.60 kg');
    expect(text).toContain('schedule.workOrder.actualLoss');
    expect(text).toContain('schedule.workOrder.actualShort');

    act(() => document.body.replaceChildren());
    batchSessions.rows = [roast('s1', 3300), roast('s2', null)];
    render([batch({ batch_count: 2, completed_sessions: 2 })]);
    const partly = document.body.textContent ?? '';
    expect(partly).toContain('~6.70 kg');
    expect(partly).toContain('schedule.workOrder.actualUnmeasured');
    expect(partly).not.toContain('schedule.workOrder.actualShort');
});

it('alerts a failed roast read without blocking the printout', () => {
    batchSessions.isError = true;
    render([batch({})]);
    expect(document.querySelector('[role="alert"]')?.textContent).toBe('schedule.workOrder.loadFailed');
    expect(buttonByText('schedule.workOrder.print').disabled).toBe(false);
});

it('fails a roast with a reason, undoes it, and explains a refusal', () => {
    const roast = (id: string) => ({
        id,
        plan_batch_id: 'b1',
        weight_grams: 4000,
        output_weight_grams: 3400,
        roast_level: 'Medium',
        duration_seconds: 600,
        roasted_at: null,
    });
    batchSessions.rows = [roast('s1'), roast('s2')];
    qcStates.rows = [{ session_id: 's2', decision: 'fail', reason: 'scorched', created_at: '' }];
    render([batch({ batch_count: 2, completed_sessions: 2 })]);
    expect(document.body.textContent).toContain('schedule.workOrder.qc.failedCount');
    // Failed output is left out: 3.40 kg of 6.80 planned → short.
    expect(document.body.textContent).toContain('3.40 kg');
    expect(document.body.textContent).toContain('schedule.workOrder.actualShort');

    openDetails();
    act(() => buttonByText('schedule.workOrder.qc.fail').click());
    const input = document.querySelector('input[aria-label="schedule.workOrder.qc.reason"]') as HTMLInputElement;
    act(() => {
        const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
        setter?.call(input, ' off aroma ');
        input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    act(() => input.form?.requestSubmit());
    expect(recordQc).toHaveBeenLastCalledWith(
        { sessionId: 's1', decision: 'fail', reason: 'off aroma' },
        expect.anything(),
    );

    act(() => buttonByText('schedule.workOrder.qc.revert').click());
    expect(recordQc).toHaveBeenLastCalledWith(
        { sessionId: 's2', decision: 'pass', reason: undefined },
        expect.anything(),
    );
    const options = recordQc.mock.lastCall?.[1] as {
        onError: (e: unknown) => void;
        onSuccess: (r: { stockAfter: number | null }) => void;
    };
    options.onError({ message: 'qc_no_inbound' });
    expect(show).toHaveBeenCalledWith('schedule.workOrder.qc.noInbound', 'error');
    show.mockClear();
    options.onSuccess({ stockAfter: 0 });
    expect(show).not.toHaveBeenCalled();
    options.onSuccess({ stockAfter: -3000 });
    expect(show).toHaveBeenCalledWith('schedule.workOrder.qc.stockShort', 'info');
});
