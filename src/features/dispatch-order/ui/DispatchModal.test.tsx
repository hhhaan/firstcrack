// @vitest-environment jsdom
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DispatchModal } from './DispatchModal';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock('react-i18next', () => ({
    useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'ko' } }),
}));
vi.mock('@entities/organization', () => ({ useActiveWorkspace: () => ({ workspaceOwnerId: 'owner' }) }));
vi.mock('@entities/order-dispatch', () => ({
    useDispatchOrder: () => ({ mutateAsync: vi.fn(), isPending: false }),
}));

const tracking = () => document.querySelector('input') as HTMLInputElement;
const type = (value: string) =>
    act(() => {
        const input = tracking();
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(input, value);
        input.dispatchEvent(new Event('input', { bubbles: true }));
    });

describe('DispatchModal starts empty', () => {
    let host: HTMLDivElement;
    let root: Root;
    const show = (orderId: string | null) =>
        act(() => root.render(createElement(DispatchModal, { open: !!orderId, orderId, onClose: () => undefined })));

    beforeEach(() => {
        host = document.createElement('div');
        document.body.appendChild(host);
        root = createRoot(host);
    });
    afterEach(() => {
        act(() => root.unmount());
        host.remove();
    });

    it('clears the tracking number when it opens again', () => {
        show('order-1');
        type('1234');
        expect(tracking().value).toBe('1234');
        show(null);
        show('order-1');
        expect(tracking().value).toBe('');
    });

    it('clears the tracking number when another order replaces the open one', () => {
        show('order-1');
        type('1234');
        show('order-2');
        expect(tracking().value).toBe('');
    });
});
