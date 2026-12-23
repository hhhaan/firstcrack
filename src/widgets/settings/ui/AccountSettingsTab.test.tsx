// @vitest-environment jsdom
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AccountSettingsTab } from './AccountSettingsTab';

const mocks = vi.hoisted(() => ({
    mutateAsync: vi.fn(),
    invalidateQueries: vi.fn(),
    profile: {
        display_name: '한승헌' as string | null,
        business_name: null as string | null,
        business_registration_number: null as string | null,
    },
}));

vi.mock('@entities/profile', async () => {
    const actual = await vi.importActual<typeof import('@entities/profile')>('@entities/profile');
    return {
        ...actual,
        useProfile: () => ({ data: mocks.profile }),
        useUpdateProfile: () => ({ mutateAsync: mocks.mutateAsync, isPending: false }),
    };
});

vi.mock('@features/delete-account', () => ({ DeleteAccountButton: () => null }));

vi.mock('@shared/lib/locationStore', () => ({
    locationStore: { get: vi.fn().mockResolvedValue(null), set: vi.fn() },
    parseLocationString: vi.fn().mockReturnValue(null),
}));

vi.mock('@shared/lib/logger', () => ({ logger: { capture: vi.fn() } }));

vi.mock('@shared/store/auth', () => ({
    useAuthStore: (
        selector: (state: { user: { id: string; email: string }; signOut: () => Promise<void> }) => unknown,
    ) => selector({ user: { id: 'u1', email: 'han@example.com' }, signOut: vi.fn() }),
}));

vi.mock('@tanstack/react-query', () => ({
    useQueryClient: () => ({ invalidateQueries: mocks.invalidateQueries }),
    useQuery: () => ({ data: null, isPending: false }),
}));

vi.mock('@tauri-apps/plugin-opener', () => ({ openUrl: vi.fn() }));

vi.mock('react-i18next', () => ({
    useTranslation: () => ({ t: (key: string) => key }),
}));

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const setInputValue = (input: HTMLInputElement, value: string) => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
    setter?.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
};

describe('AccountSettingsTab display name', () => {
    let container: HTMLDivElement;
    let root: Root;

    const displayNameInput = () => container.querySelectorAll('input:not([readonly])')[0] as HTMLInputElement;
    const saveButton = () =>
        [...container.querySelectorAll('button')].find(
            (el) => el.textContent === 'settings.tabs.account.saveChanges',
        ) as HTMLButtonElement;

    beforeEach(() => {
        container = document.createElement('div');
        document.body.appendChild(container);
        root = createRoot(container);
        mocks.mutateAsync.mockReset();
        mocks.mutateAsync.mockResolvedValue({});
        mocks.profile.display_name = '한승헌';
        mocks.profile.business_name = null;
        mocks.profile.business_registration_number = null;
    });

    const renderTab = () => act(() => root.render(createElement(AccountSettingsTab, { onClose: () => {} })));

    afterEach(() => {
        act(() => root.unmount());
        container.remove();
    });

    it('rejects an empty or whitespace-only display name', async () => {
        renderTab();
        expect(displayNameInput().value).toBe('한승헌');
        expect(saveButton().disabled).toBe(false);
        expect(container.textContent).not.toContain('settings.tabs.account.displayNameRequired');

        act(() => setInputValue(displayNameInput(), ''));
        expect(saveButton().disabled).toBe(true);
        expect(container.textContent).toContain('settings.tabs.account.displayNameRequired');

        await act(async () => saveButton().click());
        expect(mocks.mutateAsync).not.toHaveBeenCalled();

        act(() => setInputValue(displayNameInput(), '   '));
        expect(saveButton().disabled).toBe(true);
        expect(container.textContent).toContain('settings.tabs.account.displayNameRequired');

        await act(async () => saveButton().click());
        expect(mocks.mutateAsync).not.toHaveBeenCalled();
    });

    it('saves a trimmed non-empty display name', async () => {
        renderTab();
        act(() => setInputValue(displayNameInput(), '  Ada Lovelace  '));
        expect(saveButton().disabled).toBe(false);
        expect(container.textContent).not.toContain('settings.tabs.account.displayNameRequired');

        await act(async () => saveButton().click());
        expect(mocks.mutateAsync).toHaveBeenCalledWith(expect.objectContaining({ display_name: 'Ada Lovelace' }));
        expect(displayNameInput().value).toBe('Ada Lovelace');
        expect(container.textContent).toContain('settings.tabs.account.saved');
    });

    it('shows the required error before any edit when the stored name is empty', () => {
        mocks.profile.display_name = null;
        renderTab();
        expect(displayNameInput().value).toBe('');
        expect(saveButton().disabled).toBe(true);
        expect(container.textContent).toContain('settings.tabs.account.displayNameRequired');
    });

    it('saves blank business fields as null', async () => {
        mocks.profile.business_name = 'Old Roastery';
        renderTab();
        const businessNameInput = container.querySelector('#account-business-name') as HTMLInputElement;
        expect(businessNameInput.value).toBe('Old Roastery');
        act(() => setInputValue(businessNameInput, '   '));

        await act(async () => saveButton().click());
        expect(mocks.mutateAsync).toHaveBeenCalledWith({
            display_name: '한승헌' as string | null,
            business_name: null,
            business_registration_number: null,
        });
    });
});
