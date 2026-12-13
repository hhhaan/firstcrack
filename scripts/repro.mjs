import { spawn } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadRecording } from './repro-input.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));

export function parseArgs(args) {
    const headed = args.includes('--headed');
    const sources = args.filter((arg) => arg !== '--headed');
    if (sources.length !== 1 || sources[0].startsWith('-')) {
        throw new Error('Usage: pnpm repro <event-id|local.json.gz> [--headed]');
    }
    return { source: sources[0], headed };
}

export function isolatedEnv(env = process.env) {
    const allowed = [
        'PATH',
        'HOME',
        'TMPDIR',
        'TEMP',
        'TMP',
        'SystemRoot',
        'WINDIR',
        'USERPROFILE',
        'DISPLAY',
        'WAYLAND_DISPLAY',
        'XDG_RUNTIME_DIR',
        'PLAYWRIGHT_BROWSERS_PATH',
    ];
    return Object.fromEntries(allowed.filter((key) => env[key] !== undefined).map((key) => [key, env[key]]));
}

export async function main(args = process.argv.slice(2)) {
    const { source, headed } = parseArgs(args);
    const recording = await loadRecording(source);
    const temporary = await mkdtemp(path.join(os.tmpdir(), 'first-crack-repro-'));
    const artifacts = path.join(root, 'artifacts', path.basename(temporary));
    let child;
    let killTimer;
    const stop = () => {
        if (!child?.pid || child.exitCode !== null) return;
        const kill = (signal) => {
            try {
                if (process.platform === 'win32') child.kill(signal);
                else process.kill(-child.pid, signal);
            } catch (error) {
                if (error.code !== 'ESRCH') throw error;
            }
        };
        kill('SIGTERM');
        killTimer ??= setTimeout(() => kill('SIGKILL'), 5_000).unref();
    };
    process.once('SIGINT', stop);
    process.once('SIGTERM', stop);
    try {
        await mkdir(artifacts, { recursive: true, mode: 0o700 });
        const input = path.join(temporary, 'recording.json');
        await writeFile(input, JSON.stringify(recording), { mode: 0o600 });
        console.log(`Replaying ${recording.event}: ${recording.frames.length} frames, ${recording.frames.at(-1).t}ms.`);
        console.log('Mock transport through the real app; this does not reproduce physical hardware.');
        const cli = path.join(root, 'node_modules', '@playwright', 'test', 'cli.js');
        const code = await new Promise((resolve, reject) => {
            child = spawn(
                process.execPath,
                [cli, 'test', '--config', 'e2e/repro/playwright.config.mjs', ...(headed ? ['--headed'] : [])],
                {
                    cwd: root,
                    detached: process.platform !== 'win32',
                    env: {
                        ...isolatedEnv(),
                        REPRO_INPUT: input,
                        REPRO_ARTIFACTS: artifacts,
                        VITE_SUPABASE_URL: 'https://e2e.supabase.local',
                        VITE_SUPABASE_ANON_KEY: 'e2e-anon-key',
                        VITE_E2E: '1',
                    },
                    stdio: ['ignore', 'pipe', 'pipe'],
                },
            );
            // Runner diagnostics can include request bodies; persist only our bounded summary and screenshots.
            child.stdout.resume();
            child.stderr.resume();
            child.once('error', reject);
            child.once('close', (status) => resolve(status ?? 1));
        });
        let report;
        try {
            report = JSON.parse(await readFile(path.join(artifacts, 'summary.json'), 'utf8'));
        } catch {
            throw new Error(
                `Replay failed before completion. Check Chromium is installed (pnpm exec playwright install chromium). Artifacts: ${artifacts}`,
            );
        }
        console.log(
            `Outcome: ${report.outcome}; app sampled ${report.sampledFrames}/${report.frames} frames, ${report.temperatureRequests} temperature requests.`,
        );
        console.log(`Report and screenshots: ${artifacts}`);
        if (code !== 0)
            throw new Error(
                `Replay check failed while ${report.stage}; see summary.json and failure.png in the artifact directory.`,
            );
    } finally {
        clearTimeout(killTimer);
        process.removeListener('SIGINT', stop);
        process.removeListener('SIGTERM', stop);
        await rm(temporary, { recursive: true, force: true });
    }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
    main().catch((error) => {
        console.error(error instanceof Error ? error.message : 'Replay failed.');
        process.exitCode = 1;
    });
}
