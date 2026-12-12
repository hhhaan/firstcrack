import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test } from '@playwright/test';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { createServer } from 'vite';
import { replayState } from '../../scripts/repro-timeline.mjs';
import { seedAuthSession } from '../fixtures/auth.ts';
import { MockDb } from '../fixtures/mock-db.ts';
import { installMockSupabase } from '../fixtures/mock-supabase.ts';
import { tauriInitScript } from '../fixtures/tauri-stub.ts';

const root = fileURLToPath(new URL('../..', import.meta.url));
const artifacts = process.env.REPRO_ARTIFACTS;

test('replays captured sidecar timeline through Active Roast', async ({ page, context }) => {
    if (!artifacts || !process.env.REPRO_INPUT) throw new Error('Run this harness with pnpm repro.');
    const recording = JSON.parse(await readFile(process.env.REPRO_INPUT, 'utf8'));
    const db = new MockDb();
    let server;
    let startedAt = null;
    let temperatureRequests = 0;
    let blockedRequests = 0;
    let unexpectedCommands = 0;
    const sampled = new Set();
    let outcome = 'failed';
    let stage = 'starting isolated app server';
    let noticeObserved = false;
    let noticeVisible = false;
    let disconnectedVisible = false;
    let appErrors = 0;
    let failedStartupResources = 0;
    page.on('pageerror', () => {
        appErrors += 1;
    });
    page.on('response', (response) => {
        if (startedAt === null && response.status() >= 400) failedStartupResources += 1;
    });
    try {
        const manifest = JSON.parse(await readFile(path.join(root, 'package.json'), 'utf8'));
        server = await createServer({
            root,
            configFile: false,
            envDir: false,
            cacheDir: path.join(path.dirname(process.env.REPRO_INPUT), 'vite-cache'),
            logLevel: 'silent',
            plugins: [react(), tailwindcss()],
            define: {
                __APP_VERSION__: JSON.stringify(manifest.version),
                'import.meta.env.VITE_SUPABASE_URL': JSON.stringify('https://e2e.supabase.local'),
                'import.meta.env.VITE_SUPABASE_ANON_KEY': JSON.stringify('e2e-anon-key'),
                'import.meta.env.VITE_E2E': JSON.stringify('1'),
            },
            resolve: {
                alias: Object.fromEntries(
                    ['shared', 'entities', 'features', 'views', 'widgets'].map((name) => [
                        `@${name}`,
                        path.join(root, 'src', name),
                    ]),
                ),
            },
            // A cold, isolated cache must not invalidate browser imports mid-load.
            optimizeDeps: {
                noDiscovery: true,
                include: [
                    ...Object.keys(manifest.dependencies).filter(
                        (name) => !['@tauri-apps/api', '@hookform/resolvers', 'write-excel-file'].includes(name),
                    ),
                    '@hookform/resolvers/zod',
                    '@tauri-apps/api/app',
                    '@tauri-apps/api/core',
                    '@tauri-apps/api/event',
                    '@tauri-apps/api/path',
                    '@tauri-apps/api/window',
                    'date-fns/locale',
                    'react-dom/client',
                    'write-excel-file/browser',
                    'zustand/middleware',
                    'zustand/react/shallow',
                ],
            },
            server: {
                host: '127.0.0.1',
                port: 0,
                strictPort: true,
                hmr: false,
                fs: { allow: [root, path.join(path.dirname(process.env.REPRO_INPUT), 'vite-cache')] },
                watch: { ignored: ['**/src-tauri/**', '**/artifacts/**'] },
            },
        });
        // Vite 7 treats port:0 as its default port; bind the owned Node server directly.
        await new Promise((resolve, reject) => {
            server.httpServer.once('error', reject);
            server.httpServer.listen(0, '127.0.0.1', resolve);
        });
        const origin = `http://127.0.0.1:${server.httpServer.address().port}`;
        await context.route('**/*', (route) => {
            if (new URL(route.request().url()).origin === origin) return route.continue();
            blockedRequests += 1;
            return route.abort('blockedbyclient');
        });
        await context.routeWebSocket('**/*', (socket) => socket.close());
        await page.addInitScript(`${tauriInitScript}
            (() => {
                window.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener() {} };
                const invoke = window.__TAURI_INTERNALS__.invoke;
                window.__TAURI_INTERNALS__.invoke = async (command, args) => {
                    if (command === 'plugin:event|listen' && args?.event === 'sidecar-poll-tick') {
                        throw new Error('Replay uses browser polling timers.');
                    }
                    return invoke(command, args);
                };
            })();
        `);
        await seedAuthSession(page);
        await installMockSupabase(page, db);
        await page.addInitScript(() => {
            localStorage.setItem(
                'fc_machines',
                JSON.stringify({
                    version: 1,
                    state: {
                        machines: [
                            {
                                id: 'repro',
                                name: 'Captured sidecar replay',
                                displayName: 'Captured sidecar replay',
                                roasterKey: 'virtual',
                                brand: 'Local replay',
                                models: [],
                                protocol: 'virtual',
                                connectionParams: {},
                                capabilities: [],
                                createdAt: '2026-01-01T00:00:00Z',
                            },
                        ],
                    },
                }),
            );
        });
        await page.route('http://127.0.0.1:9999/**', async (route) => {
            const endpoint = new URL(route.request().url()).pathname;
            if (route.request().method() === 'OPTIONS')
                return route.fulfill({
                    status: 204,
                    headers: {
                        'Access-Control-Allow-Origin': '*',
                        'Access-Control-Allow-Headers': '*',
                        'Access-Control-Allow-Methods': '*',
                    },
                });
            if (endpoint === '/temperatures') {
                startedAt ??= performance.now();
                const elapsed = temperatureRequests === 0 ? 0 : performance.now() - startedAt;
                const { frame, index } = replayState(recording, elapsed);
                temperatureRequests += 1;
                sampled.add(index);
                return route.fulfill({
                    json: {
                        ...frame,
                        bt_raw: frame.bt,
                        et_raw: frame.et,
                        ror_et: null,
                        heater: 0,
                        fan: 0,
                        drum: 0,
                        timestamp: 1_800_000_000 + frame.t / 1000,
                    },
                    headers: { 'Access-Control-Allow-Origin': '*' },
                });
            }
            if (endpoint === '/status' || endpoint === '/settings') {
                const state = replayState(recording, startedAt === null ? -1 : performance.now() - startedAt);
                return route.fulfill({
                    json: {
                        connected: startedAt === null || state.connected,
                        reconnecting: state.reconnecting,
                        roaster: 'virtual',
                        machine_id: 'repro',
                        display_name: 'Captured sidecar replay',
                        capabilities: [],
                        connection_epoch: 1,
                        uptime: 0,
                        error: null,
                    },
                    headers: { 'Access-Control-Allow-Origin': '*' },
                });
            }
            if (endpoint === '/serial-ports') return route.fulfill({ json: [] });
            unexpectedCommands += 1;
            return route.fulfill({ status: 409, json: { error: 'Replay is read-only; command blocked.' } });
        });
        stage = 'loading authenticated mock app';
        await page.goto(origin);
        await expect(page.getByTestId('app-sidebar')).toBeVisible({ timeout: 30_000 });
        await page.getByTestId('nav-roast').click();
        stage = 'waiting for real app temperature polling';
        await expect.poll(() => temperatureRequests, { timeout: 15_000 }).toBeGreaterThan(0);
        await page.screenshot({ path: path.join(artifacts, '01-live.png'), fullPage: true });
        const end = recording.frames.at(-1).t + 7_000;
        stage = 'replaying timeline';
        await expect
            .poll(
                async () => {
                    if (
                        !noticeObserved &&
                        (await page
                            .getByRole('alert')
                            .filter({ hasText: 'Machine connection is unstable.' })
                            .isVisible())
                    ) {
                        noticeObserved = true;
                        await page.screenshot({ path: path.join(artifacts, '02-link-warning.png'), fullPage: true });
                    }
                    return performance.now() - startedAt;
                },
                { timeout: end + 5_000, intervals: [250] },
            )
            .toBeGreaterThanOrEqual(end);
        noticeVisible = await page
            .getByRole('alert')
            .filter({ hasText: 'Machine connection is unstable.' })
            .isVisible();
        disconnectedVisible = await page.getByText('Disconnected', { exact: true }).first().isVisible();
        await page.screenshot({ path: path.join(artifacts, '02-outcome.png'), fullPage: true });
        stage = 'checking visible app outcome';
        expect(temperatureRequests).toBeGreaterThan(0);
        expect(unexpectedCommands).toBe(0);
        expect(appErrors, 'Expected no unhandled browser errors').toBe(0);
        if (['read_failed_disconnected', 'reconnect_failed', 'first_read_failed'].includes(recording.event)) {
            expect(noticeObserved || noticeVisible || disconnectedVisible, 'Expected a visible link-loss outcome').toBe(
                true,
            );
        }
        outcome =
            noticeObserved || noticeVisible
                ? 'machine-link warning observed'
                : disconnectedVisible
                  ? 'disconnected UI visible'
                  : 'timeline completed; no link warning visible';
    } finally {
        try {
            if (outcome === 'failed')
                await page
                    .screenshot({ path: path.join(artifacts, 'failure.png'), fullPage: true, timeout: 5_000 })
                    .catch(() => {});
            await writeFile(
                path.join(artifacts, 'summary.json'),
                JSON.stringify(
                    {
                        event: recording.event,
                        frames: recording.frames.length,
                        durationMs: recording.frames.at(-1).t,
                        sampledFrames: sampled.size,
                        temperatureRequests,
                        blockedRequests,
                        unexpectedCommands,
                        noticeVisible,
                        disconnectedVisible,
                        outcome,
                        stage,
                        noticeObserved,
                        appErrors,
                        failedStartupResources,
                        limitation:
                            'Recorded state is sampled at real app poll times; no physical hardware or original adapter latency is reproduced.',
                    },
                    null,
                    2,
                ),
            );
        } finally {
            db.reset();
            await server?.close();
        }
    }
});
