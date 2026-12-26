// A release bump commit made by release.mjs carries `CI-Parent: <sha>`: its parent already passed CI
// and only version lines differ, so ci.yml skips it and the release gate reads the parent's checks.
import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

export const BUMP_FILES = ['package.json', 'src-tauri/tauri.conf.json', 'src-tauri/Cargo.toml', 'src-tauri/Cargo.lock'];

const VERSION_LINE = /^[-+]\s*(?:"version": "\d+\.\d+\.\d+",?|version = "\d+\.\d+\.\d+")$/;

const git = (args, cwd) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim(); // NOSONAR javascript:S4036

export function onlyVersionChanged(base, head, file, cwd = process.cwd()) {
    const diff = git(['diff', '--no-ext-diff', '--no-color', '-U0', base, head, '--', file], cwd).split('\n');
    const changed = diff.slice(diff.findIndex((line) => line.startsWith('@@'))).filter((line) => /^[-+]/.test(line));
    return (
        changed.length === 2 &&
        changed[0].startsWith('-') &&
        changed[1].startsWith('+') &&
        changed.every((line) => VERSION_LINE.test(line))
    );
}

// The commit whose CI result stands for `sha`. Anything unexpected returns the commit itself,
// whose checks were skipped, so the release gate fails instead of trusting the marker.
export function ciCommit(sha, cwd = process.cwd()) {
    let commit = sha;
    for (;;) {
        const parent = git(['log', '-1', '--format=%B', commit], cwd).match(/^CI-Parent: ([0-9a-f]{40})$/m)?.[1];
        if (!parent || git(['rev-parse', `${commit}^`], cwd) !== parent) return commit;
        const files = git(['diff', '--name-only', parent, commit], cwd).split('\n');
        if (!files.every((file) => BUMP_FILES.includes(file) && onlyVersionChanged(parent, commit, file, cwd))) {
            return commit;
        }
        commit = parent;
    }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
    process.stdout.write(`${ciCommit(process.argv[2])}\n`);
}
