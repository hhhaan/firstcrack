// @vitest-environment jsdom
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { NumberInput } from './RoastSettingsFields';

vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);

type Props = Omit<Parameters<typeof NumberInput>[0], 'value' | 'onChange'>;

let host: HTMLDivElement;
let root: Root;
let onChange: ReturnType<typeof vi.fn<(value: number) => void>>;

let props: Props = {};
let value = 0;

/** Re-render on every onChange, like the settings store feeding `value` back. */
const draw = () =>
    root.render(
        createElement(NumberInput, {
            ...props,
            ariaLabel: 'field',
            value,
            onChange: (next: number) => {
                onChange(next);
                value = next;
                draw();
            },
        }),
    );
const setOuter = (next: number) => {
    value = next;
    draw();
};

const input = () => {
    const el = host.querySelector<HTMLInputElement>('input[aria-label="field"]');
    if (!el) throw new Error('Missing input');
    return el;
};
const valueSetter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
const type = (text: string) =>
    act(() => {
        input().focus();
        valueSetter?.call(input(), text);
        input().dispatchEvent(new Event('input', { bubbles: true }));
    });
const blur = () => act(() => input().blur());
const render = ({ initial, ...rest }: Props & { initial: number }) =>
    act(() => {
        props = rest;
        value = initial;
        draw();
    });

beforeEach(() => {
    onChange = vi.fn<(value: number) => void>();
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
});

afterEach(() => {
    act(() => root.unmount());
    host.remove();
});

it('shows the stored value and follows outside changes', () => {
    render({ initial: 10 });
    expect(input().value).toBe('10');
    act(() => setOuter(20));
    expect(input().value).toBe('20');
});

it('commits an integer on blur, snapped to step and clamped', () => {
    render({ initial: 10, integer: true, step: 5, min: 0, max: 100 });
    type('13');
    expect(onChange).not.toHaveBeenCalled();
    blur();
    expect(onChange).toHaveBeenLastCalledWith(15);
    expect(input().value).toBe('15');

    type('500');
    blur();
    expect(onChange).toHaveBeenLastCalledWith(100);
    expect(input().value).toBe('100');
});

it('does not commit an integer that did not change', () => {
    render({ initial: 10, integer: true });
    type('10');
    blur();
    expect(onChange).not.toHaveBeenCalled();
    expect(input().value).toBe('10');
});

it('commits a decimal while typing', () => {
    render({ initial: 1, min: 0, max: 10 });
    type('2.5');
    expect(onChange).toHaveBeenLastCalledWith(2.5);
});

it('keeps a partly typed decimal below min instead of replacing it with the clamp', () => {
    render({ initial: 8, min: 5, max: 20 });
    type('1');
    expect(input().value).toBe('1');
    type('15');
    expect(onChange).toHaveBeenLastCalledWith(15);
    blur();
    expect(input().value).toBe('15');
});

it('falls back to min when a decimal is cleared', () => {
    render({ initial: 4, min: 1, max: 10 });
    type('');
    blur();
    expect(onChange).toHaveBeenLastCalledWith(1);
    expect(input().value).toBe('1');
});

it('keeps following outside changes after an edit', () => {
    render({ initial: 10, integer: true });
    type('12');
    blur();
    act(() => setOuter(30));
    expect(input().value).toBe('30');
});

it('ignores edits while disabled', () => {
    render({ initial: 10, integer: true, disabled: true });
    type('50');
    blur();
    expect(onChange).not.toHaveBeenCalled();
});
