import { feedbackValue } from '@shared/lib/feedback';
import { logger } from '@shared/lib/logger';
import type { ExtraSensorReading, TemperatureProcessing } from '@shared/types/sidecar';
import { invoke } from '@tauri-apps/api/core';
import { BaseDirectory, remove, writeTextFile } from '@tauri-apps/plugin-fs';

export const TSV_HEADER =
    'time\tbt\tet\tror\theater\tfan\tdrum\theater_set\tet_raw\tbt_raw\tror_et\tsensor_timestamp\tsensor_clock\textra_readings\n';

const processingLine = (processing?: TemperatureProcessing): string =>
    processing ? `# processing\t${JSON.stringify(processing)}\n` : '';

/** Metadata applies to following samples; repeat only when calculation settings change. */
export const formatTsvRows = <T extends { processing?: TemperatureProcessing }>(
    points: readonly T[],
    formatRow: (point: T) => string,
): string => {
    let previous = '';
    return points
        .map((point) => {
            const metadata = processingLine(point.processing);
            const prefix = metadata !== previous ? metadata || '# processing\tnull\n' : '';
            previous = metadata;
            return prefix + formatRow(point);
        })
        .join('');
};

export type TsvWriteFn = (path: string, contents: string, options: { append?: boolean }) => Promise<void>;
export type TsvRemoveFn = (path: string) => Promise<void>;

// plugin-fs truncates in place, so a crash mid-rewrite would leave the only copy of the curve empty.
// Whole-file writes go through the host command (temp file, fsync, rename); appends stay on plugin-fs.
const defaultWrite: TsvWriteFn = async (path, contents, options) => {
    if (!options.append) {
        await invoke('replace_roast_file', { name: path, contents });
        return;
    }
    await writeTextFile(path, contents, { baseDir: BaseDirectory.AppLocalData, append: true });
};

const defaultRemove: TsvRemoveFn = async (path) => {
    await remove(path, { baseDir: BaseDirectory.AppLocalData });
};

export const sessionTsvPath = (sessionId: string): string => `session_${sessionId}.tsv`;

interface SessionQueue {
    chain: Promise<void>;
    ready: boolean;
    /** Header write scheduled or completed — prevents StrictMode double-init wipe */
    initScheduled: boolean;
    /** Last header error — surfaced by init/flush while the queue stays reusable */
    initError: Error | null;
    /** Sticky: partial appends cannot safely be retried. */
    appendError: Error | null;
    /** Rows enqueued before header is ready */
    pending: string[];
    lastProcessing: string;
}

const sessions = new Map<string, SessionQueue>();
const bbpWrites = new Map<string, Promise<void>>();
let writeImpl: TsvWriteFn = defaultWrite;
let removeImpl: TsvRemoveFn = defaultRemove;

const getQueue = (sessionId: string): SessionQueue => {
    let q = sessions.get(sessionId);
    if (!q) {
        q = {
            chain: Promise.resolve(),
            ready: false,
            initScheduled: false,
            initError: null,
            appendError: null,
            pending: [],
            lastProcessing: '',
        };
        sessions.set(sessionId, q);
    }
    return q;
};

const captureIo = (err: unknown, context: string, sessionId: string) => {
    logger.capture(err instanceof Error ? err : new Error(String(err)), {
        context,
        sessionId,
    });
};

// Tauri fs errors are plain strings with a localized OS message; only the code is stable.
// 2 = ENOENT / ERROR_FILE_NOT_FOUND, 3 = Windows ERROR_PATH_NOT_FOUND.
const isNotFound = (err: unknown): boolean =>
    /\(os error [23]\)/.test(err instanceof Error ? err.message : String(err));

/** Idempotent: an already-absent file counts as deleted. */
const removeQuietly = async (path: string, context: string, sessionId: string): Promise<void> => {
    try {
        await removeImpl(path);
    } catch (err) {
        if (!isNotFound(err)) captureIo(err, context, sessionId);
    }
};

const enqueue = (sessionId: string, task: () => Promise<void>): void => {
    const q = getQueue(sessionId);
    q.chain = q.chain.then(task).catch((err) => {
        q.appendError ??= err instanceof Error ? err : new Error(String(err ?? 'TSV append failed'));
        captureIo(err, 'tsv-writer', sessionId);
        // Rethrown by flush/replace; callers and React Query must not report it again.
        Object.assign(q.appendError, { sentryReported: true });
    });
};

/** Test-only: inject FS deps and clear queues. */
export const _resetTsvWriterForTests = (opts?: { write?: TsvWriteFn; remove?: TsvRemoveFn }) => {
    sessions.clear();
    bbpWrites.clear();
    writeImpl = opts?.write ?? defaultWrite;
    removeImpl = opts?.remove ?? defaultRemove;
};

export const initSessionTsv = async (sessionId: string): Promise<void> => {
    const q = getQueue(sessionId);
    if (q.appendError) throw q.appendError;
    if (q.ready) return;

    if (!q.initScheduled) {
        q.initScheduled = true;
        const path = sessionTsvPath(sessionId);
        enqueue(sessionId, async () => {
            try {
                await writeImpl(path, TSV_HEADER, { append: false });
                q.ready = true;
                q.initError = null;
            } catch (err) {
                const error = err instanceof Error ? err : new Error(String(err ?? 'TSV initialization failed'));
                q.initScheduled = false;
                q.ready = false;
                if (q.initError === null) captureIo(error, 'tsv-writer init', sessionId);
                q.initError = error;
                return;
            }
            // Remove rows from the retry buffer before append: failure may have partially written them.
            for (const line of q.pending.splice(0)) {
                try {
                    await writeImpl(path, line, { append: true });
                } catch (err) {
                    q.appendError ??= err instanceof Error ? err : new Error(String(err ?? 'TSV append failed'));
                    captureIo(err, 'tsv-writer', sessionId);
                }
            }
        });
    }

    await q.chain;
    const settled = getQueue(sessionId);
    if (settled.appendError) throw settled.appendError;
    if (!settled.ready) throw settled.initError ?? new Error(`TSV initialization failed: ${sessionId}`);
};

export type RoastTsvPoint = {
    time: number;
    bt: number;
    et: number | null;
    ror?: number | null;
    heater: number | null;
    fan: number;
    drum: number;
    heaterSet?: number | null;
    /** 평활화 전 ET. 구 기록에는 없다. -1은 ET 채널 없음 */
    etRaw?: number | null;
    /** 평활화 전 BT. 구 기록에는 없다 */
    btRaw?: number | null;
    /** 사이드카가 계산한 ET RoR. 구 기록에는 없다 */
    ror_et?: number | null;
    sensorTimestamp?: number | null;
    sensorClock?: string | null;
    processing?: TemperatureProcessing;
    extraReadings?: ExtraSensorReading[];
};

export const formatRoastTsvRow = (p: RoastTsvPoint): string =>
    `${p.time.toFixed(2)}\t${p.bt}\t${p.et ?? ''}\t${p.ror ?? ''}\t${feedbackValue(p.heater, 'heater', p.processing?.read_units) ?? ''}\t${feedbackValue(p.fan, 'fan', p.processing?.read_units) ?? ''}\t${feedbackValue(p.drum, 'drum', p.processing?.read_units) ?? ''}\t${p.heaterSet ?? ''}\t${p.etRaw ?? ''}\t${p.btRaw ?? ''}\t${p.ror_et ?? ''}\t${p.sensorTimestamp ?? ''}\t${p.sensorClock ?? ''}\t${p.extraReadings === undefined ? '' : JSON.stringify(p.extraReadings)}\n`;

/** Drop clip: replace the roast file so post-Drop samples are not uploaded with A. */
export const replaceSessionTsv = async (sessionId: string, rows: string): Promise<void> => {
    const q = getQueue(sessionId);
    const path = sessionTsvPath(sessionId);
    const body = `${TSV_HEADER}${rows.startsWith(TSV_HEADER) ? rows.slice(TSV_HEADER.length) : rows}`;
    const contents = body.endsWith('\n') ? body : `${body}\n`;
    enqueue(sessionId, async () => {
        q.pending = [];
        await writeImpl(path, contents, { append: false });
        q.ready = true;
        q.initScheduled = true;
        q.initError = null;
        q.appendError = null;
        const lastMetadata = rows
            .split('\n')
            .filter((line) => line.startsWith('# processing\t'))
            .pop();
        q.lastProcessing = lastMetadata && lastMetadata !== '# processing\tnull' ? `${lastMetadata}\n` : '';
    });
    await q.chain;
    const settled = getQueue(sessionId);
    if (settled.appendError) throw settled.appendError;
};

export const enqueueTsvRow = (sessionId: string, row: string, processing?: TemperatureProcessing): void => {
    const q = getQueue(sessionId);
    if (q.initError !== null && !q.initScheduled) {
        void initSessionTsv(sessionId).catch(() => {});
    }
    const line = row.endsWith('\n') ? row : `${row}\n`;
    const path = sessionTsvPath(sessionId);

    enqueue(sessionId, async () => {
        const q = getQueue(sessionId);
        const metadata = processingLine(processing);
        const prefix = metadata !== q.lastProcessing ? metadata || '# processing\tnull\n' : '';
        q.lastProcessing = metadata;
        const contents = prefix + line;
        if (!q.ready) {
            q.pending.push(contents);
            return;
        }
        await writeImpl(path, contents, { append: true });
    });
};

export const flushTsv = async (sessionId?: string): Promise<void> => {
    if (sessionId) {
        const q = sessions.get(sessionId);
        if (q) {
            await q.chain;
            if (!q.ready && q.initError !== null) await initSessionTsv(sessionId);
            await q.chain;
            if (q.appendError) throw q.appendError;
        }
        return;
    }
    await Promise.all([...sessions.keys()].map((id) => flushTsv(id)));
};

// BBP writes and deletion share a per-file queue: a slow old poll cannot overwrite a new wait.

export const bbpTsvPath = (sessionId: string): string => `bbp_${sessionId}.tsv`;

const queueBbpWrite = (sessionId: string, task: () => Promise<void>): Promise<void> => {
    const previous = bbpWrites.get(sessionId) ?? Promise.resolve();
    const next = previous.catch(() => {}).then(task);
    bbpWrites.set(sessionId, next);
    return next.finally(() => {
        if (bbpWrites.get(sessionId) === next) bbpWrites.delete(sessionId);
    });
};

export const writeBbpTsv = (sessionId: string, content: string): Promise<void> =>
    queueBbpWrite(sessionId, () => writeImpl(bbpTsvPath(sessionId), content, { append: false }));

export const deleteBbpTsv = (sessionId: string): Promise<void> =>
    queueBbpWrite(sessionId, () => removeQuietly(bbpTsvPath(sessionId), 'bbp-tsv delete', sessionId));

/** Delete local TSV only after successful sync (caller responsibility). */
export const deleteSessionTsv = async (sessionId: string): Promise<void> => {
    await flushTsv(sessionId);
    await removeQuietly(sessionTsvPath(sessionId), 'tsv-writer delete', sessionId);
    sessions.delete(sessionId);
};
