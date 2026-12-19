import { describe, expect, it } from 'vitest';
import { SALES_CHANNELS } from '../../../../src/shared/lib/sales-channels.ts';
import { CARRIERS } from './carriers.ts';
import { isPlatform, PLATFORM_FEATURES, PLATFORMS } from './platforms.ts';

describe('sales channel registry', () => {
    it('client and server list the same channels with the same features', () => {
        expect(Object.keys(SALES_CHANNELS)).toEqual(PLATFORMS);
        for (const p of PLATFORMS) {
            expect(SALES_CHANNELS[p].labelSheet).toBe(PLATFORM_FEATURES[p].labelSheet);
            expect(SALES_CHANNELS[p].multiTracking).toBe(PLATFORM_FEATURES[p].multiTracking);
        }
    });

    it('every carrier has a code for every channel', () => {
        for (const row of Object.values(CARRIERS)) expect(Object.keys(row).sort()).toEqual([...PLATFORMS].sort());
    });

    it('match key prefixes are unique', () => {
        const prefixes = Object.values(SALES_CHANNELS).map((c) => c.matchKeyPrefix);
        expect(new Set(prefixes).size).toBe(prefixes.length);
    });

    it('recognises known channels only', () => {
        expect(isPlatform('shopify')).toBe(true);
        expect(isPlatform('manual')).toBe(false);
        expect(isPlatform('toString')).toBe(false);
    });
});
