import type { Machine } from '@entities/machine';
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

const derive = (accountPlan: string, machines: Machine[] = []) => {
    const query = { data: imf, error: null, isFetching: false };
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

describe('plan-locked models', () => {
    it('cannot be imported without Enterprise, even when selected', () => {
        expect(derive('pro')).toMatchObject({ candidates: [{ lock: 'enterprise' }], selected: [], canApply: false });
        expect(derive('enterprise')).toMatchObject({ candidates: [{ lock: null }], selectedCount: 1, canApply: true });
    });

    it('shows an imported machine as imported, not locked', () => {
        const existing = { id: 'm', importSource: { product: 'Artisan', sourceId: 'native' } } as Machine;
        expect(derive('pro', [existing]).candidates[0]).toMatchObject({ existing, lock: null });
    });
});
