import { getAuthenticatedUser, resolveWorkspaceOwner, serviceClient } from '../_shared/auth.ts';
import { serveWithSentry } from '../_shared/sentry.ts';
import { createHandler, postMachineSlack } from './handler.ts';

serveWithSentry('notify-machine-incident', createHandler({
    getAuthenticatedUser,
    resolveWorkspaceOwner,
    webhook: () => Deno.env.get('MACHINE_SLACK_WEBHOOK_URL'),
    send: postMachineSlack,
    businessName: async (owner) => {
        const { data, error } = await serviceClient().from('profiles').select('business_name').eq('id', owner).maybeSingle();
        if (error) throw new Error('workspace_lookup_failed');
        return typeof data?.business_name === 'string' ? data.business_name : null;
    },
    claim: async (actor, owner, incident) => {
        const { data, error } = await serviceClient().rpc('claim_machine_incident_notification', {
            p_actor_id: actor, p_workspace_owner_id: owner,
            p_incident_id: incident.incident_id, p_outcome: incident.outcome,
        });
        if (error) throw new Error('incident_claim_failed');
        return typeof data === 'string' ? data : 'invalid_response';
    },
}));
