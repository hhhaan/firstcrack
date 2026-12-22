// @vitest-environment jsdom
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { PackagingModal } from './PackagingModal';

const m = vi.hoisted(() => ({
    record: vi.fn(),
    inspect: vi.fn(),
    show: vi.fn(),
    confirm: vi.fn(),
    labels: vi.fn(),
    sheet: vi.fn(),
    query: { data: undefined as unknown, isLoading: false, isError: false },
}));

vi.mock('@entities/packaging-run', async (importOriginal) => ({
    ...(await importOriginal<typeof import('@entities/packaging-run')>()),
    usePackagingWorkOrder: () => m.query,
    useRecordPackaging: () => ({ mutate: m.record, isPending: false }),
    useInspectPackaging: () => ({ mutate: m.inspect, isPending: false }),
}));
vi.mock('@shared/lib/supabase', () => ({ supabase: {} }));
vi.mock('@entities/organization', () => ({ useWorkspaceMembers: () => ({ data: [] }) }));
vi.mock('@shared/ui/FormSelect', async () => {
    const { createElement: h } = await import('react');
    return { FormSelect: (props: Record<string, unknown>) => h('select', props) };
});
vi.mock('@shared/ui/confirm-dialog/confirmDialog', () => ({ confirmDialog: m.confirm }));
vi.mock('@shared/store/toast', () => ({ useToastStore: { getState: () => ({ show: m.show }) } }));
vi.mock('@shared/lib/download', () => ({ downloadPdf: vi.fn() }));
vi.mock('../lib/export-pdf', () => ({ composePackagingLabels: m.labels, composePackagingSheet: m.sheet }));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const product = {
    product_id: 'p1',
    name: 'Eth 200g',
    sku: null,
    bean_id: 'eth',
    blend_id: null,
    source_name: 'Ethiopia',
    net_weight_grams: 200,
    grind: 'hand_drip',
    package_material: 'Kraft',
    ordered_units: 10,
    on_hand_units: 2,
    shortfall_units: 8,
    bulk_grams: 1000,
    orders: [{ order_id: 'o1', platform: 'cafe24', platform_order_id: 'A-1', units: 10 }],
};
const lot = { session_id: 's1', roasted_at: '2026-12-20T03:00:00Z', total_batch_number: 7, batch_name: null };
const run = {
    id: 'run12345-x',
    product_id: 'p1',
    product_name: 'Eth 200g',
    net_weight_grams: 200,
    grind: null,
    package_material: null,
    units_packed: 6,
    units_defect: 1,
    loss_grams: 0,
    checklist: [],
    assignee_id: null,
    note: null,
    inspected_at: null,
    inspection_failed_units: null,
    inspection_note: null,
    created_at: '2026-12-21T03:00:00Z',
    sources: [{ ...lot, failed_qc: true }],
};

let root: Root;
const render = async () => {
    const host = document.createElement('div');
    document.body.append(host);
    root = createRoot(host);
    await act(async () => root.render(createElement(PackagingModal, { open: true, onClose: vi.fn(), userId: 'me' })));
};
const button = (text: string) => {
    const found = [...document.querySelectorAll('button')].find(
        (b) => b.textContent?.includes(text) || b.getAttribute('aria-label') === text,
    );
    if (!found) throw new Error(`no button ${text}`);
    return found;
};
const click = (text: string) => act(async () => button(text).click());
const type = async (input: HTMLInputElement, value: string) => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
    await act(async () => {
        setter?.call(input, value);
        input.dispatchEvent(new Event('input', { bubbles: true }));
    });
};

beforeEach(() => {
    vi.clearAllMocks();
    m.query = {
        data: {
            products: [product],
            sources: [{ ...lot, bean_id: 'eth', blend_id: null, output_grams: 4000 }],
            runs: [run],
        },
        isLoading: false,
        isError: false,
    };
});
afterEach(async () => {
    await act(async () => root.unmount());
    document.body.replaceChildren();
});

it('records a partial completion with its loss and declared roast', async () => {
    await render();
    await click('orders.packaging.record');
    const packed = document.querySelector<HTMLInputElement>('#unitsPacked-p1');
    // 1000 g makes 5 of the 8 missing units.
    expect(packed?.value).toBe('5');
    await type(packed as HTMLInputElement, '4');
    await type(document.querySelector('#unitsDefect-p1') as HTMLInputElement, '1');
    await act(async () => document.querySelector<HTMLInputElement>('input[value="s1"]')?.click());
    await act(async () => document.querySelector<HTMLInputElement>('input[value="weigh"]')?.click());
    await click('orders.packaging.form.submit');
    expect(m.record.mock.lastCall?.[0]).toEqual([
        {
            product_id: 'p1',
            units_packed: 4,
            units_defect: 1,
            loss_grams: 0,
            source_session_ids: ['s1'],
            checklist: ['weigh'],
            assignee_id: null,
            note: '',
        },
    ]);
    m.record.mock.lastCall?.[1].onError({ message: 'packaging_source_failed_qc' });
    expect(m.show).toHaveBeenCalledWith('orders.packaging.error.sourceFailedQc', 'error');
});

it('packs everything ready only after confirmation', async () => {
    await render();
    m.confirm.mockResolvedValueOnce(false);
    await click('orders.packaging.packReady');
    expect(m.record).not.toHaveBeenCalled();
    m.confirm.mockResolvedValueOnce(true);
    await click('orders.packaging.packReady');
    expect(m.record.mock.lastCall?.[0]).toEqual([{ product_id: 'p1', units_packed: 5 }]);
});

it('needs a reason and a valid count to fail an inspection, and flags a recalled roast', async () => {
    await render();
    expect(document.body.textContent).toContain('orders.packaging.runs.sourceFailed');
    await click('orders.packaging.runs.fail');
    expect(button('orders.packaging.runs.confirmFail').disabled).toBe(true);
    await type(document.querySelector('[aria-label="orders.packaging.runs.reason"]') as HTMLInputElement, 'open seal');
    const units = document.querySelector('[aria-label="orders.packaging.runs.failedUnits"]') as HTMLInputElement;
    await type(units, '7');
    expect(button('orders.packaging.runs.confirmFail').disabled).toBe(true);
    await type(units, '2');
    await click('orders.packaging.runs.confirmFail');
    expect(m.inspect.mock.lastCall?.[0]).toEqual({ runId: 'run12345-x', failedUnits: 2, note: 'open seal' });
});

it('labels carry only what was recorded', async () => {
    m.labels.mockResolvedValue(new Uint8Array());
    await render();
    await click('orders.packaging.runs.labels');
    expect(m.labels.mock.lastCall?.[0]).toMatchObject({
        name: 'Eth 200g',
        // No grind recorded: the label does not claim one.
        spec: '200 g',
        copies: 6,
    });
    expect(m.labels.mock.lastCall?.[0].lines).toContain('orders.packaging.label.lot PR7');
});

it('a failed read shows an alert and blocks printing', async () => {
    m.query = { data: undefined, isLoading: false, isError: true };
    await render();
    expect(document.querySelector('[role="alert"]')).not.toBeNull();
    expect(document.body.textContent).not.toContain('orders.packaging.empty');
    expect(button('schedule.workOrder.print').disabled).toBe(true);
});
