import pluginQuery from '@tanstack/eslint-plugin-query';
import reactHooks from 'eslint-plugin-react-hooks';
import reactRefresh from 'eslint-plugin-react-refresh';
import globals from 'globals';
import tseslint from 'typescript-eslint';

// Network fault tolerance (docs/agent/network-resilience.md). A request without a deadline hangs
// until the OS gives up, holding pending UI, run locks and cron budgets. Existing call sites are
// grandfathered in eslint-suppressions.json; each entry there is a fix backlog item.
const FETCH_DEADLINE_MESSAGE =
    'fetch() needs a deadline: pass an options object literal with `signal` (AbortSignal.timeout, or AbortSignal.any with the caller signal). See docs/agent/network-resilience.md.';
const networkDeadlineSyntax = [
    {
        selector: "CallExpression[callee.name='fetch'][arguments.length=1]",
        message: FETCH_DEADLINE_MESSAGE,
    },
    {
        selector: "CallExpression[callee.name='fetch'] > .arguments:nth-child(2):not(ObjectExpression)",
        message: FETCH_DEADLINE_MESSAGE,
    },
    {
        selector:
            "CallExpression[callee.name='fetch'] > ObjectExpression.arguments:nth-child(2):not(:has(> Property[key.name='signal']))",
        message: FETCH_DEADLINE_MESSAGE,
    },
];
// Deadlines live in one module per runtime (src/shared/lib/network-deadlines.ts,
// supabase/functions/_shared/http.ts) so they can be tuned for far regions in one place: the database
// is single-region and the app is used worldwide.
networkDeadlineSyntax.push({
    selector:
        ":matches(CallExpression[callee.object.name='AbortSignal'][callee.property.name='timeout'], CallExpression[callee.name='withDeadline']) > Literal.arguments",
    message:
        'Use a named deadline from network-deadlines.ts (webview) or _shared/http.ts (Edge) with withDeadline(), not a literal timeout. See docs/agent/network-resilience.md.',
});
// The owning module sets the deadline fetch and auth options; a second client would silently have neither.
networkDeadlineSyntax.push({
    selector:
        "ImportDeclaration[source.value=/@supabase\\/supabase-js/] > ImportSpecifier[imported.name='createClient']",
    message:
        'Create Supabase clients only in src/shared/lib/supabase.ts or supabase/functions/_shared/auth.ts (createUserClient/serviceClient), which carry the request deadline.',
});
// A literal count retries 4xx and deterministic PostgREST refusals, and ignores whether the call is safe to repeat.
const queryRetrySyntax = [
    {
        selector: "Property[key.name='retry'][value.type='Literal']:not([value.value=false])",
        message:
            'Use a retry predicate (retryUnlessClientRefusal from @shared/lib/sentry, or one that skips 4xx), not a literal count. See docs/agent/network-resilience.md.',
    },
];

export default tseslint.config(
    { ignores: ['dist', 'src-tauri'] },
    {
        extends: [...tseslint.configs.recommended],
        files: ['**/*.{ts,tsx}'],
        languageOptions: {
            ecmaVersion: 2020,
            globals: globals.browser,
        },
        plugins: {
            'react-hooks': reactHooks,
            'react-refresh': reactRefresh,
        },
        rules: {
            ...reactHooks.configs.recommended.rules,
            'react-refresh/only-export-components': ['warn', { allowConstantExport: true }],

            // Biome이 대체하는 규칙 — ESLint에서는 off
            // (set-state-in-effect는 Biome에 대응 규칙이 없어 켜 둠 — recommended 기본 error)
            'react-hooks/exhaustive-deps': 'off',
            'react-hooks/preserve-manual-memoization': 'off',
            'react-hooks/incompatible-library': 'off',
            '@typescript-eslint/no-explicit-any': 'off',
            '@typescript-eslint/no-unused-vars': 'off',
        },
    },
    // type-aware 규칙 — Biome이 못 잡는 타입 기반 검사. tsconfig 프로젝트에 속한 src만 대상
    // (supabase/functions는 Deno라 projectService 파싱 불가)
    // tests: tsconfig.json exclude + tsconfig.test.json — projectService can't resolve them
    {
        files: ['src/**/*.{ts,tsx}'],
        ignores: ['src/**/*.{test,spec}.{ts,tsx}'],
        languageOptions: {
            parserOptions: { projectService: true, tsconfigRootDir: import.meta.dirname },
        },
        plugins: { '@tanstack/query': pluginQuery },
        rules: {
            // queryKey 누락 변수, 쿼리 결과 객체를 deps에, queryFn void 반환 등 (no-void-query-fn은 타입 필요)
            ...pluginQuery.configs['flat/recommended'][0].rules,
            '@tanstack/query/exhaustive-deps': ['error', { allowlist: { variables: ['qc'] } }],
            '@typescript-eslint/no-unnecessary-condition': 'warn',
            '@typescript-eslint/require-array-sort-compare': 'error',
            '@typescript-eslint/no-unnecessary-type-assertion': 'warn',

            // 비동기 정확성 — await 누락/promise 오용
            // Biome nursery에도 같은 룰이 있지만 타입 추론이 얕아 실측 0/112 검출 → ESLint 유지
            '@typescript-eslint/no-floating-promises': 'error',
            '@typescript-eslint/no-misused-promises': ['error', { checksVoidReturn: { attributes: false } }],
            '@typescript-eslint/await-thenable': 'error',
            '@typescript-eslint/return-await': ['error', 'in-try-catch'],
        },
    },
    // Render-loop and network guards share this block: a second `no-restricted-syntax` block for
    // src would replace this selector list instead of merging with it.
    // Render-loop guards: a value that is a new reference every render, once it reaches effect deps
    // or a store write, re-renders forever (React #185; 1.3.29 blank window).
    {
        files: ['src/**/*.{ts,tsx}'],
        ignores: ['src/**/*.{test,spec}.{ts,tsx}'],
        rules: {
            // Tauri webview turns these into async shims: code after `confirm()` runs before the answer (#440).
            'no-restricted-globals': [
                'error',
                ...['alert', 'confirm', 'prompt'].map((name) => ({
                    name,
                    message:
                        'Async shim in Tauri webview (#440). Use @tauri-apps/plugin-dialog or the app dialog/toast.',
                })),
            ],
            'no-restricted-properties': [
                'error',
                ...['window', 'globalThis'].flatMap((object) =>
                    ['alert', 'confirm', 'prompt'].map((property) => ({
                        object,
                        property,
                        message:
                            'Async shim in Tauri webview (#440). Use @tauri-apps/plugin-dialog or the app dialog/toast.',
                    })),
                ),
            ],
            'no-restricted-syntax': [
                'error',
                {
                    selector:
                        'VariableDeclarator[init.callee.name=/^use[A-Z]/] > ObjectPattern > Property > AssignmentPattern[right.type=/^(ArrayExpression|ObjectExpression)$/]',
                    message:
                        'Hook result default `= []`/`= {}` is a new reference every render. Use EMPTY_ARRAY / EMPTY_OBJECT from @shared/lib/empty.',
                },
                {
                    selector:
                        ':function > ObjectPattern.params > Property > AssignmentPattern[right.type=/^(ArrayExpression|ObjectExpression)$/]',
                    message:
                        'Param default `= []`/`= {}` is a new reference every render. Use EMPTY_ARRAY / EMPTY_OBJECT from @shared/lib/empty.',
                },
                {
                    selector: 'CallExpression[callee.name=/^use(\\w+Store|Machines)$/][arguments.length=0]',
                    message:
                        'Store hook without a selector re-renders on every store change. Select the fields you use.',
                },
                {
                    selector:
                        'CallExpression[callee.name=/^use(\\w+Store|Machines)$/] > ArrowFunctionExpression[body.type=/^(ArrayExpression|ObjectExpression)$/]',
                    message: 'Zustand selector returns a new object/array every call (#185). Wrap it in useShallow.',
                },
                {
                    selector:
                        'CallExpression[callee.name=/^use(\\w+Store|Machines)$/] > ArrowFunctionExpression > CallExpression.body[callee.property.name=/^(map|filter|slice|concat|flat|flatMap|toSorted|toReversed|toSpliced|keys|values|entries|fromEntries|assign)$/]',
                    message:
                        'Zustand selector derives a new value every call (#185). Select the source and derive with useMemo, or wrap in useShallow.',
                },
                {
                    selector:
                        'CallExpression[callee.name=/^use(\\w+Store|Machines)$/] > ArrowFunctionExpression > LogicalExpression.body[right.type=/^(ArrayExpression|ObjectExpression)$/]',
                    message:
                        'Zustand selector fallback `?? []` is a new reference every call (#185). Use EMPTY_ARRAY / EMPTY_OBJECT from @shared/lib/empty.',
                },
                ...networkDeadlineSyntax,
                ...queryRetrySyntax,
            ],
        },
    },
    // FSD layer direction (alias imports only; relative same-slice imports are fine)
    {
        files: ['src/shared/**/*.{ts,tsx}'],
        ignores: ['src/**/*.{test,spec}.{ts,tsx}'],
        rules: {
            'no-restricted-imports': [
                'error',
                {
                    patterns: [
                        {
                            group: ['@entities/*', '@features/*', '@widgets/*', '@views/*'],
                            message: 'FSD: shared cannot import upper layers (entities/features/widgets/views).',
                        },
                    ],
                },
            ],
        },
    },
    {
        files: ['src/entities/**/*.{ts,tsx}'],
        ignores: ['src/**/*.{test,spec}.{ts,tsx}'],
        rules: {
            'no-restricted-imports': [
                'error',
                {
                    patterns: [
                        {
                            group: ['@entities/*', '@features/*', '@widgets/*', '@views/*'],
                            message:
                                'FSD: entities cannot import other entities or upper layers; route shared state via @shared.',
                        },
                    ],
                },
            ],
        },
    },
    {
        // Same-slice `@features/<self>/…` imports are allowed; cross-feature is enforced by scan/CI later.
        files: ['src/features/**/*.{ts,tsx}'],
        ignores: ['src/**/*.{test,spec}.{ts,tsx}'],
        rules: {
            'no-restricted-imports': [
                'error',
                {
                    patterns: [
                        {
                            group: ['@widgets/*', '@views/*'],
                            message: 'FSD: features cannot import widgets/views; compose in widgets/views.',
                        },
                    ],
                },
            ],
        },
    },
    {
        // Widgets may compose other widgets today; only reverse view imports are hard-blocked.
        files: ['src/widgets/**/*.{ts,tsx}'],
        ignores: ['src/**/*.{test,spec}.{ts,tsx}'],
        rules: {
            'no-restricted-imports': [
                'error',
                {
                    patterns: [
                        {
                            group: ['@views/*'],
                            message: 'FSD: widgets cannot import views (reverse layer).',
                        },
                    ],
                },
            ],
        },
    },
    // Edge Functions (Deno): only the network deadline guard. Not type-aware (no tsconfig project).
    {
        files: ['supabase/functions/**/*.ts'],
        ignores: ['supabase/functions/**/*.test.ts', 'supabase/functions/**/*_test.ts'],
        rules: {
            'no-restricted-syntax': ['error', ...networkDeadlineSyntax],
        },
    },
);
