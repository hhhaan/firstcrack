import type { DocumentProps } from '@react-pdf/renderer';
import { type PrintPalette, resolvePrintPalette } from '@shared/lib/print-palette';
import { createElement, type FunctionComponent, type ReactElement } from 'react';
import type { PackagingLabelsProps } from '../ui/PackagingLabelsDocument';
import type { PackagingSheetProps } from '../ui/PackagingSheetDocument';

/** react-pdf and the document load only when someone prints. */
const render = async <P extends object>(
    load: Promise<FunctionComponent<P & { palette: PrintPalette }>>,
    props: P,
): Promise<Uint8Array> => {
    const [{ pdf }, Component] = await Promise.all([import('@react-pdf/renderer'), load]);
    // The component renders <Document>; its own props share no keys with DocumentProps.
    const element = createElement(Component, {
        ...props,
        palette: resolvePrintPalette(),
    }) as unknown as ReactElement<DocumentProps>;
    const blob = await pdf(element).toBlob();
    return new Uint8Array(await blob.arrayBuffer());
};

export const composePackagingSheet = (props: PackagingSheetProps) =>
    render(
        import('../ui/PackagingSheetDocument').then((m) => m.PackagingSheetDocument),
        props,
    );

export const composePackagingLabels = (props: PackagingLabelsProps) =>
    render(
        import('../ui/PackagingLabelsDocument').then((m) => m.PackagingLabelsDocument),
        props,
    );
