/** Colors for generated print documents (react-pdf cannot read CSS variables). */
export type PrintPalette = {
    text: string;
    secondary: string;
    muted: string;
    rule: string;
    page: string;
};

const TOKENS: Record<keyof PrintPalette, [token: string, fallback: string]> = {
    text: ['--color-primary', 'black'],
    secondary: ['--color-secondary', 'dimgray'],
    muted: ['--color-muted', 'gray'],
    rule: ['--color-strong-border', 'lightgray'],
    page: ['--color-main-bg', 'white'],
};

/** Reads the app's design tokens at print time; named colors only where no stylesheet is loaded. */
export const resolvePrintPalette = (
    root: Element | null = typeof document === 'undefined' ? null : document.documentElement,
) => {
    const style = root ? getComputedStyle(root) : null;
    return Object.fromEntries(
        Object.entries(TOKENS).map(([key, [token, fallback]]) => [
            key,
            style?.getPropertyValue(token).trim() || fallback,
        ]),
    ) as PrintPalette;
};
