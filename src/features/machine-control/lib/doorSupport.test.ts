import { ROASTER_REGISTRY } from '@entities/machine';
import { expect, it } from 'vitest';
import { supportsCoolingControls, supportsDischargeOpen } from './replay';

const keysWhere = (test: (key: string) => boolean) => Object.keys(ROASTER_REGISTRY).filter(test).sort();

// Mirrors the sidecar's list in tests/test_machine_capability.py: a preset copied from another must not pick up its doors.
const DOORS = ['giesen_w30a_pro', 'giesen_w45a_w60a', 'virtual', 'virtual_giesen_w45a_w60a'];

it('offers door commands on exactly these presets', () => {
    expect(keysWhere(supportsDischargeOpen)).toEqual(DOORS);
});

it('offers the cooling fan and stirrer on those and the classic Giesens', () => {
    const cooling = [
        'giesen_standard',
        'giesen_w1',
        'giesen_w15a',
        'giesen_w15e',
        'giesen_w30a',
        'virtual_giesen_standard',
        'virtual_giesen_w1',
    ];
    expect(keysWhere(supportsCoolingControls)).toEqual([...DOORS, ...cooling].sort());
});

it.each([null, undefined, '', 'unknown_roaster', 'constructor'])('offers neither on %s', (key) => {
    expect([supportsDischargeOpen(key), supportsCoolingControls(key)]).toEqual([false, false]);
});
