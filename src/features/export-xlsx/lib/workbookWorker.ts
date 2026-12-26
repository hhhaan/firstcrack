import { type ExportBatch, type SheetNames, WorkbookRowLimitError } from './workbook';
import type { WorkbookReply, WorkbookRequest } from './workbook.worker';

/** One frame. Yielding after every batch would add a clamped 4 ms timer to each. */
const YIELD_MS = 16;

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
    let failure: { error: unknown } | null = null;
    result.catch((error: unknown) => {
        failure = { error };
    });
    let yieldedAt = performance.now();
    const send = (message: WorkbookRequest) => worker.postMessage(message);
    return {
        /** Copies one batch. Cached curves arrive without a pause, so let the UI thread run once per frame. */
        add: async (batch: ExportBatch) => {
            if (failure) throw failure.error;
            send({ batch });
            if (performance.now() - yieldedAt < YIELD_MS) return;
            await new Promise((resolve) => setTimeout(resolve));
            yieldedAt = performance.now();
        },
        finish: (names: SheetNames) => {
            send({ finish: names });
            return result;
        },
        close: () => worker.terminate(),
    };
};
