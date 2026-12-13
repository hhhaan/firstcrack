// @vitest-environment jsdom
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AccountProfileForm } from './AccountProfileForm';

const mocks = vi.hoisted(() => ({
    mutateAsync: vi.fn(),
    setLocation: vi.fn(),
    invalidateQueries: vi.fn(),
}));

vi.mock('@entities/profile', () => ({
    useUpdateProfile: () => ({ mutateAsync: mocks.mutateAsync, isPending: false }),
}));

vi.mock('@shared/lib/locationStore', async (importOriginal) => {
    const actual = await importOriginal<typeof import('@shared/lib/locationStore')>();
    return { ...actual, locationStore: { get: vi.fn(), set: mocks.setLocation } };
});

vi.mock('@tanstack/react-query', () => ({
    useQueryClient: () => ({ invalidateQueries: mocks.invalidateQueries }),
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
};

describe('AccountProfileForm location', () => {
    let container: HTMLDivElement;
    let root: Root;

    beforeEach(async () => {
        mocks.mutateAsync.mockReset().mockResolvedValue({});
        mocks.setLocation.mockReset().mockResolvedValue(undefined);
        container = document.createElement('div');
        document.body.appendChild(container);
        root = createRoot(container);
        await act(async () => {
            root.render(
                createElement(AccountProfileForm, {
                    userId: 'u1',
                    email: 'han@example.com',
                    defaultValues: {
                        displayName: 'Han',
                        businessName: '',
                        businessRegNumber: '',
                        location: '37.1, 127.1',
                    },
                }),
            );
        });
    });

    afterEach(() => {
        act(() => root.unmount());
        container.remove();
    });

    const typeAndSave = async (text: string) => {
        const input = container.querySelector<HTMLInputElement>('#account-location');
        if (!input) throw new Error('location input missing');
        await act(async () => setInputValue(input, text));
        const save = [...container.querySelectorAll('button')].find(
            (button) => button.textContent === 'settings.tabs.account.saveChanges',
        );
        await act(async () => {
            save?.click();
            await new Promise((resolve) => setTimeout(resolve, 0));
        });
        return input;
    };

    it.each(['Seoul', '37.5665 126.9780', '200, 500', '37.5, 181', '-91, 0'])(
        'rejects %j without claiming it saved',
        async (text) => {
            const input = await typeAndSave(text);

            expect(container.textContent).not.toContain('settings.tabs.account.saved');
            expect(input.getAttribute('aria-invalid')).toBe('true');
            expect(mocks.setLocation).not.toHaveBeenCalled();
            expect(mocks.mutateAsync).not.toHaveBeenCalled();
        },
    );

    it.each([
        ['37.5665, 126.9780', { lat: 37.5665, lng: 126.978 }],
        ['37.5665,126.9780', { lat: 37.5665, lng: 126.978 }],
        ['  -33.86 ,  151.2 ', { lat: -33.86, lng: 151.2 }],
        ['37.5, 127.0,', { lat: 37.5, lng: 127 }],
        ['90, -180', { lat: 90, lng: -180 }],
    ])('stores %j', async (text, coords) => {
        const input = await typeAndSave(text);

        expect(container.textContent).toContain('settings.tabs.account.saved');
        expect(input.getAttribute('aria-invalid')).toBe('false');
        expect(mocks.setLocation).toHaveBeenCalledWith(coords);
    });

    it('keeps the stored location when the field is cleared', async () => {
        await typeAndSave('  ');

        expect(container.textContent).toContain('settings.tabs.account.saved');
        expect(mocks.setLocation).not.toHaveBeenCalled();
    });
});
