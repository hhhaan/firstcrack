import { type ExportBatch, type SheetNames, WorkbookRowLimitError } from './workbook';
import type { WorkbookReply, WorkbookRequest } from './workbook.worker';

/** Builds the workbook off the UI thread, which also polls the roaster and runs Auto Charge and Drop. */
export const startWorkbook = () => {
    const worker = new Worker(new URL('./workbook.worker.ts', import.meta.url), { type: 'module' });
    const result = new Promise<Blob>((resolve, reject) => {
        worker.onmessage = ({ data }: MessageEvent<WorkbookReply>) => {
            if ('blob' in data) resolve(data.blob);
            else reject(data.rowLimit ? new WorkbookRowLimitError(data.error) : new Error(data.error));
        };
        worker.onerror = (event) => reject(new Error(event.message || 'Workbook worker failed to run'));
        worker.onmessageerror = () => reject(new Error('Workbook worker reply was unreadable'));
    });
    // A worker that fails while batches still load has no reader yet; `finish` reports it.
    result.catch(() => {});
    const send = (message: WorkbookRequest) => worker.postMessage(message);
    return {
        /** Copies one batch, then lets the UI thread breathe: cached curves arrive without a pause between them. */
        add: async (batch: ExportBatch) => {
            send({ batch });
            await new Promise((resolve) => setTimeout(resolve));
        },
        finish: (names: SheetNames) => {
            send({ finish: names });
            return result;
        },
        close: () => worker.terminate(),
    };
};
