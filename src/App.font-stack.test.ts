/**
 * Structural guard: Inter + SUIT are both local @font-face (CSP-safe).
 * Reads shipped App.css + public assets (not a re-implementation).
 * App.css is read via fs — Vite CSS pipeline empties `?raw` for this entry.
 */
import { existsSync, readFileSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import designMd from '../DESIGN.md?raw';

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..');
const appCssPath = join(repoRoot, 'src/App.css');
const interPath = join(repoRoot, 'public/fonts/InterVariable.woff2');
const suitPath = join(repoRoot, 'public/fonts/SUIT-Variable.woff2');
const pretendardPath = join(repoRoot, 'public/fonts/PretendardVariable.woff2');

function loadAppCss(): string {
    return readFileSync(appCssPath, 'utf8');
}

function extractEnOverrideBlock(css: string): string {
    const m = css.match(/html\[lang=["']en["']\]\s*\{([^}]+)\}/);
    if (!m) throw new Error('html[lang=en] font override block missing from App.css');
    return m[1];
}

describe('Korean font stack (Inter + SUIT)', () => {
    it('declares local Inter + SUIT @font-face and Inter→SUIT stacks', () => {
        const appCss = loadAppCss();
        expect(appCss).toMatch(/font-family:\s*"Inter"/);
        expect(appCss).toMatch(/url\(["']\/fonts\/InterVariable\.woff2["']\)/);
        expect(appCss).toMatch(/font-family:\s*"SUIT"/);
        expect(appCss).toMatch(/url\(["']\/fonts\/SUIT-Variable\.woff2["']\)/);
        expect(appCss).toMatch(/--font-display:\s*"Inter",\s*"SUIT"/);
        expect(appCss).toMatch(/--font-body:\s*"Inter",\s*"SUIT"/);
        expect(appCss).toMatch(/font-family:\s*"Inconsolata"/);
        expect(appCss).toMatch(/url\(["']\/fonts\/Inconsolata-Variable\.woff2["']\)/);
        expect(appCss).toMatch(/--font-inconsolata:\s*"Inconsolata",\s*monospace/);
        expect(appCss).toMatch(/\.font-inconsolata,\s*\.font-inconsolata canvas/);
        expect(appCss).toMatch(/"zero"\s*0/);
        expect(appCss).not.toMatch(/fonts\.googleapis\.com|Pretendard/);
    });

    it('serves Inter + SUIT woff2 under public/fonts and drops Pretendard', () => {
        expect(existsSync(interPath), `missing ${interPath}`).toBe(true);
        expect(statSync(interPath).size).toBeGreaterThan(100_000);
        expect(existsSync(suitPath), `missing ${suitPath}`).toBe(true);
        expect(statSync(suitPath).size).toBeGreaterThan(100_000);
        const inconsolataPath = join(repoRoot, 'public/fonts/Inconsolata-Variable.woff2');
        expect(existsSync(inconsolataPath), `missing ${inconsolataPath}`).toBe(true);
        expect(statSync(inconsolataPath).size).toBeGreaterThan(20_000);
        expect(existsSync(pretendardPath), 'Pretendard asset must be removed').toBe(false);
    });

    it('omits Korean fallback on html[lang=en] but keeps Inter', () => {
        const en = extractEnOverrideBlock(loadAppCss());
        expect(en).toMatch(/"Inter"/);
        expect(en).not.toMatch(/SUIT|Pretendard/);
    });

    it('documents local Inter + SUIT (not CDN / Pretendard) in DESIGN.md', () => {
        // Match App.css stacks: double-quoted Inter + SUIT (or single-quoted legacy form)
        expect(designMd).toMatch(/["']Inter["'],\s*["']SUIT["']/);
        expect(designMd).toMatch(/public\/fonts\/InterVariable\.woff2/);
        expect(designMd).toMatch(/public\/fonts\/SUIT-Variable\.woff2/);
        expect(designMd).toMatch(/"zero" 0/);
        expect(designMd).not.toMatch(/fonts\.googleapis\.com|Pretendard/);
    });
});

describe('static regular title fonts', () => {
    it.each([30, 32])('ships a local static 400 face at optical size %s', (opticalSize) => {
        const appCss = loadAppCss();
        const face = [...appCss.matchAll(/@font-face\s*\{([^}]+)\}/g)]
            .map((match) => match[1])
            .find((block) => block.includes(`font-family: "FC Title ${opticalSize}"`));
        expect(face).toContain(`url("/fonts/FC-Title-${opticalSize}-Regular.woff2") format("woff2")`);
        expect(face).toMatch(/font-weight:\s*400;/);
        const font = readFileSync(join(repoRoot, `public/fonts/FC-Title-${opticalSize}-Regular.woff2`));
        expect(font.subarray(0, 4).toString()).toBe('wOF2');
        expect(font.length).toBeGreaterThan(100_000);
        expect(readFileSync(join(repoRoot, 'public/fonts/Inter-OFL.txt'), 'utf8')).toContain(
            'SIL OPEN FONT LICENSE Version 1.1',
        );
    });

    it.each([
        ['page-title', 32, '2.25rem', '2.5rem'],
        ['detail-title', 30, '1.875rem', '2.25rem'],
    ])('%s preserves its metrics and the existing language fallback', (role, opticalSize, size, lineHeight) => {
        const css = loadAppCss();
        const style = css.match(new RegExp(`\\.${role}\\s*\\{(\\s*font-family:[^}]+)\\}`))?.[1];
        expect(style).toContain(`font-family: "FC Title ${opticalSize}", var(--font-display)`);
        expect(style).toContain(`font-size: ${size}`);
        expect(style).toContain(`line-height: ${lineHeight}`);
        expect(css).toMatch(/\.page-title,\s*\.detail-title\s*\{\s*font-weight:\s*400;/);
        expect(extractEnOverrideBlock(css)).not.toMatch(/FC Title|SUIT/);
    });
});

describe('static machine list name fonts', () => {
    it.each([
        ['FC Machine Name 14', 'FC-Machine-Name-14-Medium.woff2', 'Inter-OFL.txt'],
        ['FC Machine Name Hangul', 'FC-Machine-Name-Hangul-Medium.woff2', 'SUIT-OFL.txt'],
    ])('ships the local 500 face %s with its license', (family, filename, license) => {
        const face = [...loadAppCss().matchAll(/@font-face\s*\{([^}]+)\}/g)]
            .map((match) => match[1])
            .find((block) => block.includes(`font-family: "${family}"`));
        expect(face).toContain(`url("/fonts/${filename}") format("woff2")`);
        expect(face).toMatch(/font-weight:\s*500;/);
        const font = readFileSync(join(repoRoot, 'public/fonts', filename));
        expect(font.subarray(0, 4).toString()).toBe('wOF2');
        expect(font.length).toBeGreaterThan(100_000);
        expect(readFileSync(join(repoRoot, 'public/fonts', license), 'utf8')).toContain(
            'SIL OPEN FONT LICENSE Version 1.1',
        );
    });

    it('scopes static Latin and Hangul to the 13px/500 list name in every locale', () => {
        const css = loadAppCss();
        expect(css).toMatch(
            /\.machine-list-name\s*\{\s*font-family: "FC Machine Name 14", "FC Machine Name Hangul", var\(--font-body\);\s*\}/,
        );
        expect(extractEnOverrideBlock(css)).not.toContain('FC Machine Name');
        const machines = readFileSync(join(repoRoot, 'src/views/machines/Machines.tsx'), 'utf8');
        expect(machines).toMatch(
            /className="machine-list-name text-\[13px\] font-medium text-primary mb-0\.5">\s*\{machine.name\}/,
        );
        expect(machines.match(/machine-list-name/g)).toHaveLength(1);
        expect(machines).toContain('<div className="text-xs text-muted">{machine.displayName}</div>');
        expect(machines).toContain('<h2 className="detail-title mb-2">{selected.name}</h2>');
    });
});
