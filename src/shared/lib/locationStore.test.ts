import { beforeEach, describe, expect, it, vi } from 'vitest';

const values = vi.hoisted(() => new Map<string, unknown>());
const mocks = vi.hoisted(() => ({ failWrite: false }));
vi.mock('./settings-store', () => ({
    settingsGet: async (key: string) => values.get(key),
    settingsSet: async (key: string, value: unknown) => {
        if (mocks.failWrite) throw new Error('disk full');
        values.set(key, value);
    },
    settingsDelete: async (key: string) => {
        values.delete(key);
    },
}));

import { locationStore } from './locationStore';

const seoul = { lat: 37.5, lng: 127 };
const oslo = { lat: 59.9, lng: 10.7 };

describe('roastery location per account', () => {
    beforeEach(() => {
        values.clear();
        mocks.failWrite = false;
    });

    it('gives the device-wide location to the first account that reads it', async () => {
        values.set('roastery.location', seoul);
        expect(await locationStore.get('a')).toEqual(seoul);
        expect(await locationStore.get('b')).toBeUndefined();
        expect(await locationStore.get('a')).toEqual(seoul);
        expect([...values.keys()]).toEqual(['roastery.location.a']);
    });

    it('keeps the old value when it cannot be moved', async () => {
        values.set('roastery.location', seoul);
        mocks.failWrite = true;
        expect(await locationStore.get('a')).toEqual(seoul);
        expect(values.get('roastery.location')).toEqual(seoul);
    });

    it('forgets only the deleted account', async () => {
        await locationStore.set('a', seoul);
        await locationStore.set('b', oslo);
        await locationStore.forget('a');
        expect(await locationStore.get('a')).toBeUndefined();
        expect(await locationStore.get('b')).toEqual(oslo);
    });
});
