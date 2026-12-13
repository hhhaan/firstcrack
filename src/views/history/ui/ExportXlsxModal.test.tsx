// @vitest-environment jsdom
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ExportXlsxModal } from './ExportXlsxModal';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));

const presets = () => [...document.querySelectorAll('[role="tab"], [aria-selected]')] as HTMLElement[];
const selected = () => presets().findIndex((preset) => preset.getAttribute('aria-selected') === 'true');

describe('ExportXlsxModal starts on the whole period', () => {
    let host: HTMLDivElement;
    let root: Root;
    const show = (open: boolean, monthOptions = ['2026-10', '2026-11']) =>
        act(() =>
            root.render(
                createElement(ExportXlsxModal, {
                    open,
                    monthOptions,
                    sessionsMeta: [],
                    onClose: () => undefined,
                    onConfirm: () => undefined,
                }),
            ),
        );

    beforeEach(() => {
        host = document.createElement('div');
        document.body.appendChild(host);
        root = createRoot(host);
    });
    afterEach(() => {
        act(() => root.unmount());
        host.remove();
    });

    it('returns to the first preset when it opens again', () => {
        show(true);
        const first = selected();
        act(() => presets()[1]?.click());
        expect(selected()).not.toBe(first);
        show(false);
        show(true);
        expect(selected()).toBe(first);
    });

    it('returns to the first preset when the available months change while open', () => {
        show(true);
        const first = selected();
        act(() => presets()[1]?.click());
        show(true, ['2026-09', '2026-11']);
        expect(selected()).toBe(first);
    });
});
