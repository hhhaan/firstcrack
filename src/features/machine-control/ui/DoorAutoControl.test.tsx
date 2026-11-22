// @vitest-environment jsdom
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { DoorAutoControl } from './DoorAutoControl';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const type = (input: HTMLInputElement, value: string) => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
    setter?.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
};

it('accepts only digits with one decimal place in the target BT', async () => {
    const host = document.body.appendChild(document.createElement('div'));
    const root = createRoot(host);
    const onTargetChange = vi.fn();
    await act(async () =>
        root.render(
            createElement(DoorAutoControl, {
                door: 'discharge',
                state: { enabled: true, bt: 200, source: 'reference', referenceBt: 200, status: null },
                unit: 'C',
                disabled: false,
                onEnabledChange: vi.fn(),
                onTargetChange,
            }),
        ),
    );
    const input = host.querySelector('input[type="text"]') as HTMLInputElement;
    input.focus();
    for (const [typed, shown] of [
        ['205', '205'],
        ['205.', '205.'],
        ['205.5', '205.5'],
        ['205.55', '205.5'],
        ['205a', '205.5'],
        ['-5', '205.5'],
        ['2055', '205.5'],
        ['', ''],
        ['198.4', '198.4'],
    ]) {
        await act(async () => type(input, typed));
        expect(input.value).toBe(shown);
    }
    await act(async () => input.blur());
    expect(onTargetChange).toHaveBeenLastCalledWith(198.4);
    await act(async () => root.unmount());
});
