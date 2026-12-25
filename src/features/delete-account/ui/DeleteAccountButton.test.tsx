// @vitest-environment jsdom
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DeleteAccountButton } from './DeleteAccountButton';

const mocks = vi.hoisted(() => ({ remove: vi.fn(), onDeleted: vi.fn() }));

vi.mock('../model/useDeleteAccount', () => ({
    useDeleteAccount: () => ({ remove: mocks.remove, isPending: false }),
}));

vi.mock('react-i18next', () => ({
    useTranslation: () => ({ t: (key: string) => key }),
}));

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const setInputValue = (input: HTMLInputElement, value: string) => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
    setter?.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
};

describe('DeleteAccountButton', () => {
    let container: HTMLDivElement;
    let root: Root;

    const openButton = () =>
        [...container.querySelectorAll('button')].find(
            (el) => el.textContent === 'settings.tabs.account.deleteAccount.button',
        ) as HTMLButtonElement;
    const emailInput = () => document.querySelector('[data-testid="delete-account-email"]') as HTMLInputElement;
    const confirmButton = () => document.querySelector('[data-testid="delete-account-confirm"]') as HTMLButtonElement;

    beforeEach(() => {
        container = document.createElement('div');
        document.body.appendChild(container);
        root = createRoot(container);
        mocks.remove.mockReset();
        mocks.onDeleted.mockReset();
    });

    afterEach(() => {
        act(() => root.unmount());
        container.remove();
    });

    const render = (email: string | null = 'roaster@example.com') =>
        act(() =>
            root.render(
                createElement(DeleteAccountButton, { email, onDeleted: mocks.onDeleted, forgetRoasts: vi.fn() }),
            ),
        );

    it('deletes only after the account email is typed', async () => {
        mocks.remove.mockResolvedValue(null);
        render();
        act(() => openButton().click());
        expect(confirmButton().disabled).toBe(true);

        act(() => setInputValue(emailInput(), 'someone@example.com'));
        expect(confirmButton().disabled).toBe(true);

        act(() => setInputValue(emailInput(), '  Roaster@Example.com '));
        expect(confirmButton().disabled).toBe(false);

        await act(async () => confirmButton().click());
        expect(mocks.remove).toHaveBeenCalledWith('Roaster@Example.com');
        expect(mocks.onDeleted).toHaveBeenCalledTimes(1);
        expect(document.querySelector('[data-testid="delete-account-dialog"]')).toBeNull();
    });

    it('keeps the dialog open with the reason when the server refuses', async () => {
        mocks.remove.mockResolvedValue('active_subscription');
        render();
        act(() => openButton().click());
        act(() => setInputValue(emailInput(), 'roaster@example.com'));

        await act(async () => confirmButton().click());
        expect(mocks.onDeleted).not.toHaveBeenCalled();
        expect(document.querySelector('[role="alert"]')?.textContent).toBe(
            'settings.tabs.account.deleteAccount.errors.active_subscription',
        );
    });

    it('cannot open without an account email', () => {
        render(null);
        expect(openButton().disabled).toBe(true);
    });
});
