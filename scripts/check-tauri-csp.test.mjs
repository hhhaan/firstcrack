import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { validateTauriCsp } from './check-tauri-csp.mjs';

const scriptsDir = dirname(fileURLToPath(import.meta.url));
const repoRoot = join(scriptsDir, '..');

test('rejects missing script-src', () => {
    assert.match(validateTauriCsp("default-src 'self'"), /script-src/u);
});

test("rejects script-src without 'self'", () => {
    assert.match(validateTauriCsp("script-src 'wasm-unsafe-eval'"), /'self'/u);
});

test("rejects script-src with 'unsafe-eval'", () => {
    assert.match(validateTauriCsp("script-src 'self' 'unsafe-eval'"), /unsafe-eval/u);
    assert.match(validateTauriCsp("script-src 'self' 'wasm-unsafe-eval' 'UNSAFE-EVAL'"), /unsafe-eval/u);
});

test('reads script-src itself when script-src-elem comes first', () => {
    assert.match(
        validateTauriCsp(
            "default-src 'self'; script-src-elem 'self' 'wasm-unsafe-eval'; script-src 'self' 'unsafe-eval'",
        ),
        /unsafe-eval/u,
    );
});

test("rejects 'unsafe-eval' in script-src-elem, script-src-attr or default-src", () => {
    const ok = "script-src 'self' 'wasm-unsafe-eval'";
    for (const extra of [
        "script-src-elem 'self' 'unsafe-eval'",
        "script-src-attr 'unsafe-eval'",
        "default-src 'self' 'unsafe-eval'",
    ]) {
        assert.match(validateTauriCsp(`${ok}; ${extra}`), /unsafe-eval/u, extra);
    }
});

test("accepts script-src with 'self' and 'wasm-unsafe-eval'", () => {
    assert.equal(validateTauriCsp("script-src 'self' 'wasm-unsafe-eval'"), null);
});

test('repo tauri.conf.json CSP passes', () => {
    const conf = JSON.parse(readFileSync(join(repoRoot, 'src-tauri/tauri.conf.json'), 'utf8'));
    assert.equal(validateTauriCsp(conf.app.security.csp), null);
    execFileSync(process.execPath, [join(scriptsDir, 'check-tauri-csp.mjs')], { stdio: 'inherit' });
});
