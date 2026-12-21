/**
 * Read the first worksheet of an .xlsx file as a grid of strings.
 *
 * Just enough of the format for a carrier's result sheet: the zip central directory, deflate
 * through the platform's DecompressionStream, shared strings and inline strings. No formulas,
 * styles or dates are interpreted — cells come back as the text the file stores.
 */

export class XlsxReadError extends Error {}

type ZipEntry = { name: string; method: number; compressedSize: number; localOffset: number };

const readEntries = (bytes: Uint8Array): ZipEntry[] => {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    // End of central directory: scan back over a possible archive comment.
    let eocd = -1;
    for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 22 - 0xffff); i--) {
        if (view.getUint32(i, true) === 0x06054b50) {
            eocd = i;
            break;
        }
    }
    if (eocd < 0) throw new XlsxReadError('not a zip file');
    const count = view.getUint16(eocd + 10, true);
    let offset = view.getUint32(eocd + 16, true);
    const entries: ZipEntry[] = [];
    const decoder = new TextDecoder();
    for (let i = 0; i < count; i++) {
        if (view.getUint32(offset, true) !== 0x02014b50) throw new XlsxReadError('broken zip directory');
        const method = view.getUint16(offset + 10, true);
        const compressedSize = view.getUint32(offset + 20, true);
        const nameLength = view.getUint16(offset + 28, true);
        const extraLength = view.getUint16(offset + 30, true);
        const commentLength = view.getUint16(offset + 32, true);
        const localOffset = view.getUint32(offset + 42, true);
        const name = decoder.decode(bytes.subarray(offset + 46, offset + 46 + nameLength));
        entries.push({ name, method, compressedSize, localOffset });
        offset += 46 + nameLength + extraLength + commentLength;
    }
    return entries;
};

const readEntry = async (bytes: Uint8Array, entry: ZipEntry): Promise<string> => {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const local = entry.localOffset;
    if (view.getUint32(local, true) !== 0x04034b50) throw new XlsxReadError('broken zip entry');
    const start = local + 30 + view.getUint16(local + 26, true) + view.getUint16(local + 28, true);
    const data = bytes.slice(start, start + entry.compressedSize);
    if (entry.method === 0) return new TextDecoder().decode(data);
    if (entry.method !== 8) throw new XlsxReadError('unsupported compression');
    const stream = new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
    return new TextDecoder().decode(await new Response(stream).arrayBuffer());
};

const unescapeXml = (value: string) =>
    value
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/&quot;/g, '"')
        .replace(/&apos;/g, "'")
        .replace(/&#(\d+);/g, (_, code) => String.fromCodePoint(Number(code)))
        .replace(/&#x([0-9a-f]+);/gi, (_, code) => String.fromCodePoint(Number.parseInt(code, 16)))
        .replace(/&amp;/g, '&');

/** Concatenate every <t> run inside one string item (rich text splits a string into runs). */
const textRuns = (xml: string) =>
    [...xml.matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)].map((m) => unescapeXml(m[1])).join('');

const columnIndex = (ref: string) => {
    const letters = /^[A-Z]+/.exec(ref)?.[0] ?? 'A';
    let n = 0;
    for (const ch of letters) n = n * 26 + (ch.charCodeAt(0) - 64);
    return n - 1;
};

export const readXlsxRows = async (bytes: Uint8Array): Promise<string[][]> => {
    const entries = readEntries(bytes);
    const find = (name: string) => entries.find((e) => e.name === name);
    const shared = find('xl/sharedStrings.xml');
    const strings = shared
        ? [...(await readEntry(bytes, shared)).matchAll(/<si>([\s\S]*?)<\/si>/g)].map((m) => textRuns(m[1]))
        : [];
    // The first sheet in the workbook's own order is usually sheet1.xml; fall back to any sheet.
    const sheet =
        find('xl/worksheets/sheet1.xml') ??
        entries
            .filter((e) => /^xl\/worksheets\/sheet\d+\.xml$/.test(e.name))
            .sort((a, b) => a.name.localeCompare(b.name))[0];
    if (!sheet) throw new XlsxReadError('no worksheet');
    const xml = await readEntry(bytes, sheet);

    const rows: string[][] = [];
    for (const rowMatch of xml.matchAll(/<row\b[^>]*>([\s\S]*?)<\/row>|<row\b[^>]*\/>/g)) {
        const rowNumber = Number(/\br="(\d+)"/.exec(rowMatch[0])?.[1] ?? rows.length + 1);
        const cells: string[] = [];
        for (const cell of (rowMatch[1] ?? '').matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
            const attrs = cell[1];
            const body = cell[2] ?? '';
            const ref = /\br="([A-Z]+\d+)"/.exec(attrs)?.[1];
            const type = /\bt="(\w+)"/.exec(attrs)?.[1];
            const raw = /<v>([\s\S]*?)<\/v>/.exec(body)?.[1];
            let value = '';
            if (type === 's') value = strings[Number(raw)] ?? '';
            else if (type === 'inlineStr') value = textRuns(body);
            else if (raw != null) {
                value = unescapeXml(raw);
                // Long numbers can be stored in exponent form (1.23456789012E+11); give back the digits.
                if (/^-?\d+(\.\d+)?E\+?\d+$/i.test(value)) {
                    const n = Number(value);
                    if (Number.isSafeInteger(n)) value = n.toFixed(0);
                }
            }
            const col = ref ? columnIndex(ref) : cells.length;
            while (cells.length < col) cells.push('');
            cells[col] = value;
        }
        while (rows.length < rowNumber - 1) rows.push([]);
        rows[rowNumber - 1] = cells;
    }
    return rows;
};
