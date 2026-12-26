import { useAuthStore } from '@shared/store/auth';
import { resolveWorkspaceOwnerId, useWorkspaceStore } from '@shared/store/workspace';
import { useEffect, useMemo } from 'react';
import { useMyMemberships } from './queries';
import type { OrgMembership } from './types';

// One reference while memberships are absent (logged out, loading, error). A fresh `[]` per
// render re-ran the owner-plan sync below every render and looped AppShell (1.3.29 blank window).
const NO_MEMBERSHIPS: OrgMembership[] = [];

/**
 * Active workspace owner id for data queries (self or team owner).
 * Until memberships load, a foreign activeOwnerId yields empty workspaceOwnerId
 * so queries/writes do not briefly hit the personal workspace.
 * A failed read is not evidence of lost membership: the stored owner stays selected (RLS still
 * guards it) and only a successful read without that owner resets to personal.
 */
export function useActiveWorkspace() {
    const authUserId = useAuthStore((s) => s.user?.id ?? '');
    const activeOwnerId = useWorkspaceStore((s) => s.activeOwnerId);
    const setActiveOwner = useWorkspaceStore((s) => s.setActiveOwner);
    const setOwnerPlans = useWorkspaceStore((s) => s.setOwnerPlans);
    const {
        data: membershipsData,
        isFetched: membershipsFetched,
        isError: membershipsError,
    } = useMyMemberships(authUserId);
    const memberships = membershipsData ?? NO_MEMBERSHIPS;

    const membershipsReady = !authUserId || membershipsFetched || membershipsError;
    // Only a successful read says who the user belongs to. Keyed on data, not isError: a refetch
    // after a failure goes back to pending with isFetched still true.
    const membershipsKnown = membershipsData !== undefined;
    const membershipOwnerIds = useMemo(() => memberships.map((m) => m.owner_id), [memberships]);

    const needsMembershipCheck = !!authUserId && !!activeOwnerId && activeOwnerId !== authUserId;

    const workspaceOwnerId = useMemo(() => {
        if (!authUserId) return '';
        if (!activeOwnerId || activeOwnerId === authUserId) return authUserId;
        // Foreign workspace: block until memberships resolve (avoid self fallback flash)
        if (!membershipsReady) return '';
        if (!membershipsKnown) return activeOwnerId;
        return resolveWorkspaceOwnerId(activeOwnerId, authUserId, membershipOwnerIds);
    }, [activeOwnerId, authUserId, membershipOwnerIds, membershipsReady, membershipsKnown]);

    const isWorkspaceReady = !!authUserId && (!needsMembershipCheck || membershipsReady) && !!workspaceOwnerId;

    // Reset stale activeOwnerId only after a successful read (never on a failed one)
    useEffect(() => {
        if (!membershipsKnown || !authUserId || !activeOwnerId) return;
        if (activeOwnerId === authUserId) return;
        if (!membershipOwnerIds.includes(activeOwnerId)) {
            setActiveOwner(null);
        }
    }, [authUserId, activeOwnerId, membershipOwnerIds, membershipsKnown, setActiveOwner]);

    // Hydrate host plans for feature inheritance (shared store — useFeature must not import entities).
    // A failed read keeps the last known (persisted) plans; signing out still clears them.
    useEffect(() => {
        if (!membershipsReady || (authUserId && !membershipsKnown)) return;
        const plans: Record<string, string> = {};
        for (const m of memberships) {
            // Always register membership keys so foreign resolve does not fall back to self.
            plans[m.owner_id] = m.owner_plan;
        }
        setOwnerPlans(plans);
    }, [authUserId, memberships, membershipsKnown, membershipsReady, setOwnerPlans]);

    const isForeignWorkspace = isWorkspaceReady && workspaceOwnerId !== authUserId;

    return {
        authUserId,
        workspaceOwnerId,
        activeOwnerId,
        setActiveOwner,
        memberships,
        isForeignWorkspace,
        isWorkspaceReady,
    };
}
