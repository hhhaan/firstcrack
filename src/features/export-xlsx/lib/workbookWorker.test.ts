import { afterEach, expect, it, vi } from 'vitest';
import { type ExportBatch, WorkbookRowLimitError } from './workbook';
import type { WorkbookReply } from './workbook.worker';
import { startWorkbook } from './workbookWorker';

const workers: FakeWorker[] = [];
class FakeWorker {
    onmessage?: (event: { data: WorkbookReply }) => void;
    onerror?: (event: { message?: string }) => void;
    postMessage = vi.fn();
    terminate = vi.fn();
    constructor() {
        workers.push(this);
    }
}
vi.stubGlobal('Worker', FakeWorker);
afterEach(() => vi.clearAllMocks());
const latest = () => workers[workers.length - 1];
const names = { summary: 'S', curves: 'C', events: 'E' };

it('returns the workbook the worker built', async () => {
    const workbook = startWorkbook();
    const done = workbook.finish(names);
    const blob = new Blob(['xlsx']);
    latest().onmessage?.({ data: { blob } });
    await expect(done).resolves.toBe(blob);
    expect(latest().postMessage).toHaveBeenCalledWith({ finish: names });
});

it('rejects when the worker never starts, even before the batches are all sent', async () => {
    const workbook = startWorkbook();
    latest().onerror?.({});
    await expect(workbook.finish(names)).rejects.toThrow('Workbook worker failed to run');
});

it('keeps the row limit apart from other failures', async () => {
    const limited = startWorkbook();
    latest().onmessage?.({ data: { error: '', rowLimit: true } });
    await expect(limited.finish(names)).rejects.toBeInstanceOf(WorkbookRowLimitError);
    const failed = startWorkbook();
    latest().onmessage?.({ data: { error: 'out of memory', rowLimit: false } });
    await expect(failed.finish(names)).rejects.not.toBeInstanceOf(WorkbookRowLimitError);
});

const batch = { session: { id: 'batch-1' }, curve: [], bbp: [] } as unknown as ExportBatch;

it('copies batches without a timer each, but yields once a frame has passed', async () => {
    const clock = vi.spyOn(performance, 'now').mockReturnValue(0);
    const timer = vi.spyOn(globalThis, 'setTimeout');
    const workbook = startWorkbook();
    await workbook.add(batch);
    await workbook.add(batch);
    expect(timer).not.toHaveBeenCalled();
    clock.mockReturnValue(20);
    await workbook.add(batch);
    expect(timer).toHaveBeenCalledOnce();
    expect(latest().postMessage.mock.calls).toEqual([[{ batch }], [{ batch }], [{ batch }]]);
    vi.restoreAllMocks();
});

it('refuses more batches after the worker failed', async () => {
    const workbook = startWorkbook();
    latest().onerror?.({ message: 'blocked' });
    await Promise.resolve();
    await expect(workbook.add(batch)).rejects.toThrow('blocked');
    expect(latest().postMessage).not.toHaveBeenCalled();
});
