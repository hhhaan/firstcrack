import { Font } from '@react-pdf/renderer';
import { roastPdfLayout } from './roast-pdf-layout';

// Import only from documents that are themselves loaded on demand: this pulls in react-pdf.
Font.register({
    family: roastPdfLayout.fontFamily,
    fonts: [
        { src: `${import.meta.env.BASE_URL}fonts/SUIT-Regular.ttf`, fontWeight: 400 },
        { src: `${import.meta.env.BASE_URL}fonts/SUIT-SemiBold.ttf`, fontWeight: 600 },
    ],
});
Font.register({ family: 'Noto PDF', src: `${import.meta.env.BASE_URL}fonts/NotoSansJP-Regular.woff` });
// Korean words must wrap as words, not split into hyphenated syllables.
Font.registerHyphenationCallback((word) => [word]);

/** Font stack for printed sheets: SUIT with a CJK fallback. */
export const pdfFontFamily = [roastPdfLayout.fontFamily, 'Noto PDF'];
