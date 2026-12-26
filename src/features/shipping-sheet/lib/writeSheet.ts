/**
 * Write the label sheet grid as an xlsx Blob. The writer is loaded on demand, outside the component,
 * so the modal stays compilable by the React Compiler.
 * Every cell is text: order and tracking numbers must keep their digits and leading zeros.
 */
export const writeShippingSheet = async (sheetName: string, grid: string[][]): Promise<Blob> => {
    const { default: writeXlsxFile } = await import('write-excel-file/browser');
    return writeXlsxFile([
        {
            sheet: sheetName,
            data: grid.map((r) => r.map((value) => ({ type: String, value }))),
        },
    ]).toBlob();
};
