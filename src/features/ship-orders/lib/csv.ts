/** Minimal RFC 4180 CSV helpers — no dependency, enough for courier upload/download sheets. */

/** Excel and courier programs open a UTF-8 file as Korean only with a BOM. */
export const UTF8_BOM = '\uFEFF';

/**
 * Quote a cell. A leading `= + - @` (or tab/CR) is prefixed with `'` so a recipient name or
 * delivery memo can never run as a spreadsheet formula when the sheet is opened (CSV injection).
 */
export function csvCell(value: unknown): string {
    let s = value == null ? '' : String(value);
    if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
    return /[",\r\n]/.test(s) || s !== s.trim() ? `"${s.replace(/"/g, '""')}"` : s;
}

export function toCsv(rows: unknown[][]): string {
    return UTF8_BOM + rows.map((r) => r.map(csvCell).join(',')).join('\r\n');
}

/** Parses CSV text (BOM, quotes, CRLF) into rows; blank lines are dropped. */
export function parseCsv(text: string): string[][] {
    const src = text.startsWith(UTF8_BOM) ? text.slice(1) : text;
    const rows: string[][] = [];
    let row: string[] = [];
    let cell = '';
    let quoted = false;
    for (let i = 0; i < src.length; i++) {
        const c = src[i];
        if (quoted) {
            if (c === '"' && src[i + 1] === '"') {
                cell += '"';
                i++;
            } else if (c === '"') quoted = false;
            else cell += c;
            continue;
        }
        if (c === '"') quoted = true;
        else if (c === ',') {
            row.push(cell);
            cell = '';
        } else if (c === '\n' || c === '\r') {
            if (c === '\r' && src[i + 1] === '\n') i++;
            row.push(cell);
            if (row.some((v) => v.trim())) rows.push(row);
            row = [];
            cell = '';
        } else cell += c;
    }
    row.push(cell);
    if (row.some((v) => v.trim())) rows.push(row);
    return rows;
}
