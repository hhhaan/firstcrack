import { roastGraphFilename } from '@shared/lib/roast-graph-filename';

export const historyPdfFilename = (bean: string | null, roastedAt: string | null): string =>
    roastGraphFilename(bean, roastedAt, 'pdf');
