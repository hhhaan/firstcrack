/** @vitest-environment jsdom */
import { act, createElement, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { BlendComponentCost } from '../lib/types';
import { CostBreakdown } from './CostBreakdown';
import { SourcePanel } from './SourcePanel';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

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

describe('cost calculator percent inputs', () => {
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

    const mountYield = () => {
        const state = { yieldPct: 0 };
        const Harness = () => {
            const [yieldPct, setYieldPct] = useState(0);
            state.yieldPct = yieldPct;
            return createElement(CostBreakdown, {
                greenCostPerKg: 10000,
                yieldPct,
                onYieldChange: setYieldPct,
                roastedCostPerKg: 0,
                fixedOverheads: [],
                overheadPerKg: 0,
                onOverheadItemChange: noop,
                onAddOverheadItem: noop,
                onRemoveOverheadItem: noop,
                totalCostPerKg: 0,
                isBlend: false,
            });
        };
        act(() => root.render(createElement(Harness)));
        const input = host.querySelector<HTMLInputElement>('#yield-pct');
        if (!input) throw new Error('yield input missing');
        return { input, state };
    };

    const mountRatio = () => {
        const state = { ratioPct: 0 };
        const Harness = () => {
            const [rows, setRows] = useState<BlendComponentCost[]>([
                { id: 'r1', beanId: '', name: '', ratioPct: 0, costPerKg: null },
            ]);
            state.ratioPct = rows[0].ratioPct;
            return createElement(SourcePanel, {
                mode: 'blend',
                onModeChange: noop,
                beans: [],
                blends: [],
                selectedBeanId: null,
                onBeanSelect: noop,
                greenCostPerKg: 0,
                onGreenCostChange: noop,
                missingBeanCost: false,
                onGoToBeans: noop,
                blendSource: 'custom',
                onBlendSourceChange: noop,
                selectedBlendId: null,
                onBlendSelect: noop,
                blendComponents: rows,
                onBlendComponentChange: (id, patch) =>
                    setRows((prev) => prev.map((r) => (r.id === id ? { ...r, ...patch } : r))),
                onBlendComponentBeanSelect: noop,
                onAddBlendRow: noop,
                onRemoveBlendRow: noop,
            });
        };
        act(() => root.render(createElement(Harness)));
        const input = host.querySelector<HTMLInputElement>('input[placeholder="%"]');
        if (!input) throw new Error('ratio input missing');
        return { input, state };
    };

    it('keeps the decimal point while typing a yield of 82.5', () => {
        const { input, state } = mountYield();
        typeKeys(input, '82.5');
        expect({ dom: input.value, state: state.yieldPct }).toEqual({ dom: '82.5', state: 82.5 });
    });

    it('still accepts a whole-number yield', () => {
        const { input, state } = mountYield();
        typeKeys(input, '82');
        expect({ dom: input.value, state: state.yieldPct }).toEqual({ dom: '82', state: 82 });
    });

    it('clears the yield', () => {
        const { input, state } = mountYield();
        typeKeys(input, '82.5');
        typeInto(input, '');
        expect({ dom: input.value, state: state.yieldPct }).toEqual({ dom: '', state: 0 });
    });

    it('keeps the decimal point while typing a blend ratio of 33.3', () => {
        const { input, state } = mountRatio();
        typeKeys(input, '33.3');
        expect({ dom: input.value, state: state.ratioPct }).toEqual({ dom: '33.3', state: 33.3 });
    });

    it('clears the blend ratio', () => {
        const { input, state } = mountRatio();
        typeKeys(input, '33.3');
        typeInto(input, '');
        expect({ dom: input.value, state: state.ratioPct }).toEqual({ dom: '', state: 0 });
    });
});
