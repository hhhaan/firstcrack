import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

// pg_net calls without `timeout_milliseconds` fall back to the extension default (a few seconds),
// shorter than an Edge Function's own budget: cron then records a timeout for a run that is still
// going, and nobody reads the response. docs/agent/network-resilience.md.
//
// Migrations up to this one predate the rule and are history; fix them in a new migration.
export const GRANDFATHERED_THROUGH = '20261214130000';

const CALL = /\bnet\s*\.\s*http_(?:post|get|delete)\s*\(/gi;

function stripLineComments(sql) {
    return sql.replace(/--[^\n]*/g, '');
}

/** Return the text of each pg_net call's argument list that has no `timeout_milliseconds`. */
export function httpCallsWithoutTimeout(sql) {
    const text = stripLineComments(sql);
    const missing = [];
    for (const match of text.matchAll(CALL)) {
        const start = match.index + match[0].length;
        let depth = 1;
        let quoted = false;
        let i = start;
        for (; i < text.length && depth > 0; i++) {
            const ch = text[i];
            if (ch === "'") quoted = !quoted;
            else if (!quoted && ch === '(') depth++;
            else if (!quoted && ch === ')') depth--;
        }
        if (depth > 0) throw new Error(`Unterminated ${match[0].trim()} call`);
        const args = text.slice(start, i - 1);
        if (!/\btimeout_milliseconds\s*:=/i.test(args)) missing.push(match[0].replace(/\s+/g, ''));
    }
    return missing;
}

export function isGrandfathered(file) {
    return file.slice(0, GRANDFATHERED_THROUGH.length) <= GRANDFATHERED_THROUGH;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
    const directory = process.argv[2] ?? 'supabase/migrations';
    const files = readdirSync(directory)
        .filter((file) => file.endsWith('.sql') && !isGrandfathered(file))
        .sort();
    for (const file of files) {
        try {
            const missing = httpCallsWithoutTimeout(readFileSync(join(directory, file), 'utf8'));
            if (missing.length) {
                throw new Error(
                    `${missing.join(', ')} without timeout_milliseconds. Set it longer than the target's budget (docs/agent/network-resilience.md).`,
                );
            }
        } catch (error) {
            console.error(`${file}: ${error.message}`);
            process.exitCode = 1;
        }
    }
}
