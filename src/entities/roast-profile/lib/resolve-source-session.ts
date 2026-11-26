export type SourceSessionSnapshot = {
    tsv_path: string | null;
    bbp_tsv_path?: string | null;
    bbp_seconds?: number | null;
    /** roast_sessions.events jsonb — 조인에 events를 안 실은 호출자는 생략 */
    events?: unknown;
    /** History-edited Heat set plan; NULL = recorded TSV. */
    heater_events?: unknown;
    /** Saved-record duration. Replay uses it only when the Drop mark is missing. */
    duration_seconds?: number | null;
    machine_id?: string | null;
    machine_roaster_key?: string | null;
    /** Green charge / roasted output of the reference batch, grams. */
    weight_grams?: number | null;
    output_weight_grams?: number | null;
};

type SourceSessionJoin = SourceSessionSnapshot | SourceSessionSnapshot[] | null | undefined;

export const resolveSourceSession = (sourceSession: SourceSessionJoin): SourceSessionSnapshot | null => {
    if (!sourceSession) return null;
    if (Array.isArray(sourceSession)) return sourceSession[0] ?? null;
    return sourceSession;
};

/**
 * Batch weight (kg) and loss (%) read off the reference batch. A profile's own batch_size_kg /
 * loss_pct win over these; blank profile fields follow the reference batch.
 */
export const referenceBatchDefaults = (
    session: Pick<SourceSessionSnapshot, 'weight_grams' | 'output_weight_grams'> | null | undefined,
): { batchSizeKg: number | null; lossPct: number | null } => {
    const green = session?.weight_grams ?? 0;
    const output = session?.output_weight_grams ?? 0;
    return {
        batchSizeKg: green > 0 ? green / 1000 : null,
        lossPct: green > 0 && output > 0 && output <= green ? Math.round(((green - output) / green) * 1000) / 10 : null,
    };
};

/** Heat set of the source roast record. The profile does not keep a second plan. */
export const profileHeaterEvents = (
    profile: { heater_events?: unknown; source_session?: SourceSessionJoin } | null | undefined,
): unknown => resolveSourceSession(profile?.source_session)?.heater_events ?? null;
