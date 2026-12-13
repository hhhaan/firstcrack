/** @vitest-environment jsdom */
import { act, createElement, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SourcePanel } from './SourcePanel';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const i18n = vi.hoisted(() => ({ language: 'en' }));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key, i18n }) }));

const setNativeValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;

const typeInto = (input: HTMLInputElement, next: string) => {
    act(() => {
        setNativeValue?.call(input, next);
        input.dispatchEvent(new Event('input', { bubbles: true }));
    });
};

const typeKeys = (input: HTMLInputElement, keys: string) => {
    for (const key of keys) typeInto(input, input.value + key);
};

const noop = () => undefined;

describe('green cost input', () => {
    let root: Root;
    let host: HTMLDivElement;

    beforeEach(() => {
        host = document.createElement('div');
        document.body.appendChild(host);
        root = createRoot(host);
    });

    afterEach(() => {
        act(() => root.unmount());
        host.remove();
    });

    const mountGreenCost = (language: string) => {
        i18n.language = language;
        const state = { greenCost: 0 };
        const Harness = () => {
            const [greenCost, setGreenCost] = useState(0);
            state.greenCost = greenCost;
            return createElement(SourcePanel, {
                mode: 'single',
                onModeChange: noop,
                beans: [],
                blends: [],
                selectedBeanId: null,
                onBeanSelect: noop,
                greenCostPerKg: greenCost,
                onGreenCostChange: setGreenCost,
                missingBeanCost: false,
                onGoToBeans: noop,
                blendSource: 'saved',
                onBlendSourceChange: noop,
                selectedBlendId: null,
                onBlendSelect: noop,
                blendComponents: [],
                onBlendComponentChange: noop,
                onBlendComponentBeanSelect: noop,
                onAddBlendRow: noop,
                onRemoveBlendRow: noop,
            });
        };
        act(() => root.render(createElement(Harness)));
        const input = host.querySelector<HTMLInputElement>('#pricing-green-cost');
        if (!input) throw new Error('green cost input missing');
        return { input, state };
    };

    it('keeps cents while typing 8.75 in English', () => {
        const { input, state } = mountGreenCost('en');
        typeKeys(input, '8.75');
        expect({ dom: input.value, state: state.greenCost }).toEqual({ dom: '8.75', state: 8.75 });
    });

    it('formats with a thousands separator once typing ends in English', () => {
        const { input, state } = mountGreenCost('en');
        typeKeys(input, '1234.5');
        act(() => input.dispatchEvent(new FocusEvent('focusout', { bubbles: true })));
        expect({ dom: input.value, state: state.greenCost }).toEqual({ dom: '1,234.5', state: 1234.5 });
    });

    it('keeps Korean typing unchanged: separators appear live and the value stays whole', () => {
        const { input, state } = mountGreenCost('ko');
        typeKeys(input, '12000');
        expect({ dom: input.value, state: state.greenCost }).toEqual({ dom: '12,000', state: 12000 });
        typeInto(input, '');
        expect({ dom: input.value, state: state.greenCost }).toEqual({ dom: '', state: 0 });
    });
});
