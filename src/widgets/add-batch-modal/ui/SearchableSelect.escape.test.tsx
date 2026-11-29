// @vitest-environment jsdom
import { ModalShell } from '@shared/ui/modal-shell/ModalShell';
import { act, type ReactNode, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SearchableSelect } from './SearchableSelect';

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
});
afterEach(() => {
    act(() => root.unmount());
    host.remove();
});

const Harness = ({ children }: { children?: ReactNode }) => {
    const [open, setOpen] = useState(true);
    return open ? (
        <ModalShell onClose={() => setOpen(false)} labelledBy="t">
            <h2 id="t">Title</h2>
            {children}
        </ModalShell>
    ) : null;
};

const pressEscape = () =>
    act(() => {
        (document.activeElement ?? document).dispatchEvent(
            new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }),
        );
    });
const dialog = () => document.querySelector('[role="dialog"]');

describe('SearchableSelect inside a dialog', () => {
    it('lets an open searchable list take Escape and keeps the dialog', () => {
        act(() =>
            root.render(
                <Harness>
                    <SearchableSelect
                        placeholder="Pick"
                        items={[{ id: 'a' }]}
                        selectedId=""
                        onSelect={() => {}}
                        renderLabel={(item) => item.id}
                    />
                </Harness>,
            ),
        );
        const trigger = [...document.querySelectorAll<HTMLButtonElement>('[role="dialog"] button')].find(
            (button) => button.textContent === 'Pick',
        );
        act(() => trigger?.click());
        const search = document.querySelector<HTMLInputElement>('[data-searchable-select] input');
        expect(search).not.toBeNull();
        act(() => search?.focus());
        pressEscape();
        expect(document.querySelector('[data-searchable-select] input')).toBeNull();
        expect(dialog()).not.toBeNull();
        pressEscape();
        expect(dialog()).toBeNull();
    });
});
