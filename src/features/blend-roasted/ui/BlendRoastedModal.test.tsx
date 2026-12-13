// @vitest-environment jsdom
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BlendRoastedModal } from './BlendRoastedModal';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('@entities/organization', () => ({ useActiveWorkspace: () => ({ workspaceOwnerId: 'owner' }) }));
vi.mock('@entities/blend', () => ({ useBlends: () => ({ data: [] }) }));
vi.mock('@entities/roasted-stock-event', () => ({ useRoastedStock: () => ({ data: {} }) }));
vi.mock('../model/useBlendRoasted', () => ({ useBlendRoasted: () => ({ blendRoasted: vi.fn(), isPending: false }) }));

const target = () => document.querySelector('#blend-target-output') as HTMLInputElement;

describe('BlendRoastedModal starts empty', () => {
    let host: HTMLDivElement;
    let root: Root;
    const show = (open: boolean) =>
        act(() => root.render(createElement(BlendRoastedModal, { open, onClose: () => undefined })));

    beforeEach(() => {
        host = document.createElement('div');
        document.body.appendChild(host);
        root = createRoot(host);
    });
    afterEach(() => {
        act(() => root.unmount());
        host.remove();
    });

    it('returns to the default target when it opens again', () => {
        show(true);
        act(() => {
            Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(target(), '3000');
            target().dispatchEvent(new Event('input', { bubbles: true }));
        });
        expect(target().value).toBe('3000');
        show(false);
        expect(document.querySelector('[role="dialog"]')).toBeNull();
        show(true);
        expect(target().value).toBe('5000');
    });
});
