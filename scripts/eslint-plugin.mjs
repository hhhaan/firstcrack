import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

import ts from 'typescript';

const SHARED_UI = /\/src\/shared\/ui\//;
const VIEW_LAYER = /\/src\/(?:views|widgets)\//;

const PATTERN_RULES = {
    'arbitrary-radius': {
        pattern: /\brounded(?:-[a-z]{1,2})?-\[/g,
        message: 'Use a radius step (rounded-md, rounded-lg, ...). New step → add a token in App.css.',
    },
    'arbitrary-font-size': {
        // 13px and 11px are DESIGN.md sizes with no token yet, so their arbitrary form is the system.
        pattern: /\btext-\[(?!(?:11|13)px\])\d/g,
        message: 'Use a DESIGN.md size: text-[11px], text-xs (12), text-[13px], text-sm (14), text-base (16).',
    },
    'arbitrary-shadow': {
        pattern: /\bshadow-\[/g,
        message: 'Use a shadow token (shadow-(--shadow-card), shadow-ring, ...). See DESIGN.md Shadows.',
    },
    'hardcoded-color': {
        pattern: /#[0-9a-fA-F]{6}(?:[0-9a-fA-F]{2})?\b|-\[rgba?\(/g,
        files: /\.tsx$/,
        message: 'Use a color token (text-primary, bg-surface, var(--color-*)). New color → add a token in App.css.',
    },
    'raw-button': {
        pattern: /<button\b/g,
        files: /\.tsx$/,
        skip: SHARED_UI,
        message: 'Use Button, IconButton or LinkButton from @shared/ui. New look → add a variant there.',
    },
    'raw-status-color': {
        pattern: /-(?:red|amber|green|emerald)-\d{2,3}\b/g,
        message: 'Color state with the danger, warning or success tokens (text-danger, bg-warning-bg, ...).',
    },
    'no-dark-variant': {
        pattern: /(?<![\w-])dark:[a-z[]/g,
        message: 'Dark mode is removed. Use semantic classes; it returns as one token block in App.css.',
    },
    'no-gradient': {
        pattern: /\bbg-(?:gradient-to|linear|radial|conic)-|\b(?:linear|radial|conic)-gradient\(/g,
        message: 'Use a solid color and a shadow token instead of a gradient.',
    },
    'no-tabular-nums': {
        pattern: /\btabular-nums\b|\bfontVariantNumeric\b/g,
        message: 'App.css already sets tabular-nums on every element. Drop the class.',
    },
    'no-accent-checkbox': {
        pattern: /<input\b(?=[^>]*type="(?:checkbox|radio)")[^>]*\baccent-/g,
        files: /\.tsx$/,
        message: 'App.css draws checkboxes and radios. Use checkboxCls without accent-*.',
    },
    'no-emoji': {
        pattern: /(?![©®™↔↕↩↪▶◀])\p{Extended_Pictographic}/gu,
        message: 'Use a Lucide icon instead of an emoji.',
    },
    'mod-shortcut': {
        pattern: /(['"`])(?:ctrl|control|meta|cmd|command)\+/gi,
        message: 'Use mod+ so the shortcut works on macOS and Windows.',
    },
    'no-view-query': {
        pattern: /\b(?:useQuery|useQueries|useInfiniteQuery|useSuspenseQuery|useMutation)\s*[(<]/g,
        files: VIEW_LAYER,
        message: 'Define query and mutation hooks in entities or features and call them here.',
    },
    'no-view-fetch': {
        pattern: /(?<![.\w])fetch\(/g,
        files: VIEW_LAYER,
        message: 'Make network calls in entities or features.',
    },
    'no-inline-query-key': {
        pattern: /\bqueryKey:\s*\[\s*['"`]/g,
        message: 'Take the key from a key factory or a named constant.',
    },
    'session-cache-write': {
        pattern: /\bsetQueryData(?:<[^(]*>)?\(\s*roastSessionKeys\b/g,
        message: 'Write roast session caches through writeCache in entities/roast/historyOptimistic.ts.',
    },
    'settings-store-only': {
        pattern: /from '@tauri-apps\/plugin-store'/g,
        skip: /\/src\/shared\/lib\/settings-store\.ts$/,
        message: 'Read and write settings through @shared/lib/settings-store.',
    },
    'no-new-persist': {
        pattern: /from 'zustand\/middleware'/g,
        skip: /\/src\/(?:shared\/store\/workspace|entities\/machine\/model|features\/active-roast\/model\/onboarding)\.ts$/,
        message: 'Never persist auth, live roast sessions or sensor state. Keep settings in the settings store.',
    },
    'sentry-helper-only': {
        pattern: /import (?!type\b)[^;]*? from '@sentry\/[^']+'/g,
        skip: /\/src\/shared\/lib\/sentry\.ts$/,
        message: 'Report through a helper in @shared/lib/sentry.',
    },
};

const patternRule = ({ pattern, files, skip, message }) => ({
    meta: { type: 'suggestion', schema: [], messages: { found: message } },
    create(context) {
        const file = context.filename.replaceAll('\\', '/');
        if ((files && !files.test(file)) || skip?.test(file)) return {};
        const { sourceCode } = context;
        return {
            Program() {
                const comments = sourceCode.getAllComments();
                for (const match of sourceCode.text.matchAll(pattern)) {
                    const start = match.index;
                    if (comments.some(({ range }) => range[0] <= start && start < range[1])) continue;
                    context.report({
                        loc: {
                            start: sourceCode.getLocFromIndex(start),
                            end: sourceCode.getLocFromIndex(start + match[0].length),
                        },
                        messageId: 'found',
                    });
                }
            },
        };
    },
});

const isStatic = (node) =>
    node.type === 'Literal' ||
    (node.type === 'TemplateLiteral' && node.expressions.length === 0) ||
    (node.type === 'UnaryExpression' && isStatic(node.argument));

const noStaticInlineStyle = {
    meta: {
        type: 'suggestion',
        schema: [],
        messages: { found: 'Use Tailwind classes. Keep style for values computed at runtime.' },
    },
    create: (context) => ({
        'JSXAttribute[name.name="style"] > JSXExpressionContainer > ObjectExpression'(node) {
            const { properties } = node;
            if (properties.length && properties.every((p) => p.type === 'Property' && isStatic(p.value))) {
                context.report({ node, messageId: 'found' });
            }
        },
    }),
};

const CODE_SHAPE = /[;{}]\s*$|^\s*<\/?[A-Za-z][^>]*>\s*$|^\s*(?:import|export|const|let|return|await)\s.*[=('"]/m;
const DIRECTIVE = /^\s*(?:[@!/]|biome-|eslint-|global |TODO|FIXME|ponytail:|SAFETY)/;

const parses = (text) =>
    [text, `(${text})`, `async()=>{${text}}`, ...(text.trimStart().startsWith('<') ? [`<>${text}</>`] : [])].some(
        (code) => ts.transpileModule(code, { fileName: 'c.tsx', reportDiagnostics: true }).diagnostics.length === 0,
    );

const noCommentedOutCode = {
    meta: {
        type: 'suggestion',
        schema: [],
        messages: {
            code: 'Delete commented-out code. Git keeps it.',
            divider: 'Delete the divider. Split the file if it needs sections.',
        },
    },
    create(context) {
        const { sourceCode } = context;
        return {
            Program() {
                const groups = [];
                for (const comment of sourceCode.getAllComments()) {
                    const last = groups.at(-1);
                    if (
                        comment.type === 'Line' &&
                        last?.type === 'Line' &&
                        comment.loc.start.line === last.loc.end.line + 1 &&
                        comment.loc.start.column === last.loc.start.column
                    ) {
                        last.text += `\n${comment.value}`;
                        last.loc = { start: last.loc.start, end: comment.loc.end };
                    } else {
                        groups.push({ type: comment.type, text: comment.value, loc: { ...comment.loc } });
                    }
                }
                for (const { text, loc } of groups) {
                    if (/^\s*[-=─━*#]{3,}/m.test(text)) context.report({ loc, messageId: 'divider' });
                    else if (!text.startsWith('*') && !DIRECTIVE.test(text) && CODE_SHAPE.test(text) && parses(text)) {
                        context.report({ loc, messageId: 'code' });
                    }
                }
            },
        };
    },
};

export const firstCrack = {
    // --cache keys on this version, so an edited rule must change it.
    meta: {
        name: 'first-crack',
        version: createHash('sha256')
            .update(readFileSync(import.meta.filename))
            .digest('hex')
            .slice(0, 12),
    },
    rules: {
        ...Object.fromEntries(Object.entries(PATTERN_RULES).map(([name, rule]) => [name, patternRule(rule)])),
        'no-static-inline-style': noStaticInlineStyle,
        'no-commented-out-code': noCommentedOutCode,
    },
};
