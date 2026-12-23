// @vitest-environment jsdom
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { SearchableSelect, SelectMenuGroup } from './SearchableSelect';

vi.mock('react-i18next', () => ({
    useTranslation: () => ({ t: (key: string) => key }),
}));

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

it('shows locale keys for empty search, not hardcoded Korean', () => {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);
    act(() =>
        root.render(
            createElement(SearchableSelect, {
                placeholder: 'Select lot...',
                items: [],
                selectedId: '',
                onSelect: () => {},
                renderLabel: () => '',
            }),
        ),
    );

    const button = host.querySelector('button');
    act(() => {
        button?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });

    // The list renders in a portal on document.body.
    const input = document.querySelector('[data-searchable-select] input');
    expect(input?.getAttribute('placeholder')).toBe('addBatchModal.searchPlaceholder');
    expect(document.body.textContent).toContain('addBatchModal.noResults');
    expect(document.body.textContent).not.toContain('검색...');
    expect(document.body.textContent).not.toContain('결과 없음');

    act(() => root.unmount());
    host.remove();
});

it('uses the error border only when invalid', () => {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);
    const props = {
        placeholder: 'Lot',
        items: [] as { id: string }[],
        selectedId: '',
        onSelect: () => {},
        renderLabel: () => '',
    };
    act(() => root.render(createElement(SearchableSelect, props)));
    expect(host.querySelector('button')?.className).not.toContain('border-danger');
    act(() => root.render(createElement(SearchableSelect, { ...props, invalid: true, errorId: 'source-error' })));
    expect(host.querySelector('button')?.className).toContain('border-danger');
    expect(host.querySelector('button')?.getAttribute('aria-describedby')).toBe('source-error');
    act(() => root.unmount());
    host.remove();
});

it('closes the open menu when another one opens', () => {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);
    const select = (menuId: string, option: string) =>
        createElement(SearchableSelect, {
            menuId,
            placeholder: menuId,
            items: [{ id: option }],
            selectedId: '',
            onSelect: () => {},
            renderLabel: () => option,
        });
    act(() =>
        root.render(
            createElement(SelectMenuGroup, null, select('date', 'Date option'), select('machine', 'Machine option')),
        ),
    );

    const trigger = (placeholder: string) =>
        [...host.querySelectorAll('button')].find((button) => button.textContent === placeholder);
    act(() => trigger('date')?.click());
    expect(document.body.textContent).toContain('Date option');

    act(() => trigger('machine')?.click());
    expect(document.body.textContent).toContain('Machine option');
    expect(document.body.textContent).not.toContain('Date option');

    act(() => root.unmount());
    host.remove();
});
