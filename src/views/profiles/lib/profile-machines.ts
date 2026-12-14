import type { Machine } from '@entities/machine';
import type { RoastProfile } from '@shared/types/database.types';

type ProfileMachineFields = Pick<RoastProfile, 'machine_id' | 'machine_name'>;

/** Every filter value but this one is a machine id. */
export const ALL_MACHINES = 'all';

export type ProfileMachineOption = { name: string; count: number };

/**
 * Machines the listed profiles were made on, as filter options keyed by machine id, with how many of
 * the profiles each holds. A machine still registered here shows its current name; one removed since
 * keeps the name saved on the profile.
 */
export const profileMachineOptions = (
    profiles: readonly ProfileMachineFields[],
    machines: readonly Pick<Machine, 'id' | 'name'>[],
): Map<string, ProfileMachineOption> => {
    const names = new Map(machines.map((machine) => [machine.id, machine.name]));
    const options = new Map<string, ProfileMachineOption>();
    for (const profile of profiles) {
        const id = profile.machine_id;
        if (!id) continue;
        const option = options.get(id);
        if (option) {
            option.count += 1;
            continue;
        }
        options.set(id, { name: names.get(id)?.trim() || profile.machine_name?.trim() || id, count: 1 });
    }
    return new Map([...options].sort(([, a], [, b]) => a.name.localeCompare(b.name)));
};

/** A machine filter keeps only that machine's profiles. Profiles with no machine show under all machines. */
export const matchesProfileMachine = (profile: ProfileMachineFields, filter: string): boolean =>
    filter === ALL_MACHINES || profile.machine_id === filter;
