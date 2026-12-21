import type { DocumentProps } from '@react-pdf/renderer';
import { resolvePrintPalette } from '@shared/lib/print-palette';
import { createElement, type ReactElement } from 'react';
import type { WorkOrder } from './compose';
import type { WorkOrderPdfLabels } from './pdf-labels';

/** Renders the work order PDF. react-pdf and the document load only when someone prints. */
export const composeWorkOrderPdf = async (input: {
    workOrder: WorkOrder;
    labels: WorkOrderPdfLabels;
    printedAt: string;
}): Promise<Uint8Array> => {
    const [{ pdf }, { WorkOrderPdfDocument }] = await Promise.all([
        import('@react-pdf/renderer'),
        import('../ui/WorkOrderPdfDocument'),
    ]);
    // The component renders <Document>; its own props share no keys with DocumentProps.
    const element = createElement(WorkOrderPdfDocument, {
        ...input,
        palette: resolvePrintPalette(),
    }) as unknown as ReactElement<DocumentProps>;
    const blob = await pdf(element).toBlob();
    return new Uint8Array(await blob.arrayBuffer());
};
