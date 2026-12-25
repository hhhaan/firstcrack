import { formatDateShort } from './format';

const slug = (value: string): string =>
    value
        .normalize('NFC')
        .replace(/[^\p{L}\p{N}]+/gu, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 40)
        .toLowerCase();

/** Name for a file exported from one roast's graph (PDF, share image). */
export const roastGraphFilename = (
    title: string | null,
    roastedAt: string | null,
    extension: 'pdf' | 'png',
): string => {
    const date = formatDateShort(roastedAt);
    return `roast-graph-${slug(title ?? '') || 'roast'}-${date === '—' ? 'undated' : date}.${extension}`;
};
