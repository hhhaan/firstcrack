// @vitest-environment jsdom

import { BeanCombobox } from '@shared/ui/BeanCombobox';
import { DateField } from '@shared/ui/DateField';
import { FormSelect } from '@shared/ui/FormSelect';
import { ModalShell } from '@shared/ui/modal-shell/ModalShell';
import { SuggestInput } from '@shared/ui/SuggestInput';
import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { advanceFrom, firstEmptyField, nextField } from './form-focus';

let root: Root;
let host: HTMLElement;

beforeAll(() => {
    // Radix Select needs these; jsdom has neither.
    Element.prototype.scrollIntoView ??= () => {};
    Element.prototype.hasPointerCapture ??= () => false;
    globalThis.ResizeObserver ??= class {
        observe() {}
        unobserve() {}
        disconnect() {}
    };
});
beforeEach(() => {
    host = document.body.appendChild(document.createElement('div'));
    root = createRoot(host);
});
afterEach(() => {
    act(() => root.unmount());
    host.remove();
});

const settle = () => act(() => new Promise<void>((resolve) => setTimeout(resolve, 60)));
const render = async (node: ReactNode) => {
    act(() => root.render(node));
    await settle();
};
const byId = (id: string) => document.getElementById(id) as HTMLElement;
const press = (target: Element, key: string) =>
    act(() => {
        target.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
    });
const open = (children: ReactNode, focusFirstField?: boolean) =>
    render(
        <ModalShell onClose={vi.fn()} labelledBy="title" focusFirstField={focusFirstField}>
            {children}
        </ModalShell>,
    );
const noop = () => {};

it('opens a dialog on the first empty field, never on a button or a filled field', async () => {
    await open(
        <>
            <button type="button">Cancel</button>
            <input id="filled" defaultValue="Ethiopia" />
            <input type="checkbox" />
            <input id="fixed" readOnly />
            <input id="empty" />
        </>,
    );
    expect(document.activeElement).toBe(byId('empty'));
});

it('keeps focus on the dialog when it opts out or everything is filled', async () => {
    await open(<input id="empty" />, false);
    expect(document.activeElement?.getAttribute('role')).toBe('dialog');
    await render(null);
    await open(<input defaultValue="12" />);
    expect(document.activeElement?.getAttribute('role')).toBe('dialog');
});

it('moves on after a suggestion is picked', async () => {
    const onPick = vi.fn();
    await render(
        <form>
            <SuggestInput
                id="origin"
                text=""
                onTextChange={noop}
                options={[{ value: 'Kenya', label: 'Kenya' }]}
                onPick={onPick}
            />
            <button type="button">Clear</button>
            <input id="region" />
        </form>,
    );
    act(() => byId('origin').focus());
    press(byId('origin'), 'ArrowDown');
    press(byId('origin'), 'Enter');
    await settle();
    expect(onPick).toHaveBeenCalled();
    expect(document.activeElement).toBe(byId('region'));
});

it('moves on after a bean is picked, but not outside a form', async () => {
    const picker = (
        <>
            <BeanCombobox id="bean" items={[{ id: 'k', name: 'Kenya' }]} selectedId="" onSelect={noop} />
            <input id="weight" />
        </>
    );
    const pick = async () => {
        act(() => byId('bean').focus());
        press(byId('bean'), 'Enter');
        await settle();
    };
    await render(<form>{picker}</form>);
    await pick();
    expect(document.activeElement).toBe(byId('weight'));

    await render(<div>{picker}</div>);
    await pick();
    expect(document.activeElement).toBe(byId('bean'));
});

it('moves on after a select closes with a new value, and stays after Escape', async () => {
    const onChange = vi.fn();
    await render(
        <form>
            <FormSelect id="level" defaultValue="a" onChange={onChange}>
                <option value="a">A</option>
                <option value="b">B</option>
            </FormSelect>
            <input id="size" />
        </form>,
    );
    act(() => byId('level').focus());
    press(byId('level'), 'ArrowDown');
    await settle();
    press(document.activeElement as Element, 'Escape');
    await settle();
    expect(document.activeElement).toBe(byId('level'));

    press(byId('level'), 'ArrowDown');
    await settle();
    const option = [...document.querySelectorAll<HTMLElement>('[role="option"]')].find((o) => o.textContent === 'B');
    act(() => option?.focus());
    press(option as Element, 'Enter');
    await settle();
    expect(onChange).toHaveBeenCalled();
    expect(document.activeElement).toBe(byId('size'));
});

it('moves on after a day is picked', async () => {
    const onChange = vi.fn();
    await render(
        <form>
            <DateField id="day" value={new Date(2026, 11, 10)} onChange={onChange} />
            <input id="after" />
        </form>,
    );
    act(() => byId('day').click());
    await settle();
    const day = [...document.querySelectorAll<HTMLElement>('[role="gridcell"] button, td button')].find(
        (b) => b.textContent === '15',
    );
    act(() => day?.click());
    await settle();
    expect(onChange).toHaveBeenCalled();
    expect(document.activeElement).toBe(byId('after'));
});

it('skips disabled and hidden fields and ends at the last one', async () => {
    await render(
        <form id="form">
            <input id="a" defaultValue="1" />
            <input disabled />
            <div hidden>
                <input />
            </div>
            <button type="button" id="b" data-form-field data-value="">
                Pick
            </button>
        </form>,
    );
    expect(nextField(byId('a'))).toBe(byId('b'));
    expect(nextField(byId('b'))).toBeNull();
    expect(firstEmptyField(byId('form'))).toBe(byId('b'));
});

it('does not pull focus back when someone moved on first', async () => {
    await render(
        <form>
            <input id="a" />
            <input id="b" />
            <input id="c" />
        </form>,
    );
    act(() => byId('a').focus());
    advanceFrom(byId('a'));
    act(() => byId('c').focus());
    await settle();
    expect(document.activeElement).toBe(byId('c'));
});

it('moves on when the pick replaces the picker and focus falls to the dialog', async () => {
    await render(
        <div role="dialog" tabIndex={-1} id="dialog">
            <input id="search" />
        </div>,
    );
    const search = byId('search');
    act(() => search.focus());
    advanceFrom(search);
    act(() => {
        root.render(
            <div role="dialog" tabIndex={-1} id="dialog">
                <button type="button" data-form-field>
                    Model
                </button>
                <input id="ip" defaultValue="172.30.30.10" />
            </div>,
        );
    });
    act(() => byId('dialog').focus());
    await settle();
    expect(document.activeElement).toBe(byId('ip'));
});
