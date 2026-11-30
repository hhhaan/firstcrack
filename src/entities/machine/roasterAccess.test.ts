import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
    canConnectRoaster,
    roasterLock,
    roasterRequiresEnterprise,
    STARTER_BLOCKED_ROASTER_KEYS,
} from './roasterAccess';

const FACTORY_KEYS = [
    'giesen_w45a_w60a',
    'giesen_w140a_v1',
    'giesen_w140a_v2',
    'buhler_rm60_240',
    'imf_rm',
    'imf_rm_auto',
    'imf_rm_control',
    'imf_rm_legacy',
    'petroncini_asem',
    'petroncini_maestro',
    'petroncini_maestro_i06',
    'petroncini_traditional',
    'neuhaus_neoroast',
    'neuhaus_rfb',
] as const;

describe('canConnectRoaster', () => {
    it.each(FACTORY_KEYS)('limits %s to the enterprise account plan', (key) => {
        expect(roasterRequiresEnterprise(key)).toBe(true);
        expect(canConnectRoaster(key, 'enterprise')).toBe(true);
        expect(canConnectRoaster(key, 'tester')).toBe(true);
        expect(canConnectRoaster(key, 'trial-event')).toBe(true);
        expect(canConnectRoaster(key, 'team')).toBe(false);
        expect(canConnectRoaster(key, 'pro_plus')).toBe(false);
        expect(canConnectRoaster(key, '')).toBe(false);
    });

    it('leaves shop and mixed-size profiles open', () => {
        expect(roasterRequiresEnterprise('giesen_standard')).toBe(false);
        expect(canConnectRoaster('giesen_standard', 'trial')).toBe(true);
        expect(canConnectRoaster('giesen_w30a', 'pro')).toBe(true);
        expect(canConnectRoaster('buhler_rm20_simatic', 'pro')).toBe(true);
        expect(canConnectRoaster('loring_smart_roast', 'pro')).toBe(true);
        expect(canConnectRoaster('probat_gug_s7', 'pro')).toBe(true);
    });
});

describe('Starter 5 kg roaster limit', () => {
    it('locks over-5 kg models on Starter only, with the Starter reason', () => {
        expect(roasterLock('giesen_standard', 'starter')).toBe('starter_capacity');
        expect(roasterLock('loring_smart_roast', 'starter')).toBe('starter_capacity');
        expect(roasterLock('giesen_standard', 'pro')).toBeNull();
        expect(roasterLock('giesen_w45a_w60a', 'starter')).toBe('enterprise');
    });

    it('leaves small, mixed-size and custom keys open on Starter', () => {
        for (const key of ['giesen_w1', 'giesen_sample', 'custom_phidget', 'custom_modbus', 'kaleido', 'trinitas_t2']) {
            expect(canConnectRoaster(key, 'starter')).toBe(true);
        }
    });

    it('server trigger blocks exactly the same keys', () => {
        const sql = readFileSync(
            new URL('../../../supabase/migrations/20261130040000_regional_starter_entitlement.sql', import.meta.url),
            'utf8',
        );
        const array = /NEW\.machine_roaster_key = ANY \(ARRAY\[([\s\S]*?)\]::text\[\]\)/.exec(sql)?.[1] ?? '';
        const serverKeys = [...array.matchAll(/'([a-z0-9_]+)'/g)].map((m) => m[1]).sort();
        expect(serverKeys).toEqual(STARTER_BLOCKED_ROASTER_KEYS);
    });
});
