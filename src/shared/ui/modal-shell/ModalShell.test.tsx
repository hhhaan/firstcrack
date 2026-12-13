// @vitest-environment jsdom
import { act, type ReactNode, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ModalFooter } from './ModalFooter';
import { ModalHeader } from './ModalHeader';
import { ModalShell } from './ModalShell';

vi.mock('react-i18next', () => ({
    useTranslation: () => ({
        t: (key: 'common.close' | 'common.cancel') => ({ 'common.close': '닫기', 'common.cancel': '취소' })[key],
    }),
}));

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

describe('modal action labels', () => {
    it('uses translated defaults and keeps the actions connected', () => {
        const onClose = vi.fn();
        const onCancel = vi.fn();
        act(() =>
            root.render(
                <>
                    <ModalHeader title="Title" titleId="title" onClose={onClose} />
                    <ModalFooter onCancel={onCancel} primaryLabel="Save" />
                </>,
            ),
        );
        const close = host.querySelector<HTMLButtonElement>('button[aria-label="닫기"]');
        const cancel = [...host.querySelectorAll('button')].find((button) => button.textContent === '취소');
        expect(close).not.toBeNull();
        expect(cancel).toBeDefined();
        act(() => {
            close?.click();
            cancel?.click();
        });
        expect(onClose).toHaveBeenCalledOnce();
        expect(onCancel).toHaveBeenCalledOnce();
    });

    it('preserves explicit labels', () => {
        act(() =>
            root.render(
                <>
                    <ModalHeader title="Title" titleId="title" onClose={() => {}} closeLabel="Dismiss" />
                    <ModalFooter onCancel={() => {}} cancelLabel={<span>Go back</span>} primaryLabel="Save" />
                </>,
            ),
        );
        expect(host.querySelector('button[aria-label="Dismiss"]')).not.toBeNull();
        expect(host.textContent).toContain('Go back');
        expect(host.textContent).not.toContain('취소');
    });
});
