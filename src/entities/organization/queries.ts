import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { organizationApi } from './api';
import type { MineOrg, OrgMembership } from './types';

export const organizationKeys = {
    all: ['organizations'] as const,
    mine: (userId: string) => [...organizationKeys.all, 'mine', userId] as const,
    memberships: (userId: string) => [...organizationKeys.all, 'memberships', userId] as const,
    workspaceMembers: (ownerId: string) => [...organizationKeys.all, 'workspace-members', ownerId] as const,
};

export function invalidateOrganizationQueries(qc: ReturnType<typeof useQueryClient>) {
    // Prefix invalidation covers mine + memberships (and future org keys).
    void qc.invalidateQueries({ queryKey: organizationKeys.all });
}

export const useMyOrganization = (userId: string) =>
    useQuery({
        queryKey: organizationKeys.mine(userId),
        queryFn: () => organizationApi.getMine(userId),
        enabled: !!userId,
    });

export const useWorkspaceMembers = (ownerId: string) =>
    useQuery({
        queryKey: organizationKeys.workspaceMembers(ownerId),
        queryFn: () => organizationApi.listWorkspaceMembers(ownerId),
        enabled: !!ownerId,
    });

export const useMyMemberships = (userId: string) =>
    useQuery({
        queryKey: organizationKeys.memberships(userId),
        queryFn: () => organizationApi.listMemberships(userId),
        enabled: !!userId,
    });

/** Team settings map every failure to an inline message (`mapInviteError`) — no global toast. */
const inlineErrorMeta = { silentError: true } as const;

export const useCreateOrgInvite = () => {
    const qc = useQueryClient();
    return useMutation({
        mutationFn: (token: string) => organizationApi.createInvite(token),
        meta: { ...inlineErrorMeta, feature: 'organization', rpc: 'create_org_invite' },
        onSuccess: () => invalidateOrganizationQueries(qc),
    });
};

export const useRedeemOrgInvite = () => {
    const qc = useQueryClient();
    return useMutation({
        mutationFn: (token: string) => organizationApi.redeemInvite(token),
        meta: { ...inlineErrorMeta, feature: 'organization', rpc: 'redeem_org_invite' },
        onSuccess: () => invalidateOrganizationQueries(qc),
    });
};

export const useRemoveOrgMember = () => {
    const qc = useQueryClient();
    return useMutation({
        mutationFn: ({ orgId, memberId }: { orgId: string; memberId: string }) =>
            organizationApi.removeMember(orgId, memberId),
        meta: { ...inlineErrorMeta, feature: 'organization', rpc: 'remove_org_member' },
        onSuccess: () => invalidateOrganizationQueries(qc),
    });
};

export const useRevokeOrgInvite = () => {
    const qc = useQueryClient();
    return useMutation({
        mutationFn: (inviteId: string) => organizationApi.revokeInvite(inviteId),
        meta: { ...inlineErrorMeta, feature: 'organization', rpc: 'revoke_org_invite' },
        onSuccess: () => invalidateOrganizationQueries(qc),
    });
};

export type { MineOrg, OrgMembership };
