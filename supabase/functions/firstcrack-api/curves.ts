/**
 * Roast curve TSV → public curves. Only BT and ET are exposed (2026-11-27 decision):
 * RoR, heater/fan/drum, set values, raw sensor values, sensor clocks and extra readings never leave here.
 * File format: `src/shared/lib/tsv-writer.ts` (`time` is seconds from Charge).
 */

export const MAX_CURVE_BYTES = 5 * 1024 * 1024;
export const MAX_CURVE_POINTS = 20_000;

const CHANNELS = [
    { column: 'bt', name: 'bean_temperature' },
    { column: 'et', name: 'environment_temperature' },
] as const;

export type CurvePoint = { time_ms: number; value: number };
export type Curve = { name: string; unit: 'CELSIUS'; points: CurvePoint[] };
export type ParsedCurves = { curves: Curve[] } | { error: 'curve_not_found' | 'curve_too_large' };

/** Reads at most `maxBytes`; null (and the stream cancelled) as soon as the body is larger. */
export async function readCapped(
    stream: ReadableStream<Uint8Array>,
    maxBytes = MAX_CURVE_BYTES,
): Promise<Uint8Array | null> {
    const reader = stream.getReader();
    const chunks: Uint8Array[] = [];
    let size = 0;
    try {
        while (true) {
            const chunk = await reader.read();
            if (chunk.done) break;
            size += chunk.value.byteLength;
            if (size > maxBytes) {
                await reader.cancel();
                return null;
            }
            chunks.push(chunk.value);
        }
    } finally {
        reader.releaseLock();
    }
    const bytes = new Uint8Array(size);
    let offset = 0;
    for (const chunk of chunks) {
        bytes.set(chunk, offset);
        offset += chunk.byteLength;
    }
    return bytes;
}

/**
 * Header-driven: the first non-comment line names the columns, so older files with fewer columns
 * read the same way. Empty cells are skipped per channel, and a channel with no values is omitted.
 * Negative ET is the sidecar's "no ET channel" sentinel (-1) and counts as empty.
 */
export function parseCurveTsv(text: string): ParsedCurves {
    let timeIndex = -1;
    let channels: { index: number; name: string; column: string; points: CurvePoint[] }[] | null = null;

    for (const rawLine of text.split('\n')) {
        const line = rawLine.endsWith('\r') ? rawLine.slice(0, -1) : rawLine;
        if (!line || line.startsWith('#')) continue;
        const cols = line.split('\t');
        if (!channels) {
            const header = cols.map((col) => col.trim().toLowerCase());
            timeIndex = header.indexOf('time');
            if (timeIndex < 0) return { error: 'curve_not_found' };
            channels = CHANNELS.flatMap(({ column, name }) => {
                const index = header.indexOf(column);
                return index < 0 ? [] : [{ index, name, column, points: [] }];
            });
            continue;
        }
        const rawTime = cols[timeIndex];
        const seconds = rawTime ? Number(rawTime) : Number.NaN;
        if (!Number.isFinite(seconds)) continue;
        const time_ms = Math.round(seconds * 1000);
        for (const channel of channels) {
            const raw = cols[channel.index];
            if (!raw) continue;
            const value = Number(raw);
            if (!Number.isFinite(value) || (channel.column === 'et' && value < 0)) continue;
            if (channel.points.length >= MAX_CURVE_POINTS) return { error: 'curve_too_large' };
            channel.points.push({ time_ms, value });
        }
    }
    if (!channels) return { error: 'curve_not_found' };
    return {
        curves: channels
            .filter((channel) => channel.points.length > 0)
            .map(({ name, points }) => ({ name, unit: 'CELSIUS' as const, points })),
    };
}
