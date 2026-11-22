import { create } from 'zustand';

export type DoorKind = 'fill' | 'discharge';

/** A typed door target. It applies only while the same reference is selected; null key = no reference. */
type DoorTargetOverride = { referenceKey: string | null; bt: number };

type DoorTargetState = Record<DoorKind, DoorTargetOverride | null> & {
    setOverride: (door: DoorKind, override: DoorTargetOverride | null) => void;
};

// ponytail: session only. Choosing another reference already resets it, so persisting adds nothing yet.
export const useDoorTargetStore = create<DoorTargetState>()((set) => ({
    fill: null,
    discharge: null,
    setOverride: (door, override) => set({ [door]: override }),
}));

export type DoorTargetSource = 'reference' | 'manual';

/** Typed value for this reference, else the reference's recorded temperature, else nothing. */
export const resolveDoorTarget = (
    override: DoorTargetOverride | null,
    referenceKey: string | null,
    referenceBt: number | null,
): { bt: number | null; source: DoorTargetSource | null } => {
    if (override && override.referenceKey === referenceKey) return { bt: override.bt, source: 'manual' };
    if (referenceBt != null && Number.isFinite(referenceBt)) return { bt: referenceBt, source: 'reference' };
    return { bt: null, source: null };
};
