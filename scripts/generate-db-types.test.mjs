import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
    chmodSync,
    copyFileSync,
    existsSync,
    mkdirSync,
    mkdtempSync,
    readdirSync,
    readFileSync,
    rmSync,
    writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

const root = join(import.meta.dirname, '..');
const command = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).scripts['types:gen'];
const target = 'src/shared/types/database.types.ts';
const original = 'export type Database = { old: true };\n';
const generated = 'export type Database = { new: true };\n';

function fixture(t, cli) {
    const cwd = mkdtempSync(join(tmpdir(), 'fc-types-gen-'));
    t.after(() => rmSync(cwd, { recursive: true, force: true }));
    for (const dir of ['bin', 'scripts', 'src/shared/types']) mkdirSync(join(cwd, dir), { recursive: true });
    for (const script of ['append-db-aliases.mjs', 'generate-db-types.sh', 'setup.sh']) {
        if (existsSync(join(root, 'scripts', script)))
            copyFileSync(join(root, 'scripts', script), join(cwd, 'scripts', script));
    }
    writeFileSync(join(cwd, target), original);
    function executable(name, body) {
        const path = join(cwd, 'bin', name);
        writeFileSync(path, `#!${process.execPath}\n${body}`);
        chmodSync(path, 0o755);
    }
    executable('supabase', cli);
    return {
        cwd,
        executable,
        run(cmd = command, path = `${join(cwd, 'bin')}:${process.env.PATH}`) {
            return spawnSync('bash', ['-c', cmd], {
                cwd,
                encoding: 'utf8',
                env: { ...process.env, PATH: path, TYPEGEN_COMMAND: command },
            });
        },
        contents: () => readFileSync(join(cwd, target), 'utf8'),
        clean: () => assert.deepEqual(readdirSync(join(cwd, 'src/shared/types')), ['database.types.ts']),
    };
}

for (const partial of ['', 'partial schema\n']) {
    test(`failed generation preserves existing types (${partial ? 'partial' : 'empty'} output)`, (t) => {
        const f = fixture(t, `process.stdout.write(${JSON.stringify(partial)}); process.exit(1);`);
        assert.notEqual(f.run().status, 0);
        assert.equal(f.contents(), original);
        f.clean();
    });
}

test('successful generation replaces types only after completing output and appends aliases', (t) => {
    const f = fixture(
        t,
        `
        const { readFileSync } = require('node:fs');
        const assert = require('node:assert/strict');
        assert.deepEqual(process.argv.slice(2), ['gen', 'types', 'typescript', '--linked']);
        assert.equal(readFileSync('${target}', 'utf8'), ${JSON.stringify(original)});
        process.stdout.write(${JSON.stringify(generated)});
        assert.equal(readFileSync('${target}', 'utf8'), ${JSON.stringify(original)});
    `,
    );
    const result = f.run();
    assert.equal(result.status, 0, result.stderr);
    assert.ok(f.contents().startsWith(generated));
    assert.equal(f.contents().match(/export type Bean =/g)?.length, 1);
    assert.ok(f.contents().includes('export type MachineConnectionLogInsert ='));
    f.clean();
});

test('empty successful output preserves existing types', (t) => {
    const f = fixture(t, 'process.exit(0);');
    assert.notEqual(f.run().status, 0);
    assert.equal(f.contents(), original);
    f.clean();
});

test('missing CLI fails clearly without changing existing types', (t) => {
    const f = fixture(t, 'process.exit(99);');
    rmSync(join(f.cwd, 'bin/supabase'));
    const result = f.run(command, '/usr/bin:/bin');
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /supabase CLI not found/);
    assert.equal(f.contents(), original);
    f.clean();
});

for (const resolution of ['relative directory', 'empty directory', 'shell function']) {
    test(`rejects a CLI resolved from a ${resolution}`, (t) => {
        const f = fixture(t, 'process.exit(99);');
        if (resolution === 'empty directory') copyFileSync(join(f.cwd, 'bin/supabase'), join(f.cwd, 'supabase'));
        const cmd =
            resolution === 'shell function' ? `supabase() { return 0; }; export -f supabase; ${command}` : command;
        const path =
            resolution === 'relative directory'
                ? `bin:${process.env.PATH}`
                : resolution === 'empty directory'
                  ? `:${process.env.PATH}`
                  : undefined;
        const result = f.run(cmd, path);
        assert.notEqual(result.status, 0);
        assert.match(result.stderr, /absolute executable file/);
        assert.equal(f.contents(), original);
        f.clean();
    });
}

test('accepts an installed absolute CLI path containing spaces', (t) => {
    const f = fixture(t, `process.stdout.write(${JSON.stringify(generated)});`);
    mkdirSync(join(f.cwd, 'cli bin'));
    copyFileSync(join(f.cwd, 'bin/supabase'), join(f.cwd, 'cli bin/supabase'));
    const result = f.run(command, `${join(f.cwd, 'cli bin')}:${process.env.PATH}`);
    assert.equal(result.status, 0, result.stderr);
    assert.ok(f.contents().startsWith(generated));
    f.clean();
});

test('alias append failure preserves existing types and removes temporary output', (t) => {
    const f = fixture(t, `process.stdout.write(${JSON.stringify(generated)});`);
    writeFileSync(
        join(f.cwd, 'scripts/append-db-aliases.mjs'),
        `import assert from 'node:assert/strict';
        assert.deepEqual(process.argv.slice(2), ['--stdout']);
        process.stdout.write('partial aliases');
        throw new Error('alias append failed');\n`,
    );
    const result = f.run();
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /alias append failed/);
    assert.equal(f.contents(), original);
    f.clean();
});

test('alias-only command keeps its default destination', (t) => {
    const f = fixture(t, 'process.exit(99);');
    const result = f.run('node scripts/append-db-aliases.mjs');
    assert.equal(result.status, 0, result.stderr);
    assert.ok(f.contents().startsWith(original));
    assert.equal(f.contents().match(/export type Bean =/g)?.length, 1);
});

test('fixed stdout option emits aliases without modifying the types file', (t) => {
    const f = fixture(t, 'process.exit(99);');
    const result = f.run('node scripts/append-db-aliases.mjs --stdout');
    assert.equal(result.status, 0, result.stderr);
    assert.equal(f.contents(), original);
    assert.equal(result.stdout.match(/export type Bean =/g)?.length, 1);
    assert.ok(result.stdout.includes('export type MachineConnectionLogInsert ='));
    f.clean();
});

for (const args of ['src/shared/types/generated.ts', '--unknown', '--stdout extra', '--stdout --stdout']) {
    test(`alias command rejects unsupported arguments: ${args}`, (t) => {
        const f = fixture(t, 'process.exit(99);');
        const result = f.run(`node scripts/append-db-aliases.mjs ${args}`);
        assert.notEqual(result.status, 0);
        assert.match(result.stderr, /Usage:/);
        assert.equal(result.stdout, '');
        assert.equal(f.contents(), original);
        f.clean();
    });
}

test('optional setup generation failure leaves checked-in types intact', (t) => {
    const f = fixture(t, `process.stdout.write('partial schema'); process.exit(1);`);
    mkdirSync(join(f.cwd, 'src-tauri/sidecar/.venv/bin'), { recursive: true });
    const python = join(f.cwd, 'src-tauri/sidecar/.venv/bin/python');
    writeFileSync(python, '#!/bin/sh\nexit 0\n');
    chmodSync(python, 0o755);
    writeFileSync(join(f.cwd, 'src-tauri/sidecar/.venv/bin/activate'), '');
    f.executable('pip', 'process.exit(0);');
    f.executable(
        'pnpm',
        `
        if (process.argv[2] === 'types:gen') {
            const result = require('node:child_process').spawnSync('bash', ['-c', process.env.TYPEGEN_COMMAND], { stdio: 'inherit' });
            process.exit(result.status ?? 1);
        }
    `,
    );
    const result = f.run('bash scripts/setup.sh');
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /warn: types:gen failed/);
    assert.equal(f.contents(), original);
    f.clean();
});
