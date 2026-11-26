import { describe, expect, it } from 'vitest';
import { profileHeaterEvents, referenceBatchDefaults } from './resolve-source-session';

describe('profileHeaterEvents', () => {
    const sessionEdit = [{ t: 0, bt: 200, heater: 60 }];
    const profileEdit = [{ t: 0, bt: 200, heater: 80 }];
    const source = { tsv_path: 'a.tsv', heater_events: sessionEdit };

    it('uses the source roast record, not a plan stored on the profile', () => {
        expect(profileHeaterEvents({ heater_events: profileEdit, source_session: source })).toBe(sessionEdit);
        expect(profileHeaterEvents({ heater_events: profileEdit, source_session: [source] })).toBe(sessionEdit);
    });

    it('has no saved heat when the roast record has none', () => {
        expect(profileHeaterEvents({ heater_events: profileEdit, source_session: { tsv_path: 'a.tsv' } })).toBeNull();
        expect(profileHeaterEvents(null)).toBeNull();
    });
});

describe('referenceBatchDefaults', () => {
    it('reads batch weight and loss off the reference batch', () => {
        expect(referenceBatchDefaults({ weight_grams: 20000, output_weight_grams: 16400 })).toEqual({
            batchSizeKg: 20,
            lossPct: 18,
        });
    });

    it('has no loss without a weighed output, and nothing for a 0 kg record', () => {
        expect(referenceBatchDefaults({ weight_grams: 20000, output_weight_grams: null })).toEqual({
            batchSizeKg: 20,
            lossPct: null,
        });
        expect(referenceBatchDefaults({ weight_grams: 0, output_weight_grams: null })).toEqual({
            batchSizeKg: null,
            lossPct: null,
        });
        expect(referenceBatchDefaults(null)).toEqual({ batchSizeKg: null, lossPct: null });
    });
});
