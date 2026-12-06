// @vitest-environment jsdom

import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AddOrderModal } from './AddOrderModal';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const { mutateAsync, invalidateQueries } = vi.hoisted(() => ({
    mutateAsync: vi.fn(),
    invalidateQueries: vi.fn(async () => undefined),
}));

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('@tanstack/react-query', () => ({ useQueryClient: () => ({ invalidateQueries }) }));
vi.mock('@entities/organization', () => ({ useActiveWorkspace: () => ({ workspaceOwnerId: 'user-1' }) }));
vi.mock('@entities/product', () => ({ useProducts: () => ({ data: [] }) }));
vi.mock('@entities/order', () => ({ useCreateOrder: () => ({ mutateAsync, isPending: false }) }));
// No products are loaded, so force the draft valid: this test pins the submit/retry path, not validation.
vi.mock('../lib/schema', async () => {
    const { z } = await import('zod');
    return {
        buildOrderFormSchema: () => z.object({ buyer: z.string(), lines: z.array(z.any()) }),
        parseOrderLineQuantity: () => 1,
    };
});

const submittedIds = () =>
    mutateAsync.mock.calls.map(([vars]) => (vars as { order: { platform_order_id: string } }).order.platform_order_id);

const clickAdd = async () => {
    const button = [...document.body.querySelectorAll('button')].find((b) => b.textContent === 'common.add');
    if (!button) throw new Error('add button not rendered');
    await act(async () => {
        button.click();
    });
};

describe('AddOrderModal retry', () => {
    let host: HTMLDivElement;
    let root: Root;

    afterEach(() => {
        act(() => root.unmount());
        host.remove();
        mutateAsync.mockReset();
        invalidateQueries.mockClear();
    });

    it('reuses the platform order id on retry and closes when the first attempt already committed', async () => {
        host = document.createElement('div');
        document.body.appendChild(host);
        root = createRoot(host);
        const onClose = vi.fn();
        const render = (open: boolean) => act(() => root.render(createElement(AddOrderModal, { open, onClose })));

        await render(true);
        mutateAsync.mockReturnValueOnce(new Promise(() => {}));
        await clickAdd();
        mutateAsync.mockRejectedValueOnce({
            code: '23505',
            message: 'duplicate key value violates unique constraint "unique_platform_order"',
        });
        await clickAdd();

        const [first, retry] = submittedIds();
        expect(first).toMatch(/^manual-/);
        expect(retry).toBe(first);
        expect(onClose).toHaveBeenCalledTimes(1);
        expect(invalidateQueries).toHaveBeenCalled();

        await render(false);
        await render(true);
        mutateAsync.mockResolvedValueOnce({});
        await clickAdd();
        expect(submittedIds()[2]).not.toBe(first);
    });
});
