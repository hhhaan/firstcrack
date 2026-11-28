// @vitest-environment jsdom
import { act, type ReactNode, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ModalShell } from './ModalShell';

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

const Harness = ({ children, closeOnEscape }: { children?: ReactNode; closeOnEscape?: boolean }) => {
    const [open, setOpen] = useState(true);
    return open ? (
        <ModalShell onClose={() => setOpen(false)} labelledBy="t" closeOnEscape={closeOnEscape}>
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

describe('ModalShell Escape', () => {
    it('closes and keeps the Escape from reaching page shortcuts', () => {
        const pageShortcut = vi.fn();
        document.addEventListener('keydown', pageShortcut);
        act(() => root.render(<Harness />));
        expect(dialog()).not.toBeNull();
        pressEscape();
        expect(dialog()).toBeNull();
        expect(pageShortcut).not.toHaveBeenCalled();
        document.removeEventListener('keydown', pageShortcut);
    });

    it('stays open when closeOnEscape is false', () => {
        act(() => root.render(<Harness closeOnEscape={false} />));
        pressEscape();
        expect(dialog()).not.toBeNull();
    });
});
