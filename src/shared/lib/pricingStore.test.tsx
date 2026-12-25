// @vitest-environment jsdom

import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
const storage = vi.hoisted(() => ({ get: vi.fn(), set: vi.fn(), remove: vi.fn() }));
vi.mock('./settings-store', () => ({
    settingsGet: storage.get,
    settingsSet: storage.set,
    settingsDelete: storage.remove,
}));
vi.mock('./logger', () => ({ logger: { capture: vi.fn() } }));

const key = 'pricing.fixedOverheads';
const ownKey = `${key}.a`;
const old = [{ id: 'rent', name: 'Rent', amountPerKg: 1000 }];
const edited = [{ id: 'rent', name: 'Rent', amountPerKg: 2000 }];

/** Native settings holding the given keys. */
const native = (values: Record<string, unknown>) => {
    storage.get.mockImplementation(async (name: string) => values[name]);
    storage.set.mockImplementation(async (name: string, value: unknown) => {
        values[name] = value;
    });
    storage.remove.mockImplementation(async (name: string) => {
        delete values[name];
    });
    return values;
};
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('fixed overhead preference', () => {
    let root: Root | undefined;
    let host: HTMLDivElement | undefined;

    beforeEach(() => {
        vi.resetModules();
        vi.resetAllMocks();
        localStorage.clear();
        storage.set.mockResolvedValue(undefined);
    });
    afterEach(() => {
        act(() => root?.unmount());
        root = undefined;
        host?.remove();
        host = undefined;
    });

    it('reads the legacy browser key and writes the workspace key without losing values', async () => {
        localStorage.setItem(key, JSON.stringify(old));
        storage.get.mockResolvedValue(undefined);
        const preference = await import('./pricingStore');
        expect(preference.getFixedOverheads('a')).toEqual(old);
        preference.setFixedOverheads('a', edited);
        expect(JSON.parse(localStorage.getItem(`fc_${ownKey}`) ?? 'null')).toEqual(edited);
        expect(storage.set).toHaveBeenCalledWith(ownKey, edited, { debounce: true });
        expect((await import('./pricingStore')).getFixedOverheads('a')).toEqual(edited);
    });

    it('treats an empty native value as saved data instead of resurrecting the browser fallback', async () => {
        localStorage.setItem(key, JSON.stringify(old));
        native({ [key]: [] });
        const preference = await import('./pricingStore');
        preference.getFixedOverheads('a');
        await settle();
        expect(preference.getFixedOverheads('a')).toEqual([]);
    });

    it('keeps an early edit when a delayed native read completes', async () => {
        let resolve!: (value: unknown) => void;
        storage.get.mockReturnValue(
            new Promise((yes) => {
                resolve = yes;
            }),
        );
        const preference = await import('./pricingStore');
        preference.setFixedOverheads('a', edited);
        resolve(old);
        await settle();
        expect(preference.getFixedOverheads('a')).toEqual(edited);
        expect(storage.set).toHaveBeenLastCalledWith(ownKey, edited, { debounce: true });
    });

    it('normalizes restored values and synchronizes both mounted readers', async () => {
        storage.get.mockResolvedValue([
            ...old,
            { id: 'negative', name: 'Adjustment', amountPerKg: -5 },
            { id: 'bad', name: 'Invalid', amountPerKg: Number.POSITIVE_INFINITY },
            { id: 'missing' },
        ]);
        const preference = await import('./pricingStore');
        preference.getFixedOverheads('a');
        await settle();
        expect(preference.getFixedOverheads('a')).toEqual([
            ...old,
            { id: 'negative', name: 'Adjustment', amountPerKg: 0 },
        ]);
        function Reader() {
            const rows = preference.useFixedOverheads('a');
            return createElement(
                'span',
                null,
                rows.reduce((sum, row) => sum + row.amountPerKg, 0),
            );
        }
        host = document.createElement('div');
        document.body.appendChild(host);
        root = createRoot(host);
        await act(async () => root?.render(createElement('div', null, createElement(Reader), createElement(Reader))));
        act(() => preference.setFixedOverheads('a', edited));
        expect([...host.querySelectorAll('span')].map((span) => span.textContent)).toEqual(['2000', '2000']);
    });

    it('gives the device-wide list to the first workspace only and removes the old keys', async () => {
        const values = native({ [key]: old });
        localStorage.setItem(`fc_${key}`, JSON.stringify(old));
        localStorage.setItem(key, JSON.stringify(old));
        const preference = await import('./pricingStore');
        expect(preference.getFixedOverheads('')).toEqual([]);
        expect(preference.getFixedOverheads('a')).toEqual(old);
        expect(preference.getFixedOverheads('b')).toEqual([]);
        await settle();
        expect(preference.getFixedOverheads('b')).toEqual([]);
        expect(values).toEqual({ [ownKey]: old });
        expect(localStorage.getItem(key)).toBeNull();
        expect(localStorage.getItem(`fc_${key}`)).toBeNull();

        vi.resetModules();
        const restarted = await import('./pricingStore');
        expect(restarted.getFixedOverheads('b')).toEqual([]);
        expect(restarted.getFixedOverheads('a')).toEqual(old);
    });

    it('takes over a list that only native settings hold', async () => {
        const values = native({ [key]: old });
        const preference = await import('./pricingStore');
        preference.getFixedOverheads('a');
        await settle();
        expect(preference.getFixedOverheads('a')).toEqual(old);
        expect(values).toEqual({ [ownKey]: old });
    });

    it('forgets a deleted workspace and keeps the others', async () => {
        const values = native({ [ownKey]: old, [`${key}.b`]: edited });
        const preference = await import('./pricingStore');
        preference.getFixedOverheads('a');
        await settle();
        await preference.forgetFixedOverheads('a');
        expect(preference.getFixedOverheads('a')).toEqual([]);
        expect(values).toEqual({ [`${key}.b`]: edited });
    });
});
