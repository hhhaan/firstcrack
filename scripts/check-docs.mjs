import { execFileSync } from 'node:child_process';
import { lstatSync, readFileSync } from 'node:fs';
import { isAbsolute, posix, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const index = 'docs/README.md';

// Scan inline Markdown links, images and reference definitions. Keep examples in
// code spans and fenced blocks out of the index. No network or package install.
function* destinations(text) {
    let fence;
    for (const [i, line] of text.split(/\r?\n/).entries()) {
        const marker = /^ {0,3}(`{3,}|~{3,})/.exec(line)?.[1];
        if (fence) {
            if (marker?.startsWith(fence) && line.trim() === marker) fence = undefined;
            continue;
        }
        if (marker) {
            fence = marker;
            continue;
        }
        const prose = line.replace(/(`+).*?\1/g, '');
        for (const match of prose.matchAll(/(?:\]\(\s*|^ {0,3}\[[^\]]+\]:\s*)(?:<([^>]+)>|([^\s)]+))/g)) {
            yield { line: i + 1, href: match[1] ?? match[2] };
        }
    }
}

export function checkDocs(files, read) {
    const errors = [];
    const indexed = new Set();
    const targets = new Set(files);
    for (const path of files) {
        for (let dir = posix.dirname(path); dir !== '.'; dir = posix.dirname(dir)) targets.add(dir);
    }
    if (!files.has(index)) errors.push(`Missing ${index}`);
    for (const file of files) {
        if (!file.endsWith('.md')) continue;
        for (const { line, href } of destinations(read(file))) {
            const path = href.split(/[?#]/, 1)[0];
            if (!path || /^(?:[a-z][a-z0-9+.-]*:|\/\/)/i.test(path)) continue;
            let target;
            try {
                target = posix.join(posix.dirname(file), decodeURIComponent(path)).replace(/\/$/, '');
            } catch {
                errors.push(`${file}:${line} invalid URL encoding in ${href}`);
                continue;
            }
            if (path.startsWith('/') || !targets.has(target)) {
                errors.push(`${file}:${line} missing or non-relative repository link ${href}`);
            }
            if (file === index) indexed.add(target);
        }
    }
    for (const file of files) {
        if (file.startsWith('docs/') && file.endsWith('.md') && file !== index && !indexed.has(file)) {
            errors.push(`${index} needs a link to ${file}`);
        }
    }
    return errors;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
    const pinned = process.env.VERIFY_GIT_EXECUTABLE;
    const git = pinned && isAbsolute(pinned) ? pinned : 'git';
    const paths = execFileSync(git, ['ls-files', '-z'], { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 })
        .split('\0')
        .filter(Boolean);
    const files = new Set(paths.filter((file) => lstatSync(file, { throwIfNoEntry: false })));
    const errors = checkDocs(files, (file) => (lstatSync(file).isSymbolicLink() ? '' : readFileSync(file, 'utf8')));
    if (errors.length) {
        console.error(errors.join('\n'));
        process.exitCode = 1;
    } else {
        console.log('Documentation index and local file links passed.');
    }
}
