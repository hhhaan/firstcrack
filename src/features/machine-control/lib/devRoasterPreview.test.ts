import { ROASTER_REGISTRY } from '@entities/machine';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { devRoasterControl } from './devRoasterPreview';

describe('devRoasterControl', () => {
    afterEach(() => {
        vi.unstubAllEnvs();
    });

    it('shows W60 channels', () => {
        vi.stubEnv('VITE_DEV_ROASTER', 'giesen_w45a_w60a');
        expect(devRoasterControl()).toEqual({
            writable: true,
            limits: {
                heater: { min: 0, max: 100, unit: '%' },
                fan: { min: 0, max: 100, unit: '%' },
                drum: { min: 0, max: 100, unit: '%' },
            },
        });
    });

    it('gives a coarse Giesen heater, airflow, and drum', () => {
        vi.stubEnv('VITE_DEV_ROASTER', 'giesen_wxa_coarse');
        const control = devRoasterControl();
        expect(control?.limits.heater).toEqual({ min: 0, max: 100, unit: '%' });
        expect(control?.limits.drum).toEqual({ min: 0, max: 100, unit: '%' });
        expect(control?.limits.fan).toEqual({ min: 0, max: 100, unit: '%' });
    });

    it('ignores a read-only protocol and an unknown key', () => {
        vi.stubEnv('VITE_DEV_ROASTER', 'custom_kaleido');
        expect(devRoasterControl()).toBeNull();
        vi.stubEnv('VITE_DEV_ROASTER', 'not-a-roaster');
        expect(devRoasterControl()).toBeNull();
        vi.stubEnv('VITE_DEV_ROASTER', 'buhler_rm60_240');
        expect(devRoasterControl()).toBeNull();
        vi.stubEnv('VITE_DEV_ROASTER', 'virtual_loring_smart_roast');
        expect(devRoasterControl()).toBeNull();
    });

    it('keeps normal virtual previews and read-only emulated adapter previews', () => {
        for (const key of ['virtual', 'virtual_readonly', 'virtual_giesen_w1']) {
            vi.stubEnv('VITE_DEV_ROASTER', key);
            expect(devRoasterControl()).toEqual({
                writable: true,
                limits: {
                    heater: { min: 0, max: 100, unit: '%' },
                    fan: { min: 0, max: 100, unit: '%' },
                    drum: { min: 0, max: 100, unit: '%' },
                },
            });
        }
        for (const [key, def] of Object.entries(ROASTER_REGISTRY)) {
            if (def.protocol !== 'virtual' || !def.default_params.emulates) continue;
            vi.stubEnv('VITE_DEV_ROASTER', key);
            expect(devRoasterControl()).toBeNull();
        }
    });
});
