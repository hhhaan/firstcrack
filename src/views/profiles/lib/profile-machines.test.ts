import { describe, expect, it } from 'vitest';
import { ALL_MACHINES, matchesProfileMachine, profileMachineOptions } from './profile-machines';

describe('profile machine filter', () => {
    const profiles = [
        { machine_id: 'w6', machine_name: 'Old W6 name' },
        { machine_id: 'r60', machine_name: 'R60' },
        { machine_id: 'w6', machine_name: 'Old W6 name' },
        { machine_id: null, machine_name: null },
        { machine_id: 'gone', machine_name: 'Sold roaster' },
    ];

    it('lists each machine once, by its current name, sorted, with its profile count', () => {
        const options = profileMachineOptions(profiles, [{ id: 'w6', name: 'W6' }]);
        expect([...options]).toEqual([
            ['r60', { name: 'R60', count: 1 }],
            ['gone', { name: 'Sold roaster', count: 1 }],
            ['w6', { name: 'W6', count: 2 }],
        ]);
    });

    it('keeps only the chosen machine, and everything under all machines', () => {
        expect(profiles.filter((p) => matchesProfileMachine(p, 'w6'))).toHaveLength(2);
        expect(profiles.filter((p) => matchesProfileMachine(p, ALL_MACHINES))).toHaveLength(profiles.length);
    });
});
