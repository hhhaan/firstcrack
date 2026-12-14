import type { Machine } from '@entities/machine';
import type { RoastProfile } from '@shared/types/database.types';

type ProfileMachineFields = Pick<RoastProfile, 'machine_id' | 'machine_name'>;

/** Every filter value but this one is a machine id. */
export const ALL_MACHINES = 'all';

/**
 * Machines the listed profiles were made on, as filter options keyed by machine id. A machine still
 * registered here shows its current name; one removed since keeps the name saved on the profile.
 */
export const profileMachineOptions = (
    profiles: readonly ProfileMachineFields[],
    machines: readonly Pick<Machine, 'id' | 'name'>[],
): Map<string, string> => {
    const names = new Map(machines.map((machine) => [machine.id, machine.name]));
    const options = new Map<string, string>();
    for (const profile of profiles) {
        const id = profile.machine_id;
        if (!id || options.has(id)) continue;
        options.set(id, names.get(id)?.trim() || profile.machine_name?.trim() || id);
    }
    return new Map([...options].sort(([, a], [, b]) => a.localeCompare(b)));
};

/** A machine filter keeps only that machine's profiles. Profiles with no machine show under all machines. */
export const matchesProfileMachine = (profile: ProfileMachineFields, filter: string): boolean =>
    filter === ALL_MACHINES || profile.machine_id === filter;
