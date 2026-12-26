import { readFileSync } from 'node:fs';

const STRICT = ['ko', 'ja', 'zh-CN'];
const WARN = [];

const flat = (obj, prefix = '') =>
    Object.entries(obj).flatMap(([k, v]) =>
        typeof v === 'object' && v !== null ? flat(v, `${prefix}${k}.`) : [`${prefix}${k}`],
    );

const read = (locale) => readFileSync(`src/shared/i18n/locales/${locale}.json`, 'utf8');
const load = (locale) => new Set(flat(JSON.parse(read(locale))));

const en = load('en');
let failed = false;

for (const locale of ['en', ...STRICT]) {
    const emoji = read(locale).match(/(?![©®™↔↕↩↪▶◀])\p{Extended_Pictographic}/gu);
    if (!emoji) continue;
    failed = true;
    console.log(`${locale}: emoji in copy, use a Lucide icon: ${emoji.join(' ')}`);
}

for (const locale of [...STRICT, ...WARN]) {
    const keys = load(locale);
    const missing = [...en].filter((k) => !keys.has(k));
    const extra = [...keys].filter((k) => !en.has(k));
    const strict = STRICT.includes(locale);
    if (missing.length === 0) {
        console.log(`${locale}: OK${extra.length ? ` (${extra.length} extra keys not in en)` : ''}`);
        continue;
    }
    if (strict) failed = true;
    console.log(`${locale}: ${missing.length} missing${strict ? '' : ' (warn only)'}`);
    for (const k of missing.slice(0, 20)) console.log(`  - ${k}`);
    if (missing.length > 20) console.log(`  ... +${missing.length - 20} more`);
}

process.exit(failed ? 1 : 0);
