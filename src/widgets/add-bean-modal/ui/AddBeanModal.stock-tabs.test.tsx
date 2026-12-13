// @vitest-environment jsdom
import type { Bean } from '@shared/types/database.types';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AddBeanModal } from './AddBeanModal';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const insert = vi.hoisted(() => vi.fn(async (_event: unknown) => ({})));
const update = vi.hoisted(() => vi.fn(async (_fields: unknown) => ({})));

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('@tanstack/react-query', () => ({ useQueryClient: () => ({ invalidateQueries: vi.fn() }) }));
vi.mock('@entities/bean/queries', () => ({
    useCreateBean: () => ({ mutateAsync: vi.fn(), isPending: false }),
    useUpdateBean: () => ({ mutateAsync: update, isPending: false }),
}));
vi.mock('@entities/bean-stock-event', () => ({
    stockEventKeys: { summariesRoot: ['stock'] },
    useInsertStockEvent: () => ({ mutateAsync: insert, isPending: false }),
    useBeanStockSummaries: () => ({ data: { 'bean-1': { currentGrams: 1000, effectiveGrams: 1000 } } }),
}));

const bean = { id: 'bean-1', name: 'Yirg', cost_per_kg: 9000, archived_at: null } as Bean;

const typeInto = (field: HTMLInputElement, value: string) =>
    act(() => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(field, value);
        field.dispatchEvent(new Event('input', { bubbles: true }));
    });
const inputs = () => [...document.querySelectorAll<HTMLInputElement>('[data-testid="add-bean-modal"] input')];
const button = (text: string) => {
    const found = [...document.querySelectorAll('button')].find((b) => b.textContent === text);
    if (!found) throw new Error(`Missing button ${text}`);
    return found;
};
const click = (text: string) => act(async () => button(text).click());

describe('AddBeanModal stock tabs', () => {
    let host: HTMLDivElement;
    let root: Root;
    const onClose = vi.fn();
    const show = (initialTab: 'restock' | 'adjust') =>
        act(() =>
            root.render(
                createElement(AddBeanModal, {
                    open: true,
                    onClose,
                    userId: 'owner',
                    existingBeans: [bean],
                    initialTab,
                    initialBeanId: 'bean-1',
                }),
            ),
        );

    beforeEach(() => {
        vi.clearAllMocks();
        host = document.createElement('div');
        document.body.appendChild(host);
        root = createRoot(host);
    });
    afterEach(() => {
        act(() => root.unmount());
        host.remove();
    });

    it('restocks with the typed amount and the cost filled from the bean', async () => {
        show('restock');
        const [amount, cost] = inputs();
        expect(cost?.value).toBe('9000');
        expect(button('addBeanModal.confirmRestock').disabled).toBe(true);
        typeInto(amount as HTMLInputElement, '1.5kg');
        expect(amount?.value).toBe('1.5');
        await click('+0.5kg');
        expect(amount?.value).toBe('2');
        await click('addBeanModal.confirmRestock');
        expect(insert).toHaveBeenCalledWith(
            expect.objectContaining({
                bean_id: 'bean-1',
                delta_grams: 2000,
                event_type: 'purchase',
                cost_per_kg: 9000,
            }),
        );
        expect(update).not.toHaveBeenCalled();
        expect(onClose).toHaveBeenCalledOnce();
    });

    it('keeps the restock amount across a visit to the adjust tab', async () => {
        show('restock');
        typeInto(inputs()[0] as HTMLInputElement, '3');
        await click('addBeanModal.adjustTab');
        await click('addBeanModal.restockTab');
        expect(inputs()[0]?.value).toBe('3');
    });

    it('writes off as a negative delta with the note, and forces the plus sign', async () => {
        show('adjust');
        await click('-');
        await click('addBeanModal.adjust.writeOff');
        const [amount, note] = inputs();
        typeInto(amount as HTMLInputElement, '0.25');
        typeInto(note as HTMLInputElement, 'spilled');
        await click('addBeanModal.confirmWriteOff');
        expect(insert).toHaveBeenCalledWith(
            expect.objectContaining({ bean_id: 'bean-1', delta_grams: -250, event_type: 'write_off', note: 'spilled' }),
        );
    });

    it('subtracts on a minus adjustment', async () => {
        show('adjust');
        await click('-');
        typeInto(inputs()[0] as HTMLInputElement, '2');
        await click('addBeanModal.confirmAdjustment');
        expect(insert).toHaveBeenCalledWith(
            expect.objectContaining({ delta_grams: -2000, event_type: 'adjustment', note: null }),
        );
    });
});
