#!/usr/bin/env node
/**
 * Web bundle proof of concept: place, break or remove the on-disk frontend that a
 * debug build serves instead of its compiled-in one (src-tauri/src/web_bundle.rs).
 *
 *   pnpm poc:web-bundle install   copy dist/ and add a visible marker
 *   pnpm poc:web-bundle break     delete a start document (must be rejected)
 *   pnpm poc:web-bundle remove    delete the bundle
 *   pnpm poc:web-bundle path      print the bundle directory
 *
 * Steps and pass criteria: docs/agent/web-bundle-poc.md
 */
import { appendFileSync, cpSync, existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const START_DOCUMENTS = ['index.html', 'roast-monitor.html'];
const MARKER_STYLE = 'poc-marker.css';
const MARKER_SCRIPT = 'poc-marker.js';
// Plain same-origin files, so they load under the app's CSP like the real build does.
const MARKER_CSS = `#poc-web-bundle {
    position: fixed;
    right: 8px;
    bottom: 8px;
    z-index: 2147483647;
    padding: 2px 8px;
    border-radius: 4px;
    background: #d92d20;
    color: #fff;
    font: 600 11px/18px system-ui, sans-serif;
    pointer-events: none;
}
`;
// Shows what the checklist asks for: the page origin, whether data stored by the
// compiled-in frontend is still visible, and whether a native command answers.
const MARKER_JS = `(async () => {
    const badge = document.createElement('div');
    badge.id = 'poc-web-bundle';
    const parts = ['WEB BUNDLE', location.origin, localStorage.length + ' stored keys'];
    if (!location.pathname.includes('roast-monitor')) {
        try {
            await window.__TAURI_INTERNALS__.invoke('sidecar_token');
            parts.push('native ok');
        } catch (error) {
            parts.push('native FAILED');
        }
    }
    badge.textContent = parts.join(' | ');
    document.body.append(badge);
})();
`;

/** Same directory as Tauri's `app_local_data_dir()`. */
function appLocalDataDir() {
    const { identifier } = JSON.parse(readFileSync(join(root, 'src-tauri', 'tauri.conf.json'), 'utf8'));
    if (process.platform === 'darwin') {
        return join(homedir(), 'Library', 'Application Support', identifier);
    }
    if (process.platform === 'win32') {
        const localAppData = process.env.LOCALAPPDATA;
        if (!localAppData) {
            throw new Error('LOCALAPPDATA is not set');
        }
        return join(localAppData, identifier);
    }
    return join(process.env.XDG_DATA_HOME || join(homedir(), '.local', 'share'), identifier);
}

function install(bundleDir) {
    const dist = join(root, 'dist');
    for (const document of START_DOCUMENTS) {
        if (!existsSync(join(dist, document))) {
            throw new Error(`dist/${document} is missing. Run \`pnpm build\` first.`);
        }
    }
    rmSync(bundleDir, { recursive: true, force: true });
    cpSync(dist, bundleDir, { recursive: true });
    writeFileSync(join(bundleDir, MARKER_STYLE), MARKER_CSS);
    writeFileSync(join(bundleDir, MARKER_SCRIPT), MARKER_JS);
    for (const document of START_DOCUMENTS) {
        appendFileSync(
            join(bundleDir, document),
            `<link rel="stylesheet" href="/${MARKER_STYLE}">\n<script type="module" src="/${MARKER_SCRIPT}"></script>\n`,
        );
    }
    console.log(`Installed marked bundle: ${bundleDir}`);
}

function breakBundle(bundleDir) {
    const document = join(bundleDir, 'roast-monitor.html');
    if (!existsSync(document)) {
        throw new Error('No installed bundle to break. Run `install` first.');
    }
    rmSync(document);
    console.log('Deleted roast-monitor.html. The app must start with its compiled-in frontend.');
}

const bundleDir = join(appLocalDataDir(), 'web-bundles', 'active');
const command = process.argv[2];
if (command === 'install') {
    install(bundleDir);
} else if (command === 'break') {
    breakBundle(bundleDir);
} else if (command === 'remove') {
    rmSync(bundleDir, { recursive: true, force: true });
    console.log(`Removed: ${bundleDir}`);
} else if (command === 'path') {
    console.log(bundleDir);
} else {
    console.error('Usage: pnpm poc:web-bundle install|break|remove|path');
    process.exit(1);
}
