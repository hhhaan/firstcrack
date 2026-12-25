/** Escape a CSV field — wrap in quotes if it contains comma, quote, or newline. */
export const escapeCsvField = (val: string): string => {
    if (val.includes(',') || val.includes('"') || val.includes('\n') || val.includes('\r')) {
        return `"${val.replace(/"/g, '""')}"`;
    }
    return val;
};

/**
 * Escape a user free-text cell. A leading = + - @ tab or CR makes Excel run the cell as a
 * formula (CSV injection), so prefix a quote to force text. Numeric cells keep escapeCsvField.
 */
export const escapeCsvText = (val: string): string => escapeCsvField(/^[=+\-@\t\r]/.test(val) ? `'${val}` : val);
