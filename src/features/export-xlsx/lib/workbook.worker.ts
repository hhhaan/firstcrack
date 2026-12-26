import { composeRoastWorkbook, type ExportBatch, type SheetNames, WorkbookRowLimitError } from './workbook';

export type WorkbookRequest = { batch: ExportBatch } | { finish: SheetNames };
export type WorkbookReply = { blob: Blob } | { error: string; rowLimit: boolean };

const batches: ExportBatch[] = [];
const reply = (message: WorkbookReply) => self.postMessage(message);

self.onmessage = async ({ data }: MessageEvent<WorkbookRequest>) => {
    if ('batch' in data) {
        batches.push(data.batch);
        return;
    }
    try {
        reply({ blob: await composeRoastWorkbook(batches, data.finish) });
    } catch (error) {
        reply({
            error: error instanceof Error ? error.message : String(error),
            rowLimit: error instanceof WorkbookRowLimitError,
        });
    }
};
