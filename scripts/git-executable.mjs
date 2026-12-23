import { existsSync } from 'node:fs';
import { delimiter, isAbsolute, join } from 'node:path';

/** Full path of Git from the absolute PATH entries, so a relative entry cannot supply the program. */
export function findGit(path = process.env.PATH ?? '') {
    const name = process.platform === 'win32' ? 'git.exe' : 'git';
    const found = path
        .split(delimiter)
        .filter(isAbsolute)
        .map((directory) => join(directory, name))
        .find(existsSync);
    if (!found) throw new Error('Git was not found in an absolute PATH directory');
    return found;
}
