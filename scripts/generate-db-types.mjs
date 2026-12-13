import { spawnSync } from 'node:child_process';
import { closeSync, mkdtempSync, openSync, renameSync, rmSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { appendDbAliases } from './append-db-aliases.mjs';

const destination = 'src/shared/types/database.types.ts';
// Keep the replacement on the same filesystem so readers only see a complete file.
const directory = mkdtempSync('src/shared/types/.database-types-');
const temporary = join(directory, 'database.types.ts');
try {
    const output = openSync(temporary, 'w');
    let result;
    try {
        result = spawnSync('supabase', ['gen', 'types', 'typescript', '--linked'], {
            stdio: ['ignore', output, 'inherit'],
        });
    } finally {
        closeSync(output);
    }
    if (result.error) throw result.error;
    if (result.status !== 0) throw new Error('Supabase type generation failed');
    if (statSync(temporary).size === 0) throw new Error('Supabase type generation returned no types');
    appendDbAliases(temporary);
    renameSync(temporary, destination);
} catch (error) {
    console.error(error.message);
    process.exitCode = 1;
} finally {
    rmSync(directory, { recursive: true, force: true });
}
