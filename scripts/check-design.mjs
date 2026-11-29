// Design ratchet: per-file counts of off-system styling may only go down.
// A file may not gain violations, a new file starts at zero, and an improvement must be
// locked in with --update so nobody can spend it later.
//
//   node scripts/check-design.mjs            check against the baseline
//   node scripts/check-design.mjs --update   lower the baseline to the current counts (never raises)
//   node scripts/check-design.mjs --init     write the first baseline (refused when one exists)
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';

const SRC = 'src';
const BASELINE = 'scripts/design-baseline.json';

/** `skip` exempts the wrapper layer where the raw element is the implementation. */
const RULES = {
    'arbitrary-radius': {
        pattern: /\brounded(?:-[a-z]{1,2})?-\[/g,
        hint: 'Use a radius step (rounded-md, rounded-lg, ...). New step → add a token in App.css.',
    },
    'arbitrary-font-size': {
        // 13px and 11px are DESIGN.md sizes with no token yet, so their arbitrary form is the system.
        pattern: /\btext-\[(?!(?:11|13)px\])\d/g,
        hint: 'Use a DESIGN.md size: text-[11px], text-xs (12), text-[13px], text-sm (14), text-base (16).',
    },
    'arbitrary-shadow': {
        pattern: /\bshadow-\[/g,
        hint: 'Use a shadow token (shadow-(--shadow-card), shadow-ring, ...). See DESIGN.md Shadows.',
    },
    'hardcoded-color': {
        pattern: /#[0-9a-fA-F]{6}(?:[0-9a-fA-F]{2})?\b|-\[rgba?\(/g,
        hint: 'Use a color token (text-primary, bg-surface, var(--color-*)). New color → add a token in App.css.',
    },
    'raw-button': {
        pattern: /<button\b/g,
        skip: /^src\/shared\/ui\//,
        hint: 'Use a button from @shared/ui (PillButton, SurfaceButton). New look → add a variant there.',
    },
};

const fail = (message) => {
    console.error(`check-design: ${message}`);
    process.exit(1);
};

const scan = () => {
    const counts = Object.fromEntries(Object.keys(RULES).map((rule) => [rule, {}]));
    const files = readdirSync(SRC, { recursive: true })
        .map((file) => `${SRC}/${String(file).replaceAll('\\', '/')}`)
        .filter((file) => file.endsWith('.tsx') && !/\.(test|spec)\.tsx$/.test(file))
        .sort();
    for (const file of files) {
        const source = readFileSync(file, 'utf8');
        for (const [rule, { pattern, skip }] of Object.entries(RULES)) {
            if (skip?.test(file)) continue;
            const count = source.match(pattern)?.length ?? 0;
            if (count) counts[rule][file] = count;
        }
    }
    return counts;
};

const write = (counts) => writeFileSync(BASELINE, `${JSON.stringify(counts, null, 4)}\n`);
const total = (counts) =>
    Object.values(counts).reduce((sum, files) => sum + Object.values(files).reduce((a, b) => a + b, 0), 0);

const mode = process.argv[2];
const current = scan();

if (mode === '--init') {
    if (existsSync(BASELINE)) fail(`${BASELINE} exists. Use --update; it only lowers counts.`);
    write(current);
    console.log(`check-design: baseline written (${total(current)} violations).`);
    process.exit(0);
}

if (!existsSync(BASELINE)) fail(`${BASELINE} is missing. Restore it from git.`);
const baseline = JSON.parse(readFileSync(BASELINE, 'utf8'));

const worse = [];
let improved = 0;
const next = {};
for (const rule of Object.keys(RULES)) {
    next[rule] = {};
    const allowed = baseline[rule] ?? {};
    for (const file of new Set([...Object.keys(allowed), ...Object.keys(current[rule])])) {
        const before = allowed[file] ?? 0;
        const now = current[rule][file] ?? 0;
        if (now > before) worse.push({ rule, file, before, now });
        if (now < before) improved += 1;
        // --update keeps the old ceiling where a file got worse; it never raises one.
        const kept = Math.min(before, now);
        if (kept) next[rule][file] = kept;
    }
}

if (mode === '--update') {
    write(next);
    console.log(`check-design: baseline lowered in ${improved} place(s), ${total(next)} violations left.`);
}

if (worse.length) {
    for (const { rule, file, before, now } of worse) {
        console.error(`check-design: ${file} — ${rule}: ${before} → ${now}\n    ${RULES[rule].hint}`);
    }
    fail(`${worse.length} count(s) went up. Fix the lines you added; the baseline is not raised.`);
}
if (improved && mode !== '--update') {
    fail(`${improved} count(s) dropped. Lock it in: pnpm check:design --update, then commit ${BASELINE}.`);
}
if (mode !== '--update') console.log(`check-design: ok (${total(baseline)} legacy violations left).`);
