/** PostgREST `max_rows` in supabase/config.toml. A single select silently drops the rest. */
export const POSTGREST_MAX_ROWS = 1000;

/** Every row of a query, page by page. The query needs a stable order. */
export const fetchAllRows = async <T>(
    queryPage: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: unknown }>,
): Promise<T[]> => {
    const out: T[] = [];
    let from = 0;
    for (;;) {
        const { data, error } = await queryPage(from, from + POSTGREST_MAX_ROWS - 1);
        if (error) throw error;
        const page = data ?? [];
        out.push(...page);
        if (page.length < POSTGREST_MAX_ROWS) return out;
        from += POSTGREST_MAX_ROWS;
    }
};
