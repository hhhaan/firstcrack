import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

// CI check-run names include matrix suffixes; release preflight and tag gates share this policy.
const required = [
    'check',
    'test',
    'sidecar',
    'semgrep',
    'gitleaks',
    'edge-check',
    'actionlint',
    'zizmor',
    // TEMPORARY, revert after #1018 is fixed: clippy is ignorable (slow Ubuntu apt in CI).
    'native-tests (macos-latest)',
    'native-tests (windows-latest)',
];
const optional = ['paths', 'ios-check'];
// A matrix job skipped by `if` reports one check run under the bare job id, without the suffix.
// ci.yml skips native-tests on main only when nothing Rust changed since the last green main.
const SKIPPED_MATRIX = 'native-tests';

const PENDING_STATUS = ['queued', 'in_progress', 'waiting', 'pending', 'requested'];

function isPending(run) {
    return PENDING_STATUS.includes(run.status) && run.conclusion == null;
}

// One name can have a PR skip and a main success on the same SHA.
// Skipped alone is not success. A failure still fails when another run was skipped.
function verdictFor(name, runs) {
    if (!runs.length) return 'missing';
    const failed = runs.some((run) => !isPending(run) && run.conclusion !== 'success' && run.conclusion !== 'skipped');
    if (failed) return 'failed';
    if (runs.some(isPending)) return 'pending';
    if (runs.some((run) => run.conclusion === 'success')) return 'ok';
    return optional.includes(name) ? 'ok' : 'failed';
}

export function releaseCiStatus(checkRuns) {
    const runs = checkRuns.filter((run) => required.includes(run.name) || optional.includes(run.name));
    if (!runs.length) return 'empty';
    const isNative = (name) => name.startsWith(`${SKIPPED_MATRIX} (`);
    const nativeSkipped =
        checkRuns.some((run) => run.name === SKIPPED_MATRIX && run.conclusion === 'skipped') &&
        !runs.some((run) => isNative(run.name));
    const needed = nativeSkipped ? required.filter((name) => !isNative(name)) : required;
    const verdicts = [
        ...needed.map((name) =>
            verdictFor(
                name,
                runs.filter((run) => run.name === name),
            ),
        ),
        ...optional
            .filter((name) => runs.some((run) => run.name === name))
            .map((name) =>
                verdictFor(
                    name,
                    runs.filter((run) => run.name === name),
                ),
            ),
    ];
    if (verdicts.includes('failed')) return 'failed';
    if (verdicts.includes('missing') || verdicts.includes('pending')) return 'pending';
    return 'ok';
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
    process.stdout.write(`${releaseCiStatus(JSON.parse(readFileSync(0, 'utf8')))}\n`);
}
