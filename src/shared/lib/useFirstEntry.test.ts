// @vitest-environment jsdom
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it } from 'vitest';
import { type FirstEntryState, useFirstEntry } from './useFirstEntry';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

it('keeps the form through an optimistic row and gives way to the list once the save is done', () => {
    let entry!: FirstEntryState;
    const List = ({ empty }: { empty: boolean }) => {
        entry = useFirstEntry(empty);
        return null;
    };
    const root = createRoot(document.createElement('div'));
    const render = (empty: boolean) => act(() => root.render(createElement(List, { empty })));

    render(true);
    expect(entry.shown).toBe(true);
    act(() => entry.hold());
    render(false);
    expect(entry.shown).toBe(true);
    act(() => entry.close());
    expect(entry.shown).toBe(false);
    act(() => root.unmount());
});
