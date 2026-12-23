import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { checkMigrationRls } from './check-migration-rls.mjs';
import { releaseCiStatus } from './check-release-ci.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const read = (file) => readFileSync(join(root, file), 'utf8');

// Exercise the actual workflow shell blocks, with git/curl replaced in a temporary directory.
function runBlock(name, workflow = 'deploy-edge-functions.yml') {
    const lines = read(`.github/workflows/${workflow}`).split('\n');
    const start = lines.findIndex((line) => line.includes(`- name: ${name}`));
    assert.ok(start >= 0, name);
    const run = lines.findIndex((line, index) => index > start && line.trim() === 'run: |');
    assert.ok(run >= 0, name);
    const body = [];
    for (const line of lines.slice(run + 1)) {
        if (line.trim() && !line.startsWith('          ')) break;
        body.push(line.slice(10));
    }
    return body.join('\n');
}

function workspace(t) {
    const cwd = mkdtempSync(join(tmpdir(), 'fc-harness-'));
    t.after(() => rmSync(cwd, { recursive: true, force: true }));
    const bin = join(cwd, 'bin');
    mkdirSync(bin);
    return {
        cwd,
        env: { ...process.env, PATH: `${bin}${delimiter}${process.env.PATH ?? ''}` },
        mock(name, script) {
            writeFileSync(join(bin, name), `#!/bin/sh\n${script}\n`, { mode: 0o755 });
        },
    };
}

test('RLS requires activation for each permanent table, not policy text', () => {
    const valid = [
        'CREATE TABLE t(id int); ALTER TABLE t ENABLE ROW LEVEL SECURITY;',
        'CrEaTe UNLOGGED TABLE IF NOT EXISTS public.t(id int); ALTER TABLE ONLY public.t\nENABLE ROW LEVEL SECURITY;',
        'CREATE TABLE "public"."Order.Items"(id int); ALTER TABLE "public"."Order.Items" ENABLE ROW LEVEL SECURITY;',
        'CREATE TABLE "a""b"(id int); ALTER TABLE "a""b" ENABLE ROW LEVEL SECURITY;',
        'CREATE TEMP TABLE t ON COMMIT DROP AS SELECT 1;',
        'CREATE TEMPORARY TABLE t(id int);',
        '/* nested /* CREATE TABLE bad(id int); */ still a comment */ -- CREATE TABLE bad(id int);\nSELECT 1;',
        "SELECT 'CREATE TABLE fake(id int);', $$CREATE TABLE fake(id int);$$, $body$CREATE TABLE fake(id int);$body$;",
    ];
    for (const sql of valid) assert.deepEqual(checkMigrationRls(sql), [], sql);
    const invalid = [
        'CREATE TABLE t(id int);',
        'CREATE TABLE t(id int); CREATE POLICY p ON t USING (false);',
        'CREATE TABLE a(id int); CREATE TABLE b(id int); ALTER TABLE a ENABLE ROW LEVEL SECURITY;',
        'CREATE TABLE t(id int); ALTER TABLE other.t ENABLE ROW LEVEL SECURITY;',
        'CREATE TABLE "T"(id int); ALTER TABLE t ENABLE ROW LEVEL SECURITY;',
        'CREATE TABLE t(id int); /* ALTER TABLE t ENABLE ROW LEVEL SECURITY; */',
        "CREATE TABLE t(id int); SELECT 'ALTER TABLE t ENABLE ROW LEVEL SECURITY;';",
        "CREATE TABLE t(id int); SELECT E'escaped\\' ALTER TABLE t ENABLE ROW LEVEL SECURITY;';",
        'CREATE TABLE t(id int); DO $$BEGIN ALTER TABLE t ENABLE ROW LEVEL SECURITY; END$$;',
        'CREATE TABLE t(id int); ALTER TABLE t ENABLE ROW LEVEL SECURITY; ALTER TABLE t DISABLE ROW LEVEL SECURITY;',
    ];
    for (const sql of invalid) assert.ok(checkMigrationRls(sql).length > 0, sql);
    for (const sql of [
        'CREATE TABLE ();',
        'CREATE TABLE db.public.t(id int);',
        'CREATE TABLE t UNKNOWN;',
        '/* unfinished',
        "SELECT 'unfinished",
        'DO $$unfinished',
    ]) {
        assert.throws(() => checkMigrationRls(sql), undefined, sql);
    }
});

test('RLS CLI reports the offending migration and fails', (t) => {
    const { cwd } = workspace(t);
    writeFileSync(
        join(cwd, '20260101000000_fixture.sql'),
        'CREATE TABLE t(id int); CREATE POLICY p ON t USING (false);',
    );
    const result = spawnSync(process.execPath, [join(root, 'scripts/check-migration-rls.mjs'), cwd], {
        encoding: 'utf8',
    });
    assert.equal(result.status, 1);
    assert.match(result.stderr, /_fixture\.sql: Missing ENABLE ROW LEVEL SECURITY/);
});

test('migration CLI checks names, empty files and GRANTs of new tables', (t) => {
    const { cwd } = workspace(t);
    const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('GIT_')));
    const git = (...args) => {
        const result = spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], {
            cwd,
            env,
            encoding: 'utf8',
        });
        assert.equal(result.status, 0, result.stderr);
    };
    const add = (name, sql) => writeFileSync(join(cwd, 'supabase/migrations', name), sql);
    const commit = () => {
        git('add', 'supabase');
        git('commit', '-qm', 'x');
    };
    const check = (extra = {}) =>
        spawnSync(process.execPath, [join(root, 'scripts/check-migration-rls.mjs')], {
            cwd,
            env: { ...env, ...extra },
            encoding: 'utf8',
        });
    const table = 'CREATE TABLE t(id int); ALTER TABLE t ENABLE ROW LEVEL SECURITY;';

    mkdirSync(join(cwd, 'supabase/migrations'), { recursive: true });
    git('init', '-q');
    add('20260101000000_old.sql', table);
    add('20260101000001_placeholder.sql', '');
    commit();
    assert.equal(check().status, 0, 'no origin/main to compare with');
    assert.notEqual(check({ MIGRATION_BASE: 'origin/main' }).status, 0, 'CI must not skip');
    git('update-ref', 'refs/remotes/origin/main', 'HEAD');
    assert.equal(check().status, 0, 'older migrations keep passing');

    add('20260102000000_new.sql', table);
    commit();
    assert.match(check().stderr, /_new\.sql: CREATE TABLE without GRANT/);
    add('20260102000000_new.sql', `${table} GRANT SELECT ON t TO authenticated;`);
    assert.equal(check().status, 0);
    add('20260102000000_new.sql', `-- skip-grant-check: service_role only\n${table}`);
    assert.equal(check().status, 0);

    add('bad-name.sql', 'SELECT 1;');
    add('20260103000000_empty.sql', '');
    const { status, stderr } = check();
    assert.equal(status, 1);
    assert.match(stderr, /bad-name\.sql: Invalid name/);
    assert.match(stderr, /_empty\.sql: Empty file/);
});

test('shared changes deploy every consumer, including mixed pushes', (t) => {
    const all = ['alpha', 'beta', 'create-polar-checkout', 'polar-webhook'];
    const billing = ['create-polar-checkout', 'polar-webhook'];
    assert.match(
        read('.github/workflows/deploy-edge-functions.yml'),
        /- name: Resolve changed functions\n(?:(?! {6}- ).*\n)* {8}run: node scripts\/resolve-edge-functions\.mjs/,
    );
    for (const [changes, expected] of [
        ['supabase/functions/_shared/auth.ts', all],
        ['supabase/functions/_shared/auth.ts\nsupabase/functions/alpha/index.ts', all],
        ['supabase/functions/_shared/polar.ts', billing],
        ['supabase/functions/_shared/polar-auth.ts\nsupabase/functions/polar-webhook/index.ts', billing],
        ['supabase/functions/create-polar-checkout/index.ts\nsupabase/functions/_shared/polar.test.ts', billing],
        ['supabase/functions/_shared/polar.ts\nsupabase/functions/alpha/index.ts', ['alpha', ...billing]],
        ['supabase/functions/_shared/polar.ts\nsupabase/functions/_shared/auth.ts', all],
        ['supabase/functions/alpha/index.ts', ['alpha']],
        ['', []],
    ]) {
        const { cwd } = workspace(t);
        const env = {
            ...Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith('GIT_'))),
            GIT_CONFIG_NOSYSTEM: '1',
            GIT_CONFIG_GLOBAL: '/dev/null',
        };
        const git = (...args) => {
            const result = spawnSync(
                '/usr/bin/git',
                [
                    '-c',
                    'user.name=Harness Test',
                    '-c',
                    'user.email=harness@example.invalid',
                    '-c',
                    'commit.gpgsign=false',
                    '-c',
                    'core.hooksPath=/dev/null',
                    ...args,
                ],
                { cwd, env, encoding: 'utf8' },
            );
            assert.equal(result.status, 0, result.stderr);
            return result.stdout.trim();
        };
        git('init');
        for (const name of ['_shared', ...all]) {
            mkdirSync(join(cwd, 'supabase/functions', name), { recursive: true });
            writeFileSync(join(cwd, 'supabase/functions', name, 'index.ts'), '// baseline\n');
        }
        git('add', 'supabase/functions');
        git('commit', '-m', 'Baseline functions');
        const before = git('rev-parse', 'HEAD');
        for (const file of changes.split('\n').filter(Boolean)) writeFileSync(join(cwd, file), '// changed\n');
        git('add', 'supabase/functions');
        git('commit', '--allow-empty', '-m', 'Fixture push');
        const output = join(cwd, 'output');
        writeFileSync(output, '');
        const result = spawnSync(process.execPath, [join(root, 'scripts/resolve-edge-functions.mjs')], {
            cwd,
            env: {
                ...env,
                FUNCTION_INPUT: '',
                EVENT_NAME: 'push',
                BEFORE_SHA: before,
                GITHUB_OUTPUT: output,
            },
            encoding: 'utf8',
        });
        assert.equal(result.status, 0, result.stderr);
        const contents = readFileSync(output, 'utf8');
        assert.match(contents, /^functions=(.*)$/m, changes);
        assert.deepEqual(JSON.parse(contents.match(/^functions=(.*)$/m)[1]), expected, changes);
    }
});

test('deployment probes reject transport errors, 5xx and boot errors', (t) => {
    const { cwd, env, mock } = workspace(t);
    mock('sleep', 'exit 0');
    mock('curl', 'printf "%s" "$BODY" > body.txt\nprintf "%s" "$HTTP_CODE"\nexit "$CURL_EXIT"');
    for (const [code, exit, body, expected] of [
        ['200', '0', '{}', 0],
        ['400', '0', '{}', 0],
        ['401', '0', '{}', 0],
        ['403', '0', '{}', 0],
        ['500', '0', '{}', 1],
        ['503', '0', '{}', 1],
        ['200', '0', '{"code":"BOOT_ERROR"}', 1],
        ['000', '7', '', 1],
        ['000', '28', '', 1],
        ['000', '0', '', 1],
    ]) {
        const result = spawnSync('bash', ['-e', '-c', runBlock('Probe deployed functions')], {
            cwd,
            env: {
                ...env,
                FUNCTIONS_JSON: '["alpha"]',
                SUPABASE_URL: 'https://fixture.invalid',
                ANON_KEY: 'fixture',
                HTTP_CODE: code,
                CURL_EXIT: exit,
                BODY: body,
            },
            encoding: 'utf8',
        });
        assert.equal(result.status, expected, `${code}/${exit}: ${result.stdout}\n${result.stderr}`);
    }
    for (const [fn, body] of [
        ['firstcrack-mcp', '{"error":"Firstcrack connection is not enabled"}'],
        ['firstcrack-oauth', '{"error":"temporarily_unavailable"}'],
    ]) {
        const disabled = spawnSync('bash', ['-e', '-c', runBlock('Probe deployed functions')], {
            cwd,
            env: {
                ...env,
                FUNCTIONS_JSON: JSON.stringify([fn]),
                SUPABASE_URL: 'https://fixture.invalid',
                ANON_KEY: 'fixture',
                HTTP_CODE: '503',
                CURL_EXIT: '0',
                BODY: body,
            },
            encoding: 'utf8',
        });
        assert.equal(disabled.status, 0, `${fn}: ${disabled.stdout}\n${disabled.stderr}`);
        const booted = spawnSync('bash', ['-e', '-c', runBlock('Probe deployed functions')], {
            cwd,
            env: {
                ...env,
                FUNCTIONS_JSON: JSON.stringify([fn]),
                SUPABASE_URL: 'https://fixture.invalid',
                ANON_KEY: 'fixture',
                HTTP_CODE: '503',
                CURL_EXIT: '0',
                BODY: `${body} BOOT_ERROR`,
            },
            encoding: 'utf8',
        });
        assert.equal(booted.status, 1, fn);
    }
    // A successful curl that writes no body must not inherit a previous BOOT_ERROR response.
    writeFileSync(join(cwd, 'body.txt'), 'BOOT_ERROR');
    mock('curl', 'printf 204');
    const result = spawnSync('bash', ['-e', '-c', runBlock('Probe deployed functions')], {
        cwd,
        env: { ...env, FUNCTIONS_JSON: '["alpha"]', SUPABASE_URL: 'https://fixture.invalid', ANON_KEY: 'fixture' },
        encoding: 'utf8',
    });
    assert.equal(result.status, 0, result.stdout);
});

test('release policy fails closed and is shared by CLI, local release and workflow', (t) => {
    const checks = [
        'check',
        'test',
        'sidecar',
        'semgrep',
        'gitleaks',
        'edge-check',
        'actionlint',
        'zizmor',
        'native-tests',
    ];
    const green = checks.map((name) => ({ name, status: 'completed', conclusion: 'success' }));
    const cases = [
        [green, 'ok'],
        [[], 'empty'],
        [green.slice(1), 'pending'],
        [green.filter((run) => run.name !== 'native-tests'), 'pending'],
        [green.map((run) => (run.name === 'native-tests' ? { ...run, conclusion: 'failure' } : run)), 'failed'],
        [[...green, { name: 'native-tests (macos-15-intel)', status: 'completed', conclusion: 'failure' }], 'ok'],
    ];
    for (const conclusion of [
        'skipped',
        'action_required',
        'neutral',
        'failure',
        'cancelled',
        'timed_out',
        'stale',
        'unknown',
        null,
    ]) {
        cases.push([[{ ...green[0], conclusion }, ...green.slice(1)], 'failed']);
    }
    for (const status of ['queued', 'in_progress']) {
        cases.push([[{ ...green[0], status, conclusion: null }, ...green.slice(1)], 'pending']);
    }
    const { cwd, env, mock } = workspace(t);
    mkdirSync(join(cwd, 'scripts'));
    for (const file of ['release.mjs', 'check-release-ci.mjs', 'release-commit.mjs'])
        writeFileSync(join(cwd, 'scripts', file), read(`scripts/${file}`));
    writeFileSync(join(cwd, 'package.json'), '{"version":"1.0.0"}');
    writeFileSync(join(cwd, 'scripts/version-bump.mjs'), 'process.stdout.write("BUMP_REACHED"); process.exit(42);');
    mock('git', 'if [ "$1" = rev-parse ]; then printf fixture; fi');
    mock('gh', 'printf "%s" "$CHECK_RUNS"');
    assert.match(read('.github/workflows/release.yml'), /node scripts\/check-release-ci\.mjs/);
    const ci = read('.github/workflows/ci.yml');
    const checkJob = ci.slice(ci.indexOf('\n  check:'), ci.indexOf('\n  test:'));
    assert.match(checkJob, /pnpm check:architecture/);
    assert.match(checkJob, /pnpm check:bundle/);
    for (const name of checks) assert.match(ci, new RegExp(`\\n  ${name.split(' (')[0]}:`));
    assert.doesNotMatch(ci, /\n {2}architecture:/);
    assert.doesNotMatch(ci, /\n {2}bundle:/);
    for (const [runs, expected] of cases) {
        assert.equal(releaseCiStatus(runs), expected);
        const cli = spawnSync(process.execPath, [join(root, 'scripts/check-release-ci.mjs')], {
            input: JSON.stringify(runs),
            encoding: 'utf8',
        });
        assert.equal(cli.status, 0, cli.stderr);
        assert.equal(cli.stdout.trim(), expected);
        const local = spawnSync(process.execPath, ['scripts/release.mjs', 'patch'], {
            cwd,
            env: { ...env, CHECK_RUNS: JSON.stringify(runs) },
            encoding: 'utf8',
        });
        assert.equal(local.stdout.includes('BUMP_REACHED'), expected === 'ok', local.stderr);
    }
});

test('release picks our Mac only when it can build, and stops before the bump when it is forced but unavailable', (t) => {
    const { cwd, env, mock } = workspace(t);
    const log = join(cwd, 'gh.log');
    mkdirSync(join(cwd, 'scripts'));
    for (const file of ['release.mjs', 'check-release-ci.mjs', 'release-commit.mjs'])
        writeFileSync(join(cwd, 'scripts', file), read(`scripts/${file}`));
    writeFileSync(join(cwd, 'package.json'), '{"version":"1.0.0"}');
    writeFileSync(join(cwd, 'scripts/version-bump.mjs'), 'process.stdout.write("BUMP_REACHED"); process.exit(42);');
    mock('git', 'exit 0');
    mock('curl', '[ "$APP_RUNNING" = true ]');
    mock(
        'gh',
        'case "$*" in *actions/runners*) printf "%s" "$ONLINE";; variable*) printf "%s" "$5" > "$GH_LOG";; esac',
    );
    const local = 'first-crack-mac';
    const github = 'macos-latest';
    for (const [flag, ONLINE, APP_RUNNING, expected] of [
        [null, '1', 'false', local],
        [null, '0', 'false', github],
        [null, '', 'false', github],
        [null, '1', 'true', github],
        ['--mac=github', '1', 'false', github],
        ['--mac=local', '1', 'false', local],
        ['--mac=local', '0', 'false', null],
        ['--mac=local', '1', 'true', null],
        ['--mac=typo', '1', 'false', null],
    ]) {
        writeFileSync(log, '');
        const result = spawnSync(
            process.execPath,
            ['scripts/release.mjs', 'patch', '--force', ...(flag ? [flag] : [])],
            { cwd, env: { ...env, ONLINE, APP_RUNNING, GH_LOG: log }, encoding: 'utf8' },
        );
        const label = `${flag} online=${ONLINE} app=${APP_RUNNING}`;
        assert.equal(readFileSync(log, 'utf8'), expected ?? '', `${label}: ${result.stderr}`);
        assert.equal(result.stdout.includes('BUMP_REACHED'), expected !== null, label);
    }
});

test('release skips the push tests only for a version-only commit whose parent passed CI', (t) => {
    const green = [...read('scripts/check-release-ci.mjs').matchAll(/^ {4}'([\w-]+)',$/gm)].map(([, name]) => ({
        name,
        status: 'completed',
        conclusion: 'success',
    }));
    for (const [label, flags, extra, expected] of [
        ['green parent', [], '', '1'],
        ['CI not checked', ['--force'], '', ''],
        ['another file in the commit', [], 'other.txt', ''],
    ]) {
        const { cwd, env: inherited, mock } = workspace(t);
        // This suite also runs inside a push hook, whose GIT_* variables would point at the real repository.
        const env = Object.fromEntries(Object.entries(inherited).filter(([key]) => !key.startsWith('GIT_')));
        const remote = mkdtempSync(join(tmpdir(), 'release-remote-'));
        t.after(() => rmSync(remote, { recursive: true, force: true }));
        const log = join(remote, 'push.log');
        const git = (...args) => execFileSync('git', args, { cwd, env, encoding: 'utf8' });
        mkdirSync(join(cwd, 'scripts'));
        mkdirSync(join(cwd, 'src-tauri'));
        for (const file of ['release.mjs', 'check-release-ci.mjs', 'release-commit.mjs'])
            writeFileSync(join(cwd, 'scripts', file), read(`scripts/${file}`));
        for (const file of ['package.json', 'src-tauri/tauri.conf.json'])
            writeFileSync(join(cwd, file), '{\n  "version": "1.0.0"\n}\n');
        for (const file of ['src-tauri/Cargo.toml', 'src-tauri/Cargo.lock'])
            writeFileSync(join(cwd, file), 'version = "1.0.0"\n');
        writeFileSync(
            join(cwd, 'scripts/version-bump.mjs'),
            `import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
for (const file of ['package.json', 'src-tauri/tauri.conf.json', 'src-tauri/Cargo.toml', 'src-tauri/Cargo.lock'])
    writeFileSync(file, readFileSync(file, 'utf8').replace('1.0.0', process.argv[2]));
if (process.env.EXTRA) {
    writeFileSync(process.env.EXTRA, 'x');
    execFileSync('git', ['add', process.env.EXTRA]);
}`,
        );
        mock('gh', 'case "$*" in *check-runs*) printf "%s" "$CHECK_RUNS";; *actions/runners*) printf 0;; esac');
        git('init', '-q', '-b', 'main');
        git('config', 'user.name', 'test');
        git('config', 'user.email', 'test@example.com');
        git('config', 'commit.gpgsign', 'false');
        git('config', 'core.hooksPath', join(cwd, '.git/hooks'));
        git('add', '-A');
        git('commit', '-qm', 'base');
        git('init', '-q', '--bare', join(remote, 'origin.git'));
        git('remote', 'add', 'origin', join(remote, 'origin.git'));
        git('push', '-q', 'origin', 'main');
        writeFileSync(join(cwd, '.git/hooks/pre-push'), '#!/bin/sh\nprintf "%s" "$SKIP_VERIFY" > "$PUSH_LOG"\n', {
            mode: 0o755,
        });
        const result = spawnSync(process.execPath, ['scripts/release.mjs', 'patch', '--mac=github', ...flags], {
            cwd,
            env: { ...env, SKIP_VERIFY: '', CHECK_RUNS: JSON.stringify(green), EXTRA: extra, PUSH_LOG: log },
            encoding: 'utf8',
        });
        assert.equal(result.status, 0, `${label}: ${result.stderr}`);
        assert.equal(readFileSync(log, 'utf8'), expected, label);
        assert.match(git('ls-remote', 'origin'), /refs\/tags\/v1\.0\.1/, label);
    }
});

test('official release workflows publish and roll back supported platforms without touching Intel files', (t) => {
    for (const workflow of ['release.yml', 'warm-release-cache.yml', 'ci.yml']) {
        assert.doesNotMatch(read(`.github/workflows/${workflow}`), /macos-15-intel|x86_64-apple-darwin/);
    }
    const { cwd, env, mock } = workspace(t);
    const log = join(cwd, 'aws.log');
    mock(
        'aws',
        `printf '%s\\n' "$*" >> "$AWS_LOG"
case "$*" in *x86_64.app.tar.gz*|*x86_64.dmg*|*First-Crack-x64.dmg*) exit 1;; esac
case "$*" in "s3 ls "*Setup.exe*) [ "$NO_SETUP" != true ] || exit 1;; esac
for arg in "$@"; do
  case "$arg" in sigs/*.sig) printf fixture-signature > "$arg";; esac
done
case "$*" in *app.tar.gz*) [ "$FAIL_UPLOAD" != true ] || exit 1;; esac`,
    );
    for (const [target, files] of [
        ['macos-aarch64-apple-darwin', ['First Crack.app.tar.gz', 'First Crack.app.tar.gz.sig', 'First Crack.dmg']],
        ['windows-x86_64-pc-windows-msvc', ['First Crack.msi', 'First Crack.msi.sig', 'First-Crack-Setup.exe']],
    ]) {
        const directory = join(cwd, 'artifacts', target);
        mkdirSync(directory, { recursive: true });
        for (const file of files) writeFileSync(join(directory, file), 'fixture-signature');
    }
    const releaseEnv = {
        ...env,
        AWS_LOG: log,
        R2_ENDPOINT: 'https://r2.invalid',
        R2_BUCKET: 'fixture',
        R2_PUBLIC_URL: 'https://download.invalid',
        GITHUB_ENV: join(cwd, 'github-env'),
        FAIL_UPLOAD: 'false',
    };
    const signatures = spawnSync(
        'bash',
        ['-e', '-c', runBlock('Validate artifact signatures', '_publish-r2-reusable.yml')],
        { cwd, env: releaseEnv, encoding: 'utf8' },
    );
    assert.equal(signatures.status, 0, signatures.stdout + signatures.stderr);
    for (const [workflow, step, version] of [
        ['_publish-r2-reusable.yml', 'Upload binaries & latest.json to R2', '1.3.27'],
        ['rollback.yml', 'Build latest.json + restore pointer and landing aliases', '1.3.26'],
        ['rollback.yml', 'Build latest.json + restore pointer and landing aliases', '1.3.27'],
    ]) {
        writeFileSync(log, '');
        const result = spawnSync('bash', ['-e', '-c', runBlock(step, workflow)], {
            cwd,
            env: { ...releaseEnv, VERSION: version },
            encoding: 'utf8',
        });
        assert.equal(result.status, 0, `${workflow}: ${result.stdout}\n${result.stderr}`);
        const manifest = JSON.parse(readFileSync(join(cwd, 'latest.json'), 'utf8'));
        assert.equal(manifest.version, version);
        assert.deepEqual(Object.keys(manifest.platforms).sort(), ['darwin-aarch64', 'windows-x86_64']);
        for (const platform of Object.values(manifest.platforms)) {
            assert.ok(platform.signature);
            assert.ok(platform.url.startsWith(`https://download.invalid/releases/${version}/First-Crack-`));
        }
        const calls = readFileSync(log, 'utf8');
        assert.doesNotMatch(calls, /x86_64\.app\.tar\.gz|x86_64\.dmg|First-Crack-x64\.dmg/);
        assert.match(calls, /releases\/latest\.json/);
        assert.match(calls, /releases\/latest\/First-Crack-arm64\.dmg/);
        assert.match(calls, /releases\/latest\/First-Crack-Windows\.msi/);
        assert.match(calls, /releases\/latest\/First-Crack-Setup\.exe/);
        // The updater would run an exe as an NSIS installer.
        assert.match(manifest.platforms['windows-x86_64'].url, /\.msi$/);
    }
    // The setup exe is optional: a failed build or an older rollback target must not stop either workflow.
    rmSync(join(cwd, 'artifacts/windows-x86_64-pc-windows-msvc/First-Crack-Setup.exe'));
    for (const [workflow, step] of [
        ['_publish-r2-reusable.yml', 'Upload binaries & latest.json to R2'],
        ['rollback.yml', 'Validate target artifacts on R2'],
        ['rollback.yml', 'Build latest.json + restore pointer and landing aliases'],
    ]) {
        writeFileSync(log, '');
        const result = spawnSync('bash', ['-e', '-c', runBlock(step, workflow)], {
            cwd,
            env: { ...releaseEnv, VERSION: '1.3.27', NO_SETUP: 'true' },
            encoding: 'utf8',
        });
        assert.equal(result.status, 0, `${workflow} without setup: ${result.stdout}\n${result.stderr}`);
        assert.doesNotMatch(readFileSync(log, 'utf8'), /s3 cp .*Setup\.exe/);
    }
    writeFileSync(log, '');
    const validation = spawnSync('bash', ['-e', '-c', runBlock('Validate target artifacts on R2', 'rollback.yml')], {
        cwd,
        env: { ...releaseEnv, VERSION: '1.3.27' },
        encoding: 'utf8',
    });
    assert.equal(validation.status, 0, validation.stderr);
    assert.doesNotMatch(readFileSync(log, 'utf8'), /x86_64\.app\.tar\.gz|x86_64\.dmg|First-Crack-x64\.dmg/);
    writeFileSync(log, '');
    const failed = spawnSync(
        'bash',
        ['-e', '-c', runBlock('Upload binaries & latest.json to R2', '_publish-r2-reusable.yml')],
        { cwd, env: { ...releaseEnv, VERSION: '1.3.27', FAIL_UPLOAD: 'true' }, encoding: 'utf8' },
    );
    assert.equal(failed.status, 1, failed.stdout);
    assert.doesNotMatch(readFileSync(log, 'utf8'), /releases\/latest\.json/);
    mock('curl', `printf '%s\\n' "$*" >> "$AWS_LOG"\nif [ "$3" = -o ]; then cp "$MANIFEST" "$4"; fi`);
    for (const [platforms, status] of [
        [
            {
                'darwin-aarch64': { url: 'https://fixture.invalid/arm64', signature: 'arm' },
                'windows-x86_64': { url: 'https://fixture.invalid/windows', signature: 'win' },
            },
            0,
        ],
        [{ 'darwin-aarch64': { url: 'https://fixture.invalid/arm64', signature: 'arm' } }, 1],
    ]) {
        writeFileSync(join(cwd, 'public.json'), JSON.stringify({ version: '1.3.27', platforms }));
        const health = spawnSync(
            'bash',
            ['-e', '-c', runBlock('Fetch and validate latest.json', 'updater-healthcheck.yml')],
            {
                cwd,
                env: { ...releaseEnv, MANIFEST: join(cwd, 'public.json') },
                encoding: 'utf8',
            },
        );
        assert.equal(health.status, status, health.stdout + health.stderr);
    }
    assert.doesNotMatch(readFileSync(log, 'utf8'), /First-Crack-x64\.dmg/);
});
