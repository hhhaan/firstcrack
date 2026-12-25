// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { InlineAdjustForm } from './InlineAdjustForm';

const book = vi.fn(async (_input: unknown) => {});
const ledger = vi.fn(async () => ({ p1: 26 }));

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('@entities/organization', () => ({ useActiveWorkspace: () => ({ workspaceOwnerId: 'u1' }) }));
vi.mock('@entities/product-stock-event', () => ({ productStockEventApi: { getStockByUser: () => ledger() } }));
vi.mock('@entities/roasted-stock-event', () => ({ roastedStockEventApi: {} }));
vi.mock('../model/useAdjustStock', () => ({ useAdjustStock: () => ({ mutateAsync: book }) }));

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLElement;
let root: ReturnType<typeof createRoot>;
const onClose = vi.fn();

beforeEach(() => {
    book.mockClear();
    onClose.mockClear();
    host = document.body.appendChild(document.createElement('div'));
    root = createRoot(host);
    // The cached balance (23) is behind the ledger (26).
    act(() =>
        root.render(<InlineAdjustForm target={{ kind: 'product', productId: 'p1' }} current={23} onClose={onClose} />),
    );
});
afterEach(() => {
    act(() => root.unmount());
    host.remove();
});

const submit = async (text: string) => {
    const amount = host.querySelector('input') as HTMLInputElement;
    await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(amount, text);
        amount.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => host.querySelector('form')?.requestSubmit());
};

it('books the difference from the ledger as it stands now, not from the cached balance', async () => {
    await submit('20');
    expect(book).toHaveBeenCalledExactlyOnceWith({
        kind: 'product',
        productId: 'p1',
        type: 'adjustment',
        sign: '-',
        units: 6,
        note: '',
    });
    expect(onClose).toHaveBeenCalled();
});

it('writes nothing when the count matches the ledger, and refuses a fraction of a bag', async () => {
    await submit('1.5');
    expect(onClose).not.toHaveBeenCalled();
    await submit('26');
    expect(book).not.toHaveBeenCalled();
    expect(onClose).toHaveBeenCalled();
});
