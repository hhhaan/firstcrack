import { create } from 'zustand';
import { persist } from 'zustand/middleware';

/**
 * null activeOwnerId = self.
 * If active id is not self and not in membershipOwnerIds → fall back to self.
 */
export function resolveWorkspaceOwnerId(
    activeOwnerId: string | null,
    authUserId: string,
    membershipOwnerIds: readonly string[],
): string {
    if (!activeOwnerId || activeOwnerId === authUserId) return authUserId;
    if (membershipOwnerIds.includes(activeOwnerId)) return activeOwnerId;
    return authUserId;
}

function samePlans(a: Record<string, string>, b: Record<string, string>): boolean {
    const keys = Object.keys(a);
    return keys.length === Object.keys(b).length && keys.every((k) => a[k] === b[k]);
}

interface WorkspaceState {
    activeOwnerId: string | null;
    setActiveOwner: (id: string | null) => void;
    /** Host plans for foreign workspaces the user belongs to (persisted: gates when the membership read fails). */
    ownerPlanById: Record<string, string>;
    setOwnerPlans: (plans: Record<string, string>) => void;
}

export const useWorkspaceStore = create<WorkspaceState>()(
    persist(
        (set) => ({
            activeOwnerId: null,
            setActiveOwner: (id) => set({ activeOwnerId: id }),
            ownerPlanById: {},
            // Same map → no write. A fresh-but-equal object would re-render every subscriber and,
            // from a sync effect, loop the tree (1.3.28/1.3.29 Maximum update depth).
            setOwnerPlans: (plans) => set((s) => (samePlans(s.ownerPlanById, plans) ? s : { ownerPlanById: plans })),
        }),
        {
            name: 'fc_workspace',
            partialize: (s) => ({ activeOwnerId: s.activeOwnerId, ownerPlanById: s.ownerPlanById }),
        },
    ),
);
