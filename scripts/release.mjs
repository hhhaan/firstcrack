#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

import { releaseCiStatus } from './check-release-ci.mjs';
import { ciCommit } from './release-commit.mjs';

const arg = process.argv[2];
const force = process.argv.includes('--force');
const macMode = process.argv.find((flag) => flag.startsWith('--mac='))?.slice('--mac='.length) ?? 'auto';
const MAC_RUNNER_LABEL = 'first-crack-mac';
const BUMP_KINDS = new Set(['patch', 'minor', 'major']);
const SEMVER_RE = /^\d+\.\d+\.\d+$/;
const TAG_RE = /^v\d+\.\d+\.\d+$/;

if (!arg || (!SEMVER_RE.test(arg) && !BUMP_KINDS.has(arg)) || !['auto', 'local', 'github'].includes(macMode)) {
    console.error(
        'Usage: node scripts/release.mjs <major.minor.patch|patch|minor|major> [--mac=local|github] [--force]',
    );
    process.exit(1);
}

const run = (bin, args) => execFileSync(bin, args, { encoding: 'utf8' }).trim(); // NOSONAR javascript:S4036
const runInherit = (bin, args, env = process.env) => execFileSync(bin, args, { stdio: 'inherit', env }); // NOSONAR javascript:S4036
const fail = (msg) => {
    console.error(`\n❌ ${msg}`);
    if (!force) console.error('   (사전확인 스킵: --force — 다운그레이드/기존 태그는 강행 불가)');
    process.exit(1);
};

const parse = (v) => v.split('.').map(Number);
const cmp = (a, b) => {
    const [am, an, ap] = parse(a);
    const [bm, bn, bp] = parse(b);
    return am - bm || an - bn || ap - bp;
};
const fmt = ([m, n, p]) => `${m}.${n}.${p}`;
const bump = (v, kind) => {
    const [m, n, p] = parse(v);
    if (kind === 'major') return fmt([m + 1, 0, 0]);
    if (kind === 'minor') return fmt([m, n + 1, 0]);
    return fmt([m, n, p + 1]);
};
const toVersions = (tags) =>
    tags
        .map((t) => t.trim())
        .filter((t) => TAG_RE.test(t))
        .map((t) => t.slice(1));

const pkgVersion = JSON.parse(readFileSync('package.json', 'utf8')).version;
if (!SEMVER_RE.test(pkgVersion)) {
    fail(`package.json version 비정상: ${pkgVersion}`);
}

const localTagVersions = toVersions(run('git', ['tag', '-l', 'v*']).split('\n'));

let remoteTagVersions = [];
try {
    // refs/tags/v1.0.0 또는 refs/tags/v1.0.0^{} (annotated)
    remoteTagVersions = toVersions(
        run('git', ['ls-remote', '--tags', 'origin'])
            .split('\n')
            .map((line) => line.split(/[\t ]+/).at(-1) ?? '')
            .map((ref) => ref.replace(/^refs\/tags\//, '').replace(/\^\{\}$/, ''))
            .filter(Boolean),
    );
} catch {
    console.warn('⚠️ remote 태그 조회 실패 — 로컬 태그 + package.json 기준 사용');
}

const allKnown = [...new Set([pkgVersion, ...localTagVersions, ...remoteTagVersions])];
const baseline = allKnown.sort(cmp).at(-1);
const maxTag = [...new Set([...localTagVersions, ...remoteTagVersions])].sort(cmp).at(-1);
const version = BUMP_KINDS.has(arg) ? bump(baseline, arg) : arg;

if (!SEMVER_RE.test(version)) {
    fail(`version 비정상: ${version}`);
}

// 다운그레이드/동일 버전 — --force 로도 불가
if (cmp(version, baseline) <= 0) {
    console.error(
        `\n❌ 다운그레이드/동일 버전 금지: target=${version} ≤ baseline=${baseline} (package.json=${pkgVersion}, max-tag=${maxTag ? `v${maxTag}` : '—'})`,
    );
    process.exit(1);
}

const tagName = `v${version}`;
if (!TAG_RE.test(tagName)) {
    fail(`태그 비정상: ${tagName}`);
}
if (localTagVersions.includes(version) || remoteTagVersions.includes(version)) {
    console.error(`\n❌ 태그 이미 존재: ${tagName}`);
    process.exit(1);
}

if (BUMP_KINDS.has(arg)) {
    process.stdout.write(`📦 auto-bump ${arg}: ${baseline} → ${version}\n`);
}

// 태그 전 사전확인 — v1.1.16(red CI 태그) / v1.1.18(push head 아닌 커밋 태그) 재발 방지
// CI를 확인한 부모. 커밋에 남기면 ci.yml이 버전 커밋을 건너뛴다. --force는 확인을 안 했으므로 비워 CI를 돌린다.
let ciParent = null;
if (!force) {
    if (run('git', ['status', '--porcelain']) !== '') {
        fail('working tree가 clean하지 않음 — 커밋/스태시 후 릴리스');
    }

    runInherit('git', ['fetch', 'origin', 'main']);
    const head = run('git', ['rev-parse', 'HEAD']);
    const originMain = run('git', ['rev-parse', 'origin/main']);
    if (head !== originMain) {
        fail(
            `HEAD(${head.slice(0, 7)}) ≠ origin/main(${originMain.slice(0, 7)}) — push 안 된 커밋 위에 태그를 끊으면 릴리스 게이트가 check-run을 찾지 못해 실패함`,
        );
    }

    let runs;
    try {
        runs = JSON.parse(
            run('gh', [
                'api',
                `repos/{owner}/{repo}/commits/${ciCommit(head)}/check-runs`,
                '--jq',
                '[.check_runs[] | {name, status, conclusion}]',
            ]),
        );
    } catch {
        fail('gh api로 CI 상태 조회 실패 — gh auth 확인');
    }
    const status = releaseCiStatus(runs);
    if (status !== 'ok') {
        fail(`CI gate=${status}: ${runs.map((r) => `${r.name}=${r.conclusion ?? r.status}`).join(', ')}`);
    }
    ciParent = head;
    process.stdout.write(`✅ 사전확인 통과 — HEAD=origin/main, CI ${runs.length}종 green, release ${version}\n`);
}

// Mac 빌드를 어디서 돌릴지 태그 전에 정한다. GITHUB_TOKEN은 러너 상태를 못 읽어서 워크플로 안에서는 고를 수 없다.
// 내 Mac이 꺼져 있으면 잡이 대기만 하고, 앱이 9999 포트를 쓰면 사이드카 스모크 테스트가 실패하므로 GitHub Mac으로 보낸다.
const localMacProblem = () => {
    try {
        const query = `[.runners[] | select(.status == "online" and any(.labels[]; .name == "${MAC_RUNNER_LABEL}"))] | length`;
        if (!(Number(run('gh', ['api', 'repos/{owner}/{repo}/actions/runners', '--jq', query])) > 0)) {
            return '내 Mac 러너가 연결돼 있지 않음';
        }
    } catch {
        return '러너 상태 조회 실패';
    }
    try {
        run('curl', ['-s', '-o', '/dev/null', '--max-time', '2', 'http://127.0.0.1:9999/']);
        return 'First Crack 또는 tauri dev 실행 중(9999 포트)';
    } catch {
        return null;
    }
};
const macProblem = macMode === 'github' ? '--mac=github' : localMacProblem();
if (macMode === 'local' && macProblem) fail(`내 Mac에서 빌드할 수 없음: ${macProblem}`);
try {
    run('gh', ['variable', 'set', 'MAC_RUNNER', '--body', macProblem ? 'macos-latest' : MAC_RUNNER_LABEL]);
} catch {
    fail('MAC_RUNNER 변수 설정 실패 — gh auth 확인');
}
process.stdout.write(`🖥️ Mac 빌드: ${macProblem ? `GitHub Mac (${macProblem})` : '내 Mac'}\n`);

runInherit(process.execPath, ['scripts/version-bump.mjs', version]);
runInherit('git', ['add', 'package.json', 'src-tauri/tauri.conf.json', 'src-tauri/Cargo.toml', 'src-tauri/Cargo.lock']);
runInherit('git', [
    'commit',
    '-m',
    `chore(release): bump version to ${version}`,
    ...(ciParent ? ['-m', `CI-Parent: ${ciParent}`] : []),
]);
runInherit('git', ['tag', tagName]);
// CI를 통과한 부모에서 버전 줄만 바뀐 커밋이면 pre-push 테스트를 건너뛴다.
// --force이거나 다른 변경이 섞이면 ciCommit이 HEAD를 그대로 돌려줘 전체 검사가 돈다.
const testedByCi = ciCommit('HEAD') !== 'HEAD';
// --atomic: main과 태그를 한 번에 push. 비원자적 2회 push는 main 거부 시
// 태그만 올라가 "push 안 된 커밋에 태그"(v1.1.18) 재발.
runInherit(
    'git',
    ['push', '--atomic', 'origin', 'main', tagName],
    testedByCi ? { ...process.env, SKIP_VERIFY: '1' } : process.env,
);
