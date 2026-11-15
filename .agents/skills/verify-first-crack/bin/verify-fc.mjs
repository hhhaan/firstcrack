#!/usr/bin/env node
/**
 * Isolated First Crack verification harness.
 *
 *   node .cursor/skills/verify-first-crack/bin/verify-fc.mjs launch
 *   node .cursor/skills/verify-first-crack/bin/verify-fc.mjs doctor
 *   node .cursor/skills/verify-first-crack/bin/verify-fc.mjs drive <dashboard|beans|history|profiles|roast>
 *   node .cursor/skills/verify-first-crack/bin/verify-fc.mjs cleanup
 *
 * State lives in /tmp/fc-verify/run.json. Proof lives in
 * .cursor/skills/verify-first-crack/proof/<feature>/ and cleanup never deletes it.
 * This process never binds port 9999. Sidecar calls are answered inside Playwright.
 */
import { spawn, spawnSync } from 'node:child_process';
import { mkdirSync, openSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SKILL_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ROOT = path.resolve(SKILL_DIR, '../../..');
const STATE_DIR = '/tmp/fc-verify';
const STATE_PATH = path.join(STATE_DIR, 'run.json');
const PROOF_ROOT = path.join(SKILL_DIR, 'proof');
const CONFIG = path.join(SKILL_DIR, 'playwright.config.ts');
const VITE_PORT = Number(process.env.FC_VERIFY_PORT ?? 4173);
const SUPABASE_URL = 'https://e2e.supabase.local';
const SUPABASE_ANON_KEY = 'e2e-anon-key';

const out = (line) => {
    process.stdout.write(`${line}\n`);
};

const fail = (message, code = 1) => {
    process.stderr.write(`${message}\n`);
    process.exit(code);
};

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const readState = () => {
    try {
        return JSON.parse(readFileSync(STATE_PATH, 'utf8'));
    } catch {
        return null;
    }
};

const pidAlive = (pid) => {
    if (!Number.isInteger(pid) || pid <= 1) return false;
    try {
        process.kill(pid, 0);
        return true;
    } catch {
        return false;
    }
};

const commandOf = (pid) => {
    const result = spawnSync('ps', ['-p', String(pid), '-o', 'command='], { encoding: 'utf8' });
    return result.status === 0 ? result.stdout.trim() : '';
};

const listenPids = (port) => {
    const result = spawnSync('lsof', ['-nP', `-iTCP:${port}`, '-sTCP:LISTEN', '-t'], { encoding: 'utf8' });
    if (result.status !== 0) return [];
    return result.stdout
        .split('\n')
        .map((line) => Number(line.trim()))
        .filter((pid) => Number.isInteger(pid) && pid > 1);
};

const cwdOf = (pid) => {
    const result = spawnSync('lsof', ['-a', '-p', String(pid), '-d', 'cwd', '-Fn'], { encoding: 'utf8' });
    if (result.status !== 0) return '';
    const line = result.stdout.split('\n').find((entry) => entry.startsWith('n'));
    return line ? line.slice(1) : '';
};

const portFree = (port) =>
    new Promise((resolve) => {
        const server = net.createServer();
        server.once('error', () => resolve(false));
        server.listen(port, '127.0.0.1', () => {
            server.close(() => resolve(true));
        });
    });

const signalGroup = (pid, signal) => {
    if (!Number.isInteger(pid) || pid <= 1) return;
    try {
        process.kill(-pid, signal);
    } catch {
        // The pid may not be a process-group leader.
    }
    try {
        process.kill(pid, signal);
    } catch {
        // Already gone.
    }
};

const stopPid = async (pid) => {
    signalGroup(pid, 'SIGTERM');
    for (let i = 0; i < 20; i += 1) {
        if (!pidAlive(pid)) return;
        await sleep(100);
    }
    signalGroup(pid, 'SIGKILL');
};

const packageVersion = () => JSON.parse(readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version;

const tauriVersion = () => {
    const raw = readFileSync(path.join(ROOT, 'src-tauri/tauri.conf.json'), 'utf8');
    return JSON.parse(raw).version ?? '';
};

const waitFor = async (label, probe, timeoutMs) => {
    const started = Date.now();
    let last = 'no response';
    while (Date.now() - started < timeoutMs) {
        try {
            const ok = await probe();
            if (ok) return;
        } catch (error) {
            last = error instanceof Error ? error.message : String(error);
        }
        await sleep(400);
    }
    throw new Error(`${label} was not ready: ${last}`);
};

const assertOurPort = async () => {
    if (VITE_PORT === 1420 || VITE_PORT === 9999) {
        fail(`FC_VERIFY_PORT=${VITE_PORT} is reserved. 1420 is the user's Vite port and 9999 is the sidecar.`, 3);
    }
    if (!(await portFree(VITE_PORT))) {
        const pids = listenPids(VITE_PORT);
        const owners = pids.map((pid) => `${pid} ${commandOf(pid)}`).join('; ');
        fail(`127.0.0.1:${VITE_PORT} is already taken (${owners || 'unknown'}). Refusing to attach.`, 3);
    }
};

const spawnDetached = (command, args, logName, extraEnv) => {
    mkdirSync(STATE_DIR, { recursive: true });
    const logPath = path.join(STATE_DIR, logName);
    const logFd = openSync(logPath, 'a');
    const child = spawn(command, args, {
        cwd: ROOT,
        detached: true,
        stdio: ['ignore', logFd, logFd],
        env: { ...process.env, ...extraEnv },
    });
    child.unref();
    if (!child.pid || child.pid <= 1) fail(`failed to spawn ${command}`);
    return { pid: child.pid, logPath };
};

const launch = async () => {
    const existing = readState();
    if (existing && pidAlive(existing.vitePid)) {
        fail(
            `A verification instance is already running (${existing.viteUrl}). Run verify-fc doctor, or verify-fc cleanup before launch.`,
            2,
        );
    }
    if (existing) rmSync(STATE_PATH, { force: true });
    await assertOurPort();

    const version = packageVersion();
    const vite = spawnDetached(
        'pnpm',
        ['exec', 'vite', '--host', '127.0.0.1', '--port', String(VITE_PORT), '--strictPort'],
        'vite.log',
        {
            VITE_SUPABASE_URL: SUPABASE_URL,
            VITE_SUPABASE_ANON_KEY: SUPABASE_ANON_KEY,
            VITE_E2E: '1',
        },
    );

    const state = {
        id: `fc-verify-${Date.now()}`,
        root: ROOT,
        version,
        tauriVersion: tauriVersion(),
        vitePort: VITE_PORT,
        viteUrl: `http://127.0.0.1:${VITE_PORT}`,
        vitePid: vite.pid,
        viteLog: vite.logPath,
        sidecar: 'playwright-route',
        startedAt: new Date().toISOString(),
    };
    mkdirSync(STATE_DIR, { recursive: true });
    writeFileSync(STATE_PATH, `${JSON.stringify(state, null, 2)}\n`);

    try {
        await waitFor(
            'vite',
            async () => {
                const response = await fetch(state.viteUrl);
                const html = await response.text();
                return response.ok && html.includes('First Crack — Roastery Dashboard') && html.includes('id="root"');
            },
            60_000,
        );
    } catch (error) {
        await stopPid(vite.pid);
        rmSync(STATE_PATH, { force: true });
        fail(error instanceof Error ? error.message : String(error));
    }

    state.viteListenPids = listenPids(VITE_PORT);
    writeFileSync(STATE_PATH, `${JSON.stringify(state, null, 2)}\n`);
    out(`ready ${state.viteUrl}`);
    out(`state ${STATE_PATH}`);
    out(`version ${version}`);
    out(`vitePid ${state.vitePid} listen ${state.viteListenPids.join(',')}`);
    out('sidecar not bound; Playwright answers 127.0.0.1:9999 inside the browser');
};

const samePids = (left, right) => {
    const a = [...(left ?? [])].sort((x, y) => x - y);
    const b = [...(right ?? [])].sort((x, y) => x - y);
    return a.length > 0 && a.length === b.length && a.every((pid, index) => pid === b[index]);
};

const doctor = async () => {
    const state = readState();
    if (!state) fail(`No verification instance. Expected ${STATE_PATH}. Run verify-fc launch.`);
    if (!pidAlive(state.vitePid)) fail(`Vite pid ${state.vitePid} is not running. See ${state.viteLog}`);

    const viteListeners = listenPids(state.vitePort);
    if (!samePids(viteListeners, state.viteListenPids)) {
        fail(
            `Port ${state.vitePort} listeners [${viteListeners}] do not match the launched set [${state.viteListenPids}]. Refusing to drive.`,
        );
    }
    if (state.vitePort === 1420 || state.vitePort === 9999) {
        fail(`Recorded port ${state.vitePort} is reserved. Refusing to drive.`);
    }

    const listenerCwd = cwdOf(viteListeners[0]);
    if (listenerCwd !== ROOT && listenerCwd !== state.root) {
        fail(`Vite listener cwd is ${listenerCwd || 'unknown'}, expected ${ROOT}.`);
    }

    const current = packageVersion();
    if (current !== state.version) {
        fail(`Tree version ${current} does not match the launched version ${state.version}. Cleanup and launch again.`);
    }

    const page = await fetch(state.viteUrl);
    const html = await page.text();
    if (!page.ok || !html.includes('First Crack — Roastery Dashboard') || !html.includes('id="root"')) {
        fail(`${state.viteUrl} did not serve the First Crack shell.`);
    }

    const code = await runPlaywright('doctor.spec.ts', null);
    if (code !== 0) fail('Signed-in shell check failed. The sidebar did not appear.', code);
    out(`doctor ok ${state.viteUrl} version ${state.version} tauri ${state.tauriVersion}`);
    out('auth e2e@firstcrack.local via seeded sb-e2e-auth-token (stand-in, not a hosted login)');
    out('sidecar traffic stays inside Playwright; port 9999 was not claimed');
};

const runPlaywright = (spec, proofDir) =>
    new Promise((resolve) => {
        const state = readState();
        const env = {
            ...process.env,
            FC_VERIFY_URL: state?.viteUrl ?? '',
        };
        if (proofDir) env.FC_VERIFY_PROOF = proofDir;
        const child = spawn('pnpm', ['exec', 'playwright', 'test', '--config', CONFIG, spec], {
            cwd: ROOT,
            env,
            stdio: 'inherit',
        });
        child.on('exit', (code) => resolve(code ?? 1));
    });

const drive = async (feature) => {
    const specs = {
        dashboard: 'dashboard.spec.ts',
        beans: 'beans.spec.ts',
        history: 'history.spec.ts',
        profiles: 'profiles.spec.ts',
        roast: 'roast.spec.ts',
    };
    const spec = specs[feature];
    if (!spec) fail(`Unknown feature "${feature}". Use one of: ${Object.keys(specs).join(', ')}`);
    const state = readState();
    if (!state) fail('No verification instance. Run verify-fc launch, then verify-fc doctor.');
    const proofDir = path.join(PROOF_ROOT, feature);
    rmSync(proofDir, { recursive: true, force: true });
    mkdirSync(proofDir, { recursive: true });
    const code = await runPlaywright(spec, proofDir);
    if (code !== 0) fail(`drive ${feature} failed. Proof fragments, if any, remain in ${proofDir}`, code);
    out(`drive ${feature} ok`);
    out(`proof ${proofDir}`);
};

const cleanup = async () => {
    const state = readState();
    if (!state) {
        out('cleanup nothing to stop');
        out(`proof kept at ${PROOF_ROOT}`);
        return;
    }
    await stopPid(state.vitePid);
    rmSync(STATE_PATH, { force: true });
    rmSync(path.join(STATE_DIR, 'playwright-output'), { recursive: true, force: true });
    const viteLeft = listenPids(state.vitePort);
    out(`cleanup stopped vite ${state.vitePid}`);
    if (viteLeft.length > 0) {
        out(`port ${state.vitePort} still listening: ${viteLeft.join(',')} (not killed; not our recorded listener)`);
    }
    out(`proof kept at ${PROOF_ROOT}`);
};

const [command, arg] = process.argv.slice(2);
if (command === 'launch') await launch();
else if (command === 'doctor') await doctor();
else if (command === 'drive') await drive(arg);
else if (command === 'cleanup') await cleanup();
else {
    fail('Usage: verify-fc.mjs launch | doctor | drive <feature> | cleanup');
}
