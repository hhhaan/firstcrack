// @vitest-environment jsdom
import { afterEach, expect, it } from 'vitest';
import { resolvePrintPalette } from './print-palette';

afterEach(() => document.documentElement.removeAttribute('style'));

it('reads the design tokens from the document', () => {
    document.documentElement.style.setProperty('--color-primary', '#101828');
    document.documentElement.style.setProperty('--color-strong-border', '#d1d5dc');
    expect(resolvePrintPalette()).toMatchObject({ text: '#101828', rule: '#d1d5dc', page: 'white' });
});

it('falls back to plain named colors without a document', () => {
    expect(resolvePrintPalette(null)).toEqual({
        text: 'black',
        secondary: 'dimgray',
        muted: 'gray',
        rule: 'lightgray',
        page: 'white',
    });
});
