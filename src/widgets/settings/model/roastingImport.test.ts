import { type Machine, mapArtisanMachine } from '@entities/machine';
import type { RoastSettings } from '@features/active-roast';
import type { ArtisanSettingsSnapshot } from '@shared/types/artisan';
import { describe, expect, it } from 'vitest';
import { deriveRoastingImport } from './roastingImport';

const imf: ArtisanSettingsSnapshot = {
    status: 'found',
    source: { product: 'Artisan', version: '3.1.4', sourceId: 'native' },
    settings: { 'Device/id': 29, roastertype_setup: 'IMF RM', 'Modbus/input1slave': 1 },
};
const idle = { data: undefined, error: null, isFetching: false };

const derive = (accountPlan: string, machines: Machine[] = [], snapshot = imf) => {
    const query = { data: snapshot, error: null, isFetching: false };
    return deriveRoastingImport({
        platformSupported: true,
        product: 'Artisan',
        query,
        firescopeQuery: idle,
        artisanQuery: query,
        cropsterQuery: idle,
        machines,
        plan: accountPlan,
        accountPlan,
        roastSettings: {} as RoastSettings,
        selectedIds: new Set([0]),
        includeGraph: false,
        unitOverride: null,
        applying: false,
    });
};

const saved = (snapshot: ArtisanSettingsSnapshot, patch: Partial<Machine> = {}): Machine => {
    const { draft } = mapArtisanMachine(snapshot);
    if (!draft) throw new Error('snapshot has no importable machine');
    return { ...draft, id: 'm', createdAt: '', ...patch };
};

describe('plan-locked models', () => {
    it('cannot be imported without Enterprise, even when selected', () => {
        expect(derive('pro')).toMatchObject({ candidates: [{ lock: 'enterprise' }], selected: [], canApply: false });
        expect(derive('enterprise')).toMatchObject({ candidates: [{ lock: null }], selectedCount: 1, canApply: true });
    });

    it('shows an imported machine as imported, not locked', () => {
        const existing = saved(imf);
        expect(derive('pro', [existing]).candidates[0]).toMatchObject({ existing, lock: null });
    });
});

describe('machines imported before', () => {
    const modbus = (settings: Record<string, unknown> = {}): ArtisanSettingsSnapshot => ({
        ...imf,
        settings: {
            'Device/id': 29,
            'Modbus/type': 3,
            'Modbus/host': '192.0.2.20',
            'Modbus/input1slave': 1,
            'Modbus/input1register': 4,
            ...settings,
        },
    });
    const giesen: ArtisanSettingsSnapshot = {
        ...imf,
        settings: {
            'Device/id': 79,
            roastertype_setup: 'Giesen W6A',
            'S7/host': '192.0.2.30',
            'S7/area': [6, 6],
            'S7/db_nr': [3, 3],
            'S7/start': [116, 112],
            'S7/type': [1, 1],
            'S7/mode': [1, 1],
        },
    };
    const serial = { 'Modbus/type': 0, 'Modbus/comport': 'COM4' };

    it.each([
        ['another model', giesen, modbus()],
        ['another host', modbus(), modbus({ 'Modbus/host': '192.0.2.21' })],
        ['another port', modbus(), modbus({ 'Modbus/port': 503 })],
        ['serial instead of network', modbus(), modbus(serial)],
        ['another BT address on the same COM port', modbus(serial), modbus({ ...serial, 'Modbus/input1register': 9 })],
    ])('offers %s as a new machine', (_, before, now) => {
        expect(derive('pro_plus', [saved(before)], now)).toMatchObject({
            candidates: [{ existing: undefined }],
            selectedCount: 1,
            canApply: true,
        });
    });

    it.each([
        ['the same machine', modbus(), modbus()],
        ['the same preset', giesen, giesen],
        ['a changed formula', modbus(), modbus({ BTfunction: 'x + 5' })],
        ['a changed baud rate', modbus(serial), modbus({ ...serial, 'Modbus/baudrate': 9600 })],
    ])('still blocks %s', (_, before, now) => {
        const existing = saved(before, { name: 'Renamed' });
        expect(derive('pro_plus', [existing], now)).toMatchObject({
            candidates: [{ existing }],
            selected: [],
            canApply: false,
        });
    });

    it('keeps the one-machine limit of the Pro plan', () => {
        expect(derive('pro', [saved(giesen)], modbus())).toMatchObject({ withinLimit: false, canApply: false });
    });

    it('recognizes each of several imported machines', () => {
        const machines = [saved(giesen), saved(modbus(), { id: 'second' })];
        expect(derive('pro_plus', machines, modbus()).candidates[0].existing?.id).toBe('second');
        expect(derive('pro_plus', machines, giesen).candidates[0].existing?.id).toBe('m');
    });
});
