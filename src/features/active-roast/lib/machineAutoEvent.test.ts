import { ROASTER_REGISTRY } from '@entities/machine';
import { describe, expect, it } from 'vitest';
import { autoStatusFromReadings, createMachineAutoDetector, isMachineAutoRoaster } from './machineAutoEvent';

const push = (
    detector: ReturnType<typeof createMachineAutoDetector>,
    phase: string,
    autoStatus: number | null | undefined,
    roasterKey: string | null = 'loring_smart_roast_auto',
) => detector.push({ roasterKey, autoStatus, phase });

describe('Loring auto bit', () => {
    it('charges while standby once the bit is on, and drops on the fall', () => {
        const detector = createMachineAutoDetector();
        expect(push(detector, 'standby', 0).event).toBeNull();
        expect(push(detector, 'standby', 1)).toMatchObject({
            event: 'charge',
            suppressTemperatureCharge: true,
            suppressTemperatureDrop: true,
        });
        expect(push(detector, 'roasting', 1).event).toBeNull();
        expect(push(detector, 'roasting', null).suppressTemperatureDrop).toBe(true);
        expect(push(detector, 'roasting', 0).event).toBe('drop');
    });

    it('does not charge on a bit already high at the first read, only on a rise from 0', () => {
        const detector = createMachineAutoDetector();
        expect(push(detector, 'standby', 1)).toMatchObject({ event: null, suppressTemperatureCharge: true });
        expect(push(detector, 'standby', null).event).toBeNull();
        expect(push(detector, 'standby', 1).event).toBeNull();
        expect(push(detector, 'standby', 0).event).toBeNull();
        expect(push(detector, 'standby', 1).event).toBe('charge');
    });

    it('does not drop on a low bit that was never high', () => {
        const detector = createMachineAutoDetector();
        expect(push(detector, 'roasting', 0)).toEqual({
            event: null,
            suppressTemperatureCharge: false,
            suppressTemperatureDrop: false,
        });
    });

    it.each(['loring_smart_roast', 'virtual_loring_smart_roast'])('reads the bit on %s too', (key) => {
        const detector = createMachineAutoDetector();
        expect(push(detector, 'standby', 0, key).event).toBeNull();
        expect(push(detector, 'standby', 1, key).event).toBe('charge');
        expect(push(detector, 'roasting', 0, key).event).toBe('drop');
    });

    it('reads the bit on exactly the Loring presets', () => {
        expect(Object.keys(ROASTER_REGISTRY).filter(isMachineAutoRoaster).sort()).toEqual([
            'loring_smart_roast',
            'loring_smart_roast_auto',
            'virtual_loring_smart_roast',
        ]);
    });

    it('ignores other machines and a payload with no auto channel', () => {
        const detector = createMachineAutoDetector();
        expect(push(detector, 'standby', 0, 'giesen_w6a').event).toBeNull();
        expect(push(detector, 'standby', 1, 'giesen_w6a').event).toBeNull();
        expect(push(detector, 'standby', undefined).event).toBeNull();
        expect(push(detector, 'roasting', 0, 'giesen_w6a').suppressTemperatureDrop).toBe(false);
    });

    it('reads only a finite auto_status value', () => {
        expect(autoStatusFromReadings(undefined)).toBeUndefined();
        expect(autoStatusFromReadings([{ id: 'inlet', value: 180 }])).toBeUndefined();
        expect(autoStatusFromReadings([{ id: 'auto_status', value: null }])).toBeNull();
        expect(autoStatusFromReadings([{ id: 'auto_status', value: 1 }])).toBe(1);
    });
});
