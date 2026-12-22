import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, dirname, isAbsolute, join } from 'node:path';
import { test } from 'node:test';

import { planPush, pullRequestTestCommand, runVerification, verificationCommands } from './verify.mjs';

const ZERO = '0'.repeat(40);
const gitExecutable = (process.env.PATH ?? '')
    .split(delimiter)
    .filter(isAbsolute)
    .map((directory) => join(directory, process.platform === 'win32' ? 'git.exe' : 'git'))
    .find(existsSync);
assert.ok(gitExecutable, 'Git must be available for integration fixtures');
process.env.VERIFY_GIT_EXECUTABLE = gitExecutable;
for (const key of execFileSync('git', ['rev-parse', '--local-env-vars'], { encoding: 'utf8' }).trim().split('\n')) {
    delete process.env[key];
}

function repo(t) {
    const cwd = mkdtempSync(join(tmpdir(), 'fc-verify-'));
    t.after(() => rmSync(cwd, { recursive: true, force: true }));
    const git = (...args) =>
        execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
    git('init', '-q');
    git('config', 'user.name', 'Verification fixture');
    git('config', 'user.email', 'fixture@example.invalid');
    git('config', 'commit.gpgsign', 'false');
    git('config', 'core.hooksPath', join(cwd, '.git', 'hooks-disabled'));
    const write = (path, text = 'export const value = 1;\n') => {
        mkdirSync(dirname(join(cwd, path)), { recursive: true });
        writeFileSync(join(cwd, path), text);
    };
    const commit = () => {
        git('add', '.');
        git('commit', '-qm', 'fixture');
        return git('rev-parse', 'HEAD');
    };
    write('README.md', 'fixture\n');
    const base = commit();
    return {
        cwd,
        git,
        write,
        commit,
        base,
        input: (head, remote = base) => `refs/heads/topic ${head} refs/heads/topic ${remote}\n`,
    };
}

test('package-script PATH entries cannot replace pinned Git; missing or relative pins run every check', (t) => {
    const r = repo(t);
    r.write('src/features/example/a.ts');
    const head = r.commit();
    const shadow = mkdtempSync(join(tmpdir(), 'fc-verify-shadow-'));
    const originalPath = process.env.PATH;
    t.after(() => {
        process.env.PATH = originalPath;
        process.env.VERIFY_GIT_EXECUTABLE = gitExecutable;
        rmSync(shadow, { recursive: true, force: true });
    });
    writeFileSync(join(shadow, process.platform === 'win32' ? 'git.exe' : 'git'), 'exit 99\n', { mode: 0o755 });
    process.env.PATH = `${shadow}${delimiter}${originalPath ?? ''}`;
    assert.equal(planPush(r.input(head), r.cwd).base, r.base);
    for (const pin of ['', 'git']) {
        process.env.VERIFY_GIT_EXECUTABLE = pin;
        assert.deepEqual(planPush(r.input(head), r.cwd), { base: null, sidecar: true, actions: true, skip: false });
    }
});

test('an existing branch checks every outgoing commit and uses related tests', (t) => {
    const r = repo(t);
    r.write('src/features/example/a.ts');
    r.commit();
    r.write('src/views/example/b.ts');
    const head = r.commit();
    const plan = planPush(r.input(head), r.cwd);
    assert.deepEqual(plan, { base: r.base, sidecar: false, actions: false, skip: false });
    assert.ok(verificationCommands(plan).includes(`pnpm test --changed=${r.base} --passWithNoTests`));
});

test('sidecar and workflow changes select only their extra checks', (t) => {
    const r = repo(t);
    r.write('src-tauri/sidecar/manager.py', 'value = 1\n');
    const sidecarHead = r.commit();
    const sidecar = planPush(r.input(sidecarHead), r.cwd);
    assert.equal(sidecar.sidecar, true);
    assert.equal(sidecar.actions, false);
    r.write('.github/workflows/release.yml', 'name: fixture\n');
    const workflow = planPush(r.input(r.commit(), sidecarHead), r.cwd);
    assert.equal(workflow.sidecar, false);
    assert.equal(workflow.actions, true);
});

test('only allowlisted documentation changes run just the documentation check', (t) => {
    const r = repo(t);
    for (const path of ['README.md', 'AGENTS.md', 'CONTEXT.md', 'docs/agent/example.md', 'docs/with space.md']) {
        r.write(path, 'documentation\n');
    }
    const docs = r.commit();
    assert.deepEqual(verificationCommands(planPush(r.input(docs), r.cwd)), ['pnpm check:docs']);
    r.write('untracked.txt', 'dirty\n');
    assert.ok(verificationCommands(planPush(r.input(docs), r.cwd)).includes('pnpm test'));
    r.git('add', 'untracked.txt');
    assert.ok(verificationCommands(planPush(r.input(docs), r.cwd)).includes('pnpm test'));
});

test('documentation mixed with code, test inputs, configs or renamed code retains checks', (t) => {
    const r = repo(t);
    for (const path of ['DESIGN.md', 'src/features/example/a.ts', 'docs/example.json', 'apps/docs/example.md']) {
        const base = r.git('rev-parse', 'HEAD');
        r.write('README.md', `changed with ${path}\n`);
        r.write(path);
        const head = r.commit();
        assert.ok(verificationCommands(planPush(r.input(head, base), r.cwd)).includes('pnpm check:project'), path);
    }
    const beforeRename = r.git('rev-parse', 'HEAD');
    r.git('mv', 'src/features/example/a.ts', 'docs/moved.md');
    const renamed = r.commit();
    assert.ok(verificationCommands(planPush(r.input(renamed, beforeRename), r.cwd)).includes('pnpm check:project'));
    r.git('rm', 'docs/moved.md');
    assert.deepEqual(verificationCommands(planPush(r.input(r.commit(), renamed), r.cwd)), ['pnpm check:docs']);
});

test('pre-commit checks staged release versions and guard changes, skipping unrelated commits', (t) => {
    const r = repo(t);
    const hook = readFileSync(new URL('../.husky/pre-commit', import.meta.url), 'utf8');
    const guard = readFileSync(new URL('./check-version-sync.mjs', import.meta.url), 'utf8');
    const manifests = {
        'package.json': '{"version": "1.0.0"}\n',
        'src-tauri/tauri.conf.json': '{"version": "1.0.0"}\n',
        'src-tauri/Cargo.toml': 'version = "1.0.0"\n',
        'src-tauri/Cargo.lock': 'name = "roastery-agent"\nversion = "1.0.0"\n',
    };
    for (const [path, contents] of Object.entries(manifests)) r.write(path, contents);
    r.write('.husky/pre-commit', hook);
    r.write('scripts/check-version-sync.mjs', guard);
    r.write('bin/pnpm', '#!/bin/sh\nexit 0\n');
    r.git('add', '.');
    r.git('update-index', '--chmod=+x', 'bin/pnpm');
    r.git('checkout-index', '-f', 'bin/pnpm');
    r.commit();
    const run = () =>
        spawnSync('sh', ['-e', '.husky/pre-commit'], {
            cwd: r.cwd,
            encoding: 'utf8',
            env: {
                ...process.env,
                SKIP_TYPES_GEN: '',
                PATH: `${join(r.cwd, 'bin')}${delimiter}${process.env.PATH ?? ''}`,
            },
        });

    r.write('scripts/check-version-sync.mjs', 'process.exit(42);\n');
    r.write('README.md', 'unrelated\n');
    r.git('add', 'README.md');
    assert.equal(run().status, 0, 'unrelated changes must not invoke the version guard');
    r.write('.husky/pre-commit', `${hook}\n`);
    r.git('add', '.husky/pre-commit');
    assert.equal(run().status, 42, 'hook changes must invoke the version guard');
    r.write('.husky/pre-commit', hook);
    r.git('add', '.husky/pre-commit');
    r.git('add', 'scripts/check-version-sync.mjs');
    assert.equal(run().status, 42, 'guard changes must invoke the version guard');
    r.write('scripts/check-version-sync.mjs', guard);
    r.git('add', 'scripts/check-version-sync.mjs');

    for (const [path, contents] of Object.entries(manifests)) {
        r.write(path, contents.replace('1.0.0', '2.0.0'));
        assert.equal(run().status, 0, 'unstaged manifest changes do not affect the index');
        r.git('add', path);
        const mismatch = run();
        assert.equal(mismatch.status, 1, path);
        assert.match(mismatch.stderr, /version mismatch/);
        r.write(path, contents);
        r.git('add', path);
    }
    r.write('supabase/migrations/example.sql', 'SELECT 1;\n');
    r.git('add', 'supabase/migrations/example.sql');
    const migration = run();
    assert.equal(migration.status, 1);
    assert.match(migration.stderr, /database.types.ts not regenerated/);
});

test('shared code, renames and deletions use full tests', (t) => {
    const r = repo(t);
    r.write('src/shared/lib/value.ts');
    const shared = r.commit();
    assert.equal(planPush(r.input(shared), r.cwd).base, null);
    r.write('src/features/example/value.ts');
    const beforeRename = r.commit();
    r.git('mv', 'src/features/example/value.ts', 'src/features/example/renamed.ts');
    const renamed = r.commit();
    assert.equal(planPush(r.input(renamed, beforeRename), r.cwd).base, null);
    r.git('rm', 'src/features/example/renamed.ts');
    assert.equal(planPush(r.input(r.commit(), renamed), r.cwd).base, null);
});

test('new branches, tags, multiple refs, missing commits and dirty trees run all checks', (t) => {
    const r = repo(t);
    r.write('src/features/example/value.ts');
    const head = r.commit();
    const full = { base: null, sidecar: true, actions: true, skip: false };
    for (const input of [
        '',
        'malformed\n',
        r.input(head, ZERO),
        r.input(head, 'a'.repeat(40)),
        r.input(head).replaceAll('refs/heads/', 'refs/tags/'),
        r.input(head) + r.input(head),
        r.input(r.base),
    ]) {
        assert.deepEqual(planPush(input, r.cwd), full, input);
    }
    r.write('untracked.txt', 'dirty\n');
    assert.deepEqual(planPush(r.input(head), r.cwd), full);
    r.git('add', '.');
    assert.deepEqual(planPush(r.input(head), r.cwd), full);
});

test('dependency and runner changes run all checks', (t) => {
    const r = repo(t);
    for (const path of ['package.json', 'pnpm-lock.yaml', 'scripts/verify.mjs', '.husky/pre-push']) {
        r.write(path, 'fixture\n');
        const plan = planPush(r.input(r.commit()), r.cwd);
        assert.equal(plan.base, null);
        assert.equal(plan.sidecar, true);
        assert.equal(plan.actions, true);
    }
});

test('diverged history and paths Git may quote do not narrow tests', (t) => {
    const r = repo(t);
    r.write('src/features/example/value.ts');
    const head = r.commit();
    r.git('checkout', '--detach', r.base);
    r.write('src-tauri/sidecar/manager.py', 'value = 1\n');
    const remote = r.commit();
    r.git('checkout', '--detach', head);
    assert.deepEqual(planPush(r.input(head, remote), r.cwd), {
        base: null,
        sidecar: true,
        actions: true,
        skip: false,
    });
    r.write('src/features/example/with space.ts');
    assert.equal(planPush(r.input(r.commit()), r.cwd).base, null);
});

test('ref deletion does not validate unrelated checkout contents', () => {
    const plan = planPush(`(delete) ${ZERO} refs/heads/topic ${'a'.repeat(40)}\n`);
    assert.deepEqual(verificationCommands(plan), []);
});

test('full and core verification retain their required checks', () => {
    const core = verificationCommands(undefined, true);
    assert.deepEqual(core, ['pnpm check:project', 'pnpm check:harness', 'pnpm knip', 'pnpm typecheck', 'pnpm test']);
    const full = verificationCommands();
    for (const check of [
        ...core,
        'pnpm lint',
        'pnpm check:architecture',
        'pnpm verify:sidecar',
        'pnpm check:actions',
    ]) {
        assert.ok(full.includes(check), check);
    }
});

test('a failed check terminates a running sibling and rejects verification', async () => {
    await assert.rejects(
        runVerification(['node -e "setInterval(() => {}, 1000)"', 'node -e "process.exit(7)"']),
        (events) => events.some((event) => event.killed) && events.some((event) => event.exitCode === 7),
    );
});

test('pull requests narrow shared code but always run tests that read files from disk', (t) => {
    const r = repo(t);
    r.write('src/a.test.ts', "import { readFileSync } from 'node:fs';\n");
    r.write('src/b.test.ts');
    const base = r.commit();
    r.write('src/shared/lib/value.ts');
    const head = r.commit();
    const command = (from, to) => pullRequestTestCommand(planPush(r.input(to, from), r.cwd, true), r.cwd);
    assert.equal(command(base, head), `pnpm test --changed=${base} --passWithNoTests && pnpm test src/a.test.ts`);
    r.write('pnpm-lock.yaml');
    const lock = r.commit();
    assert.equal(command(head, lock), 'pnpm test');
    r.git('rm', '-q', 'src/shared/lib/value.ts');
    assert.equal(command(lock, r.commit()), 'pnpm test');
});
