/** `a × input + b` in Artisan's display unit. `input` is the 1-based Artisan input, null for a constant. */
export type LinearReading = { input: number | null; a: number; b: number };
export type DisplayUnit = 'C' | 'F';

const TOKEN = /\s*(\d+(?:\.\d*)?(?:[eE][+-]?\d+)?|\.\d+(?:[eE][+-]?\d+)?|[A-Za-z][A-Za-z0-9]*|[-+*/()])/y;
/** Artisan passes at most this many characters to its evaluator. */
const MAX_LENGTH = 300;

const tokenize = (text: string): string[] | null => {
    const source = text.trim();
    if (!source || source.length > MAX_LENGTH) return null;
    const tokens: string[] = [];
    TOKEN.lastIndex = 0;
    while (TOKEN.lastIndex < source.length) {
        const match = TOKEN.exec(source);
        if (!match) return null;
        tokens.push(match[1]);
    }
    return tokens;
};

const add = (left: LinearReading, right: LinearReading, sign: 1 | -1): LinearReading | null => {
    if (left.input !== null && right.input !== null && left.input !== right.input) return null;
    return { input: left.input ?? right.input, a: left.a + sign * right.a, b: left.b + sign * right.b };
};
const scale = (value: LinearReading, factor: number): LinearReading => ({
    input: value.input,
    a: value.a * factor,
    b: value.b * factor,
});

/**
 * Reads an Artisan symbolic formula that is linear in one sensor. Anything else (functions, older
 * readings such as `Y1[-1]`, two sensors, powers) returns null. The text is never evaluated as code.
 */
export const parseLinearFormula = (
    text: string,
    variable: (name: string) => LinearReading | null,
): LinearReading | null => {
    const tokens = tokenize(text);
    if (!tokens) return null;
    let position = 0;
    const factor = (): LinearReading | null => {
        const token = tokens[position++];
        if (token === undefined) return null;
        if (token === '+' || token === '-') {
            const value = factor();
            return value && scale(value, token === '-' ? -1 : 1);
        }
        if (token === '(') {
            const value = sum();
            return tokens[position++] === ')' ? value : null;
        }
        if (/^[\d.]/.test(token)) return { input: null, a: 0, b: Number(token) };
        return /^[A-Za-z]/.test(token) ? variable(token) : null;
    };
    const product = (): LinearReading | null => {
        let left = factor();
        while (left && (tokens[position] === '*' || tokens[position] === '/')) {
            const operator = tokens[position++];
            const right = factor();
            if (!right) return null;
            if (operator === '/') left = right.input === null && right.b !== 0 ? scale(left, 1 / right.b) : null;
            else if (right.input === null) left = scale(left, right.b);
            else left = left.input === null ? scale(right, left.b) : null;
        }
        return left;
    };
    const sum = (): LinearReading | null => {
        let left = product();
        while (left && (tokens[position] === '+' || tokens[position] === '-')) {
            const sign = tokens[position++] === '-' ? -1 : 1;
            const right = product();
            left = right && add(left, right, sign);
        }
        return left;
    };
    const value = sum();
    return value && position === tokens.length && Number.isFinite(value.a) && Number.isFinite(value.b) ? value : null;
};

/** Drops binary noise such as 0.1 → 1/0.1 = 10.000000000000002. */
const tidy = (value: number) => Number(value.toPrecision(12)) + 0;
const MAX_CORRECTION = 1_000_000;

export type ChannelCalibration = {
    multiplier?: number;
    raw_offset?: number;
    compensation?: number;
    preserve_precision?: true;
};

/**
 * Artisan divides, converts to the display unit, then applies the formula. FC divides, applies
 * `(raw − raw_offset) / multiplier`, converts °F to °C, then adds `compensation`.
 * `channelUnit` is null for readings that are not temperatures. Returns null when FC cannot hold it.
 */
export const channelCalibration = (
    { a, b }: LinearReading,
    channelUnit: DisplayUnit | null,
    displayUnit: DisplayUnit,
): ChannelCalibration | null => {
    if (a === 0) return null;
    if (a === 1 && b === 0) return {};
    if (a === 1) {
        const compensation = tidy(channelUnit !== null && displayUnit === 'F' ? (b * 5) / 9 : b);
        return Math.abs(compensation) <= MAX_CORRECTION ? { compensation, preserve_precision: true } : null;
    }
    let offset = b;
    // Move the display-unit formula to the channel unit: only the constant part changes.
    if (channelUnit === 'C' && displayUnit === 'F') offset = ((a - 1) * 32 + b) / 1.8;
    if (channelUnit === 'F' && displayUnit === 'C') offset = b * 1.8 + 32 * (1 - a);
    const multiplier = tidy(1 / a);
    const raw_offset = tidy(-offset / a);
    if (!Number.isFinite(multiplier) || multiplier === 0 || !Number.isFinite(raw_offset)) return null;
    return { multiplier, raw_offset, preserve_precision: true };
};
