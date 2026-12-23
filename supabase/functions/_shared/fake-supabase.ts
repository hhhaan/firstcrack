/** Test double only: an in-memory table set behind the few PostgREST filters the cupping and order handlers use. */
type Row = Record<string, unknown>;
export type Tables = Record<string, Row[]>;

const UNIQUE: Record<string, string[]> = { cupping_participants: ['invite_id', 'cupped_by'] };

export function fakeSupabase(tables: Tables, rpc: (name: string, args: Row) => unknown = () => null) {
    let nextId = 1;

    const from = (table: string) => {
        const filters: Array<(row: Row) => boolean> = [];
        let mode: 'select' | 'insert' | 'update' = 'select';
        let values: Row = {};

        const run = (): { data: Row[]; error: { code: string } | null } => {
            tables[table] ??= [];
            const rows = tables[table];
            if (mode === 'insert') {
                const key = UNIQUE[table];
                if (key && rows.some((r) => key.every((k) => r[k] === values[k])))
                    return { data: [], error: { code: '23505' } };
                const row = { id: `${table}-${nextId++}`, published_at: null, ...values };
                rows.push(row);
                return { data: [row], error: null };
            }
            const hit = rows.filter((r) => filters.every((f) => f(r)));
            if (mode === 'update') for (const r of hit) Object.assign(r, values);
            return { data: hit.map((r) => ({ ...r })), error: null };
        };
        const one = async () => {
            const { data, error } = run();
            return { data: data[0] ?? null, error };
        };
        const where = (f: (row: Row) => boolean) => {
            filters.push(f);
            return query;
        };
        const query = {
            select: () => query,
            order: () => query,
            limit: () => query,
            insert: (row: Row) => {
                mode = 'insert';
                values = row;
                return query;
            },
            update: (row: Row) => {
                mode = 'update';
                values = row;
                return query;
            },
            eq: (column: string, value: unknown) => where((r) => r[column] === value),
            is: (column: string, value: unknown) => where((r) => (r[column] ?? null) === value),
            in: (column: string, list: unknown[]) => where((r) => list.includes(r[column])),
            lt: (column: string, value: number) => where((r) => Number(r[column]) < value),
            maybeSingle: one,
            single: one,
            // biome-ignore lint/suspicious/noThenProperty: PostgREST builders are awaited directly.
            then: (resolve: (value: ReturnType<typeof run>) => unknown) => Promise.resolve(run()).then(resolve),
        };
        return query;
    };

    return { from, rpc: async (name: string, args: Row) => ({ data: rpc(name, args), error: null }) };
}
