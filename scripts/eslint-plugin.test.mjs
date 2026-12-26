import { test } from 'node:test';

import { RuleTester } from 'eslint';
import tseslint from 'typescript-eslint';

import { firstCrack } from './eslint-plugin.mjs';

RuleTester.describe = (_name, run) => run();
RuleTester.it = test;

const tester = new RuleTester({
    languageOptions: { parser: tseslint.parser, parserOptions: { ecmaFeatures: { jsx: true } } },
});

const VIEW = '/repo/src/views/a/A.tsx';
const cls = (value) => `const a = <p className="${value}" />;`;

const CASES = {
    'arbitrary-radius': { good: [cls('rounded-lg')], bad: [cls('rounded-[10px]'), cls('rounded-t-[10px]')] },
    'arbitrary-font-size': { good: [cls('text-[13px] text-[#112233]')], bad: [cls('text-[15px]')] },
    'arbitrary-shadow': { good: [cls('shadow-(--shadow-card)')], bad: [cls('shadow-[0_1px]')] },
    'hardcoded-color': {
        good: [cls('text-primary'), '// #112233\nconst a = 1;'],
        bad: [cls('text-[#112233]'), cls('bg-[rgba(0,0,0,.1)]')],
    },
    'raw-button': {
        good: [
            'const a = <Button />;',
            { code: 'const a = <button type="button" />;', filename: '/repo/src/shared/ui/Button.tsx' },
        ],
        bad: ['const a = <button type="button" />;'],
    },
    'raw-status-color': { good: [cls('text-danger bg-palette-green/12')], bad: [cls('hover:bg-red-700/90')] },
    'no-dark-variant': { good: ["const a = { dark: 'x' };"], bad: [cls('bg-surface dark:bg-main-bg')] },
    'no-gradient': {
        good: [cls('bg-surface')],
        bad: [cls('bg-linear-to-r'), "const a = 'linear-gradient(red, blue)';"],
    },
    'no-tabular-nums': { good: [cls('text-sm')], bad: [cls('text-sm tabular-nums')] },
    'no-accent-checkbox': {
        good: ['const a = <input type="range" className="accent-palette-black" />;'],
        bad: ['const a = <input type="checkbox" className="accent-palette-black" />;'],
    },
    'no-emoji': { good: ["const a = '© 20°C →';"], bad: ["const a = '🔥';"] },
    'mod-shortcut': { good: ["useHotkeys('mod+s', save);"], bad: ["useHotkeys('ctrl+s', save);"] },
    'no-view-query': {
        good: [
            'const qc = useQueryClient();',
            { code: 'const a = useQuery({});', filename: '/repo/src/entities/bean/queries.ts' },
        ],
        bad: ['const a = useQuery({});', 'const a = useMutation<A, B>({});'],
    },
    'no-view-fetch': { good: ['query.refetch(); api.fetch(1);'], bad: ["fetch('/x');"] },
    'no-inline-query-key': {
        good: ['const a = { queryKey: beanKeys.all(id) };'],
        bad: ["const a = { queryKey: ['beans', id] };"],
    },
    'session-cache-write': {
        good: ['qc.setQueryData(beanKeys.all(id), rows);'],
        bad: ['qc.setQueryData<Row[]>(roastSessionKeys.all(id), rows);'],
    },
    'settings-store-only': {
        good: [
            {
                code: "import { LazyStore } from '@tauri-apps/plugin-store';",
                filename: '/repo/src/shared/lib/settings-store.ts',
            },
        ],
        bad: ["import { LazyStore } from '@tauri-apps/plugin-store';"],
    },
    'no-new-persist': {
        good: [
            { code: "import { persist } from 'zustand/middleware';", filename: '/repo/src/shared/store/workspace.ts' },
        ],
        bad: ["import { persist } from 'zustand/middleware';"],
    },
    'sentry-helper-only': {
        good: ["import type { Event } from '@sentry/react';"],
        bad: ["import * as Sentry from '@sentry/react';"],
    },
    'no-static-inline-style': {
        good: ['const a = <p style={{ width }} />;', 'const a = <p style={{ color: "red", width: `${w}px` }} />;'],
        bad: ['const a = <p style={{ color: "red", margin: -8 }} />;'],
    },
    'no-commented-out-code': {
        good: [
            '// Runs first;\n// sorted by bt it would land last.\nconst a = 1;',
            '// biome-ignore lint/a: reason;\nconst a = 1;',
            '/** @type {import("x").Y} */\nconst a = 1;',
        ],
        bad: [
            '// const b = load();\nconst a = 1;',
            '// if (ready) {\n//     start();\n// }\nconst a = 1;',
            'const a = <p>{/* <Card title="x" /> */}</p>;',
            '// ------ helpers\nconst a = 1;',
        ],
    },
};

test('every rule has a case', ({ assert }) => {
    assert.deepEqual(Object.keys(CASES).sort(), Object.keys(firstCrack.rules).sort());
});

const at = (entry) => (typeof entry === 'string' ? { code: entry, filename: VIEW } : entry);
for (const [name, { good, bad }] of Object.entries(CASES)) {
    tester.run(name, firstCrack.rules[name], {
        valid: good.map(at),
        invalid: bad.map((entry) => ({ ...at(entry), errors: 1 })),
    });
}
