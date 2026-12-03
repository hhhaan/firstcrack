import type postgres from 'npm:postgres@3.4.9';
import { connection } from '../_shared/mcp-oauth/postgres.ts';
import type { ApiGateway } from './handler.ts';

/**
 * `FIRSTCRACK_API_DATABASE_URL` is a LOGIN role that is a member of `firstcrack_mcp_gateway` only.
 * The shared role check refuses superuser, BYPASSRLS, service_role, authenticated, the MCP owner roles
 * and `firstcrack_api_keys` before the first query. Each call is its own autocommit transaction.
 */
export function apiGateway(url: string): ApiGateway {
    const { sql, ready } = connection(url, 'firstcrack_mcp_gateway');
    return {
        keyHit: async (hash) => {
            await ready();
            const [row] = await sql`select private.api_key_hit(${hash}) as result`;
            return row?.result ?? null;
        },
        read: async (hash, op, args) => {
            await ready();
            const [row] =
                await sql`select private.api_read(${hash}, ${op}, ${sql.json(args as postgres.JSONValue)}::jsonb) as result`;
            return row?.result ?? null;
        },
    };
}
