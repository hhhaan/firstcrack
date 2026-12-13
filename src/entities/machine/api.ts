import { supabase } from '@shared/lib/supabase';

export type MachineIncidentAlertBody = {
    incident_id: string;
    outcome: 'opened' | 'prolonged' | 'recovered';
    reason: 'stale' | 'null' | 'poll_error' | 'reconnecting' | 'disconnected';
    elapsed_ms: number;
    workspace_owner_id: string;
    sidecar_incident_id?: string;
};

/** Only explicit preclaim server failures can retry an HTTP response. */
export const notifyMachineIncident = async (body: MachineIncidentAlertBody, signal: AbortSignal) => {
    const result = await supabase.functions.invoke('notify-machine-incident', { body, signal });
    if (!result.error) return 'delivered' as const;
    const response = result.error.context;
    if (!(response instanceof Response)) return 'retry' as const;
    const payload = await response.json().catch(() => null);
    return response.status === 503 && payload?.retryable === true ? ('retry' as const) : ('stop' as const);
};
