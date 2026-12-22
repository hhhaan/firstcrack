import { supabase } from '@shared/lib/supabase';

export type RoastQcDecision = 'pass' | 'fail';

/** The current QC decision of one saved roast (the latest event of its history). */
export type RoastQcState = {
    session_id: string;
    decision: RoastQcDecision;
    reason: string | null;
    created_at: string;
};

export const ROAST_QC_ERRORS = [
    'qc_no_inbound',
    'qc_reason_required',
    'qc_event_conflict',
    'roast_qc_failed',
    'access_denied',
] as const;
export type RoastQcError = (typeof ROAST_QC_ERRORS)[number];

export const roastQcErrorCode = (error: unknown): RoastQcError | null => {
    const message = (error as { message?: unknown } | null)?.message;
    return typeof message === 'string' && (ROAST_QC_ERRORS as readonly string[]).includes(message)
        ? (message as RoastQcError)
        : null;
};

export type RecordRoastQcInput = {
    sessionId: string;
    decision: RoastQcDecision;
    reason?: string;
};

export const roastQcApi = {
    /** Latest decision per roast; roasts never judged are absent. */
    current: async (sessionIds: readonly string[]): Promise<RoastQcState[]> => {
        if (sessionIds.length === 0) return [];
        const { data, error } = await supabase
            .from('roast_qc_events')
            .select('session_id, decision, reason, created_at, seq')
            .in('session_id', [...sessionIds])
            .order('seq', { ascending: false });
        if (error) throw error;
        const latest = new Map<string, RoastQcState>();
        for (const row of data) {
            if (latest.has(row.session_id)) continue;
            if (row.decision !== 'pass' && row.decision !== 'fail') continue;
            latest.set(row.session_id, {
                session_id: row.session_id,
                decision: row.decision,
                reason: row.reason,
                created_at: row.created_at,
            });
        }
        return [...latest.values()];
    },

    /**
     * One decision through record_roast_qc: a fail writes off the roast's roasted inbound and a
     * pass after a fail books it back, in the same transaction. `eventId` makes a retry a replay.
     */
    record: async (eventId: string, input: RecordRoastQcInput): Promise<{ stockAfter: number | null }> => {
        const { data, error } = await supabase.rpc('record_roast_qc', {
            p_event_id: eventId,
            p_session_id: input.sessionId,
            p_decision: input.decision,
            ...(input.reason ? { p_reason: input.reason } : {}),
        });
        if (error) throw error;
        // Below zero: the coffee was already packaged or blended when it failed.
        return { stockAfter: (data as { stock_after?: number | null } | null)?.stock_after ?? null };
    },
};
