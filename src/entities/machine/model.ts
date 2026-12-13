import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import { ROASTER_REGISTRY } from './roasterRegistry';
import type { Machine } from './types';

const uid = (): string => `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;

export const VIRTUAL_ID = '__virtual__';
export const VIRTUAL_READONLY_ID = '__virtual_readonly__';

// Keep the existing picker labels where they differ from the preset display name.
const SIMULATOR_LABELS: Record<string, Partial<Pick<Machine, 'name' | 'displayName'>>> = {
    virtual: { name: 'Virtual Machine', displayName: 'Virtual Machine' },
    virtual_readonly: { name: 'Virtual Machine (read only)', displayName: 'Virtual Machine (read only)' },
    virtual_giesen_standard: { name: 'Giesen W6A (가상)' },
    virtual_aillio_r2: { name: 'Aillio Bullet R2 (가상)' },
};

const SEEDED_SIMULATORS: Machine[] = Object.entries(ROASTER_REGISTRY)
    .filter(([, def]) => def.protocol === 'virtual')
    .map(([roasterKey, def]) => ({
        id: `__${roasterKey}__`,
        name: def.display_name.replace(/^가상 머신 \((.*)\)$/, '$1 (가상)'),
        roasterKey,
        displayName: def.display_name,
        brand: def.brand,
        models: [...def.models],
        protocol: def.protocol,
        connectionParams: {},
        // Emulated adapters are read-only, even when their presets expose heat feedback.
        capabilities: roasterKey === 'virtual' || def.default_params.emulates ? [] : [...def.capabilities],
        createdAt: '2024-01-01T00:00:00.000Z',
        ...SIMULATOR_LABELS[roasterKey],
    }));

const SIMULATOR_IDS = new Set(SEEDED_SIMULATORS.map((machine) => machine.id));

/** Seeded by the app. Shown only when profiles.simulator_enabled is on. */
export const isSimulatorMachine = (id: string): boolean => SIMULATOR_IDS.has(id);

/** Machine list shown to the user. The store always keeps the virtual rows. */
export function machinesForPicker(machines: Machine[], simulatorEnabled: boolean): Machine[] {
    if (simulatorEnabled) return machines;
    return machines.filter((machine) => !isSimulatorMachine(machine.id));
}

interface MachinesState {
    machines: Machine[];
    addMachine: (draft: Omit<Machine, 'id' | 'createdAt'> & { id?: string }) => Machine;
    importMachines: (
        drafts: Omit<Machine, 'id' | 'createdAt'>[],
        updates?: { id: string; patch: Pick<Machine, 'connectionParams' | 'capabilities'> }[],
    ) => void;
    removeMachine: (id: string) => void;
    updateMachine: (id: string, patch: Partial<Machine>) => void;
}

export const useMachines = create<MachinesState>()(
    persist(
        (set, get) => ({
            machines: SEEDED_SIMULATORS,

            addMachine: (draft) => {
                const machine: Machine = {
                    ...draft,
                    id: draft.id ?? uid(),
                    createdAt: new Date().toISOString(),
                };
                set((s) => ({ machines: [...s.machines, machine] }));
                return machine;
            },

            importMachines: (drafts, updates = []) => {
                const previous = get().machines;
                const added = drafts.map((draft) => ({ ...draft, id: uid(), createdAt: new Date().toISOString() }));
                try {
                    set({
                        machines: [
                            ...previous.map((machine) => {
                                const update = updates.find(({ id }) => id === machine.id);
                                return update ? { ...machine, ...update.patch } : machine;
                            }),
                            ...added,
                        ],
                    });
                } catch (error) {
                    try {
                        set({ machines: previous });
                    } catch {
                        /* Storage remains unavailable. */
                    }
                    throw error;
                }
            },

            removeMachine: (id) => {
                if (isSimulatorMachine(id)) return;
                set((s) => ({ machines: s.machines.filter((m) => m.id !== id) }));
            },

            updateMachine: (id, patch) => {
                set((s) => ({
                    machines: s.machines.map((m) => (m.id === id ? { ...m, ...patch } : m)),
                }));
            },
        }),
        {
            name: 'fc_machines',
            version: 1, // Keep after removing migrate so converted registrations still hydrate.
            migrate: (persisted, version) => {
                const state = persisted as Pick<MachinesState, 'machines'>;
                if (version !== 0) return state;
                const w60 = ROASTER_REGISTRY.giesen_w45a_w60a;
                // shortcut: version-0 Standard is Quest Bean's W60; remove after its v1 migration is confirmed.
                return {
                    ...state,
                    machines: state.machines.map((machine) =>
                        machine.roasterKey === 'giesen_standard'
                            ? {
                                  ...machine,
                                  roasterKey: 'giesen_w45a_w60a',
                                  displayName: w60.display_name,
                                  models: [...w60.models],
                              }
                            : machine,
                    ),
                };
            },
            partialize: (state) => ({
                machines: state.machines.filter((m) => !isSimulatorMachine(m.id)),
            }),
            merge: (persisted, current) => ({
                ...current,
                machines: [...SEEDED_SIMULATORS, ...((persisted as { machines: Machine[] }).machines ?? [])],
            }),
        },
    ),
);
