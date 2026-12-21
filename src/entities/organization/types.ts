import type { Database } from '@shared/types/database.types';

export type OrgRole = 'admin' | 'member';

export type Organization = Database['public']['Tables']['organizations']['Row'];
export type OrganizationInvite = Database['public']['Tables']['organization_invites']['Row'];

export type OrganizationMember = Database['public']['Tables']['organization_members']['Row'] & {
    role: OrgRole;
    display_name?: string | null;
    business_name?: string | null;
    email?: string | null;
};

export type OrgMembership = {
    org_id: string;
    role: OrgRole;
    owner_id: string;
    org_name: string;
    owner_business_name: string | null;
    owner_display_name: string | null;
    /** Workspace host plan — members inherit this for workspace features. */
    owner_plan: string;
};

export type MineOrg = Organization & {
    members: OrganizationMember[];
    invites: OrganizationInvite[];
};

/** A workspace member as work assignment needs it: id and display names, never contact details. */
export type WorkspaceMember = { user_id: string; display_name: string | null; business_name: string | null };
