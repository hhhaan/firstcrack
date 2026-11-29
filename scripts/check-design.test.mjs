import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const script = join(dirname(fileURLToPath(import.meta.url)), 'check-design.mjs');
const BUTTON = '<button type="button" />';

// Spawn the real CLI in a throwaway tree: files → baseline (--init) → edits → the run under test.
function run(before, after, args = []) {
    const root = mkdtempSync(join(tmpdir(), 'firstcrack-design-'));
    const put = (files) => {
        for (const [file, content] of Object.entries(files)) {
            mkdirSync(dirname(join(root, file)), { recursive: true });
            writeFileSync(join(root, file), content);
        }
    };
    const cli = (extra) => spawnSync(process.execPath, [script, ...extra], { cwd: root, encoding: 'utf8' });
    try {
        mkdirSync(join(root, 'scripts'), { recursive: true });
        put(before);
        assert.equal(cli(['--init']).status, 0);
        put(after);
        const result = cli(args);
        const baseline = JSON.parse(readFileSync(join(root, 'scripts/design-baseline.json'), 'utf8'));
        return { ...result, baseline, recheck: () => cli([]) };
    } finally {
        rmSync(root, { recursive: true, force: true });
    }
}

test('passes when nothing changed, and skips tests and the wrapper layer', () => {
    const files = {
        'src/views/a.tsx': `${BUTTON}<p className="text-[13px] text-[15px] rounded-[10px] shadow-[0_1px] bg-[rgba(0,0,0,.1)] text-[#112233]" />`,
        'src/views/a.test.tsx': BUTTON,
        'src/shared/ui/Button.tsx': BUTTON,
    };
    const result = run(files, {});
    assert.equal(result.status, 0, result.stderr);
    assert.deepEqual(result.baseline['raw-button'], { 'src/views/a.tsx': 1 });
    // text-[13px] is a documented size, text-[15px] is not, text-[#112233] is a color.
    assert.equal(result.baseline['arbitrary-font-size']['src/views/a.tsx'], 1);
    assert.equal(result.baseline['hardcoded-color']['src/views/a.tsx'], 2);
});

test('fails when a file gains a violation or a new file starts with one', () => {
    const grown = run({ 'src/views/a.tsx': BUTTON }, { 'src/views/a.tsx': BUTTON + BUTTON });
    assert.equal(grown.status, 1);
    assert.match(grown.stderr, /src\/views\/a\.tsx — raw-button: 1 → 2/);
    assert.match(grown.stderr, /@shared\/ui/);

    const fresh = run({ 'src/views/a.tsx': BUTTON }, { 'src/views/b.tsx': '<i className="text-[15px]" />' });
    assert.equal(fresh.status, 1);
    assert.match(fresh.stderr, /src\/views\/b\.tsx — arbitrary-font-size: 0 → 1/);
});

test('an improvement must be locked in, and --update only lowers', () => {
    const before = { 'src/views/a.tsx': BUTTON + BUTTON, 'src/views/b.tsx': BUTTON };
    const after = { 'src/views/a.tsx': BUTTON, 'src/views/b.tsx': BUTTON + BUTTON };

    const stale = run(before, { 'src/views/a.tsx': BUTTON });
    assert.equal(stale.status, 1);
    assert.match(stale.stderr, /pnpm check:design --update/);

    // a improved and b got worse in the same change: a is lowered, b keeps its old ceiling and still fails.
    const updated = run(before, after, ['--update']);
    assert.equal(updated.status, 1);
    assert.deepEqual(updated.baseline['raw-button'], { 'src/views/a.tsx': 1, 'src/views/b.tsx': 1 });
});
