// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readRoastLiveMarker } from './roastLiveMarker';
import { selectHopperOpenAllowed, useRoastingStore } from './status';

const KEY = 'fc_roast_live_v1';
const stored = { owner: 'owner', sessionId: 'old-session', chargedAtMs: 1_700_000_000_000 };

const store = () => useRoastingStore.getState();
const charge = (originMs?: number) => {
    store().enterPreheating();
    return store().startCharge(originMs, 'owner');
};
const drop = () => store().drop({ rawBT: 200, unit: 'C', replayActive: false, onset: { timeSec: 5, bt: 200 } });

beforeEach(() => {
    localStorage.clear();
    store().reset();
});
afterEach(() => {
    store().reset();
    localStorage.clear();
    vi.resetModules();
});

describe('live roast marker', () => {
    it('is written on Charge with the Charge time and cleared by Drop', () => {
        const origin = Date.now() - 5_000;
        const sessionId = charge(origin);
        expect(readRoastLiveMarker()).toEqual({ owner: 'owner', sessionId, chargedAtMs: origin });
        expect(drop()).not.toBeNull();
        expect(readRoastLiveMarker()).toBeNull();
    });

    it('is written again when a Drop is undone', () => {
        const sessionId = charge(Date.now() - 5_000);
        const roastStartMs = store().roastStartMs;
        drop();
        expect(store().cancelDrop()).not.toBeNull();
        expect(readRoastLiveMarker()).toEqual({ owner: 'owner', sessionId, chargedAtMs: roastStartMs });
    });

    it('is cleared when the roast is ended', () => {
        charge();
        store().abortRoast(200, 'C');
        expect(readRoastLiveMarker()).toBeNull();
    });

    it('is cleared when the current batch is reset', () => {
        charge();
        store().resetCurrentBatch();
        expect(readRoastLiveMarker()).toBeNull();
    });

    it('survives a batch reset that does not leave a charged roast', () => {
        localStorage.setItem(KEY, JSON.stringify(stored));
        store().enterPreheating();
        store().resetCurrentBatch();
        expect(readRoastLiveMarker()).toEqual(stored);
    });

    it('reads a corrupt marker as an interrupted roast at an unknown time', () => {
        for (const raw of ['{', '[]', JSON.stringify({ ...stored, chargedAtMs: 'x' }), JSON.stringify({ owner: 1 })]) {
            localStorage.setItem(KEY, raw);
            expect(readRoastLiveMarker()).toEqual({ owner: null, sessionId: 'unreadable', chargedAtMs: null });
        }
    });
});

describe('interrupted roast hold', () => {
    const freshStore = async () => {
        vi.resetModules();
        return (await import('./status')) as typeof import('./status');
    };

    it('starts held when the store is created with a marker, in preheating and standby', async () => {
        localStorage.setItem(KEY, JSON.stringify(stored));
        const fresh = await freshStore();
        const state = () => fresh.useRoastingStore.getState();
        expect(state().interruptedRoast).toEqual({ sessionId: 'old-session', chargedAtMs: stored.chargedAtMs });
        state().enterPreheating();
        expect(state().phase).toBe('preheating');
        expect(fresh.selectHopperOpenAllowed(state())).toBe(false);
        state().enterStandby();
        expect(state().phase).toBe('standby');
        expect(fresh.selectHopperOpenAllowed(state())).toBe(false);
    });

    it('is not held without a marker', async () => {
        const fresh = await freshStore();
        fresh.useRoastingStore.getState().enterPreheating();
        expect(fresh.useRoastingStore.getState().interruptedRoast).toBeNull();
        expect(fresh.selectHopperOpenAllowed(fresh.useRoastingStore.getState())).toBe(true);
    });

    it('is held with a corrupt marker', async () => {
        localStorage.setItem(KEY, '{');
        const fresh = await freshStore();
        fresh.useRoastingStore.getState().enterPreheating();
        expect(fresh.useRoastingStore.getState().interruptedRoast).toEqual({
            sessionId: 'unreadable',
            chargedAtMs: null,
        });
        expect(fresh.selectHopperOpenAllowed(fresh.useRoastingStore.getState())).toBe(false);
    });

    it('is released by acknowledging, which also clears the marker', async () => {
        localStorage.setItem(KEY, JSON.stringify(stored));
        const fresh = await freshStore();
        const state = () => fresh.useRoastingStore.getState();
        state().enterPreheating();
        state().acknowledgeInterruptedRoast();
        expect(state().interruptedRoast).toBeNull();
        expect(readRoastLiveMarker()).toBeNull();
        expect(fresh.selectHopperOpenAllowed(state())).toBe(true);
    });

    it('is superseded by a manual Charge, which writes the new marker', async () => {
        localStorage.setItem(KEY, JSON.stringify(stored));
        const fresh = await freshStore();
        const state = () => fresh.useRoastingStore.getState();
        state().enterPreheating();
        const sessionId = state().startCharge(undefined, 'owner');
        expect(state().interruptedRoast).toBeNull();
        expect(readRoastLiveMarker()).toMatchObject({ owner: 'owner', sessionId });
        expect(sessionId).not.toBe('old-session');
    });

    it('keeps the hold through a batch reset outside a charged roast', async () => {
        localStorage.setItem(KEY, JSON.stringify(stored));
        const fresh = await freshStore();
        const state = () => fresh.useRoastingStore.getState();
        state().enterPreheating();
        state().resetCurrentBatch();
        expect(state().interruptedRoast).not.toBeNull();
        expect(readRoastLiveMarker()).toEqual(stored);
    });
});

describe('hopper admission with a normal store', () => {
    it('allows opening in preheating when nothing was interrupted', () => {
        store().enterPreheating();
        store().setConnected(true);
        expect(selectHopperOpenAllowed(store())).toBe(true);
    });
});
