/** Runs `pnpm check:registry` so a stale generated preset copy also fails the test suite. */
import { execFileSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const CLI = join(dirname(fileURLToPath(import.meta.url)), '../../../scripts/gen-roaster-registry.mjs');

describe('roaster registry generated copy', () => {
    it('matches src-tauri/sidecar/roaster_registry.py', () => {
        try {
            execFileSync(process.execPath, [CLI, '--check'], { encoding: 'utf8' });
        } catch (e) {
            const err = e as { stdout?: string; stderr?: string; message: string };
            expect.fail(`check:registry failed\n${err.stdout ?? ''}${err.stderr ?? err.message}`);
        }
    });
});
