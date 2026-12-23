export const AUTO_DETECTION_ATTACHMENT = 'fc-auto-detection-v1.json';
export const AUTO_CAPTURE_LIMIT = 24 * 1024;
const WINDOW_MS = 30_000;
const MAX_ROWS = 256;
export const AUTO_PHASES = ['unknown', 'idle', 'preheating', 'standby', 'roasting', 'ended'] as const;
export const AUTO_QUALITIES = [
    'unknown',
    'valid',
    'stale',
    'retransmit',
    'null',
    'spike',
    'poll_error',
    'reconnecting',
] as const;
export type AutoCaptureConfig = {
    chargeEnabled: boolean;
    dropEnabled: boolean;
    chargeMode: 'standard' | 'sensitive';
    dropMode: 'standard' | 'sensitive';
    pollMs: 500 | 1000;
    dropStartMin: number;
};
// t, operation, device-ms, BT, ET, auto-bit, phase, link flags, charge/drop modes,
// poll-ms, Drop start-minute, roast elapsed, quality, enabled flags.
export type AutoCaptureRow = [
    number,
    number,
    number | null,
    number | null,
    number | null,
    number,
    number,
    number,
    number,
    number,
    number,
    number,
    number,
    number,
    number,
];
export type AutoDetectionRecording = { version: 1; clipped: boolean; rows: AutoCaptureRow[] };
type Sample = { timestamp: number; receivedAtMs: number; bt: number; autoStatus?: number | null };
type CaptureState = {
    phase: string;
    connected: boolean;
    reconnecting: boolean;
    elapsed: number;
    machineSignal: boolean;
};
let config: AutoCaptureConfig = {
    chargeEnabled: false,
    dropEnabled: false,
    chargeMode: 'standard',
    dropMode: 'standard',
    pollMs: 500,
    dropStartMin: 7,
};
let state: CaptureState = { phase: 'unknown', connected: false, reconnecting: false, elapsed: 0, machineSignal: false };
let rows: AutoCaptureRow[] = [];
let clipped = false;
const finite = (value: unknown, limit = 10_000): number | null =>
    typeof value === 'number' && Number.isFinite(value) && Math.abs(value) <= limit ? value : null;
const signal = (value: number | null | undefined) =>
    value === undefined ? -2 : value === null || !Number.isFinite(value) ? -1 : value > 0 ? 1 : 0;

export const configureAutoDetectionCapture = (next: AutoCaptureConfig) => {
    config = { ...next };
};
export const setAutoDetectionCaptureState = ({
    phase,
    connected,
    reconnecting,
    elapsed,
    machineSignal,
}: CaptureState) => {
    state = { phase, connected, reconnecting, elapsed, machineSignal };
};
export const clearAutoDetectionCapture = () => {
    rows = [];
    clipped = false;
};

const append = (
    operation: number,
    sample: Sample | null,
    et: number | null = null,
    quality = 'unknown',
    rawBt?: number | null,
    deviceTime?: number | null,
    autoStatus?: number | null,
) => {
    if (!import.meta.env.PROD && import.meta.env.MODE !== 'test' && !import.meta.env.VITE_SENTRY_SMOKE) return;
    const now = performance.now();
    const device = deviceTime === undefined ? sample?.timestamp : deviceTime;
    const deviceValid =
        typeof device === 'number' &&
        device >= 0 &&
        (operation === 0 || !sample || (Number.isFinite(sample.receivedAtMs) && sample.receivedAtMs > 0));
    rows.push([
        now,
        operation,
        deviceValid ? finite(device, 1e12) : null,
        finite(rawBt === undefined ? sample?.bt : rawBt),
        finite(et),
        signal(autoStatus === undefined ? sample?.autoStatus : autoStatus),
        Math.max(0, AUTO_PHASES.indexOf(state.phase as (typeof AUTO_PHASES)[number])),
        Number(state.connected) |
            (Number(state.reconnecting) << 1) |
            (Number(sample !== null) << 2) |
            (Number(state.machineSignal) << 3),
        Number(config.chargeMode === 'sensitive'),
        Number(config.dropMode === 'sensitive'),
        config.pollMs,
        Math.max(0, Math.min(60, finite(config.dropStartMin, 60) ?? 7)),
        Math.max(0, Math.min(86_400, finite(state.elapsed, 86_400) ?? 0)),
        Math.max(0, AUTO_QUALITIES.indexOf(quality as (typeof AUTO_QUALITIES)[number])),
        Number(config.chargeEnabled) | (Number(config.dropEnabled) << 1),
    ]);
    while (rows.length > MAX_ROWS || (rows.length > 0 && now - rows[0][0] > WINDOW_MS)) {
        rows.shift();
        clipped = true;
    }
};

/** Raw channel values before display smoothing or detector gates. Never arbitrary payloads. */
export const recordAutoDetectionInput = (
    input: CaptureState & {
        bt: number | null;
        et: number | null;
        timestamp: number | null;
        sample: Sample | null;
        quality: string;
        autoStatus?: number | null;
    },
) => {
    setAutoDetectionCaptureState(input);
    append(0, input.sample, input.et, input.quality, input.bt, input.timestamp, input.autoStatus);
};

/** Reset/push operations mirror the real detector, including external gates. */
export const recordAutoDetectionOperation = (
    kind: 'charge' | 'drop',
    operation: 'reset' | 'push',
    sample: Sample | null = null,
) => append((kind === 'charge' ? 1 : 3) + Number(operation === 'push'), sample);

export const recordAutoDetectionMachineOperation = (
    operation: 'reset' | 'push',
    sample: Sample | null = null,
    phase?: string,
    machineSignal?: boolean,
) => {
    try {
        if (phase !== undefined) state = { ...state, phase };
        if (machineSignal !== undefined) state = { ...state, machineSignal };
        append(operation === 'reset' ? 5 : 6, sample);
    } catch {
        /* Capture cannot affect machine-signal detection. */
    }
};

export const autoDetectionRecording = (): AutoDetectionRecording | null => {
    const recent = rows.filter((row) => performance.now() - row[0] <= WINDOW_MS);
    if (!recent.some((row) => row[1] === 0)) return null;
    const origin = recent[0][0];
    const deviceOrigin = recent.find((row) => row[2] !== null)?.[2] ?? 0;
    const recording: AutoDetectionRecording = {
        version: 1,
        clipped,
        rows: recent.map(
            (row) =>
                [
                    Math.max(0, Math.round(row[0] - origin)),
                    row[1],
                    row[2] === null || Math.abs((row[2] - deviceOrigin) * 1000) > 86_400_000
                        ? null
                        : (row[2] - deviceOrigin) * 1000,
                    ...row.slice(3),
                ] as AutoCaptureRow,
        ),
    };
    while (JSON.stringify(recording).length > AUTO_CAPTURE_LIMIT && recording.rows.length > 1) {
        recording.rows.shift();
        recording.clipped = true;
    }
    return recording;
};

export const probableAutoDetectionMiss = (kind: 'charge' | 'drop', candidateSeen: boolean) => {
    if (
        !(kind === 'charge'
            ? config.chargeEnabled && state.phase === 'standby'
            : config.dropEnabled && state.phase === 'roasting')
    )
        return false;
    if (kind === 'drop' && state.elapsed <= config.dropStartMin * 60) return false;
    if (candidateSeen) return true;
    const inputs = rows.filter((row) => row[1] === 0 && performance.now() - row[0] <= 10_000);
    return inputs.length >= 6 && inputs.filter((row) => row[13] >= 2 && row[13] !== 3).length >= 3;
};

/** Validate local/downloaded recordings before they reach the real detectors. */
export const validateAutoDetectionRecording = (value: unknown): AutoDetectionRecording => {
    const recording = value as AutoDetectionRecording | null;
    if (
        !recording ||
        typeof recording !== 'object' ||
        Object.keys(recording)
            .sort((a, b) => a.localeCompare(b))
            .join(',') !== 'clipped,rows,version' ||
        recording.version !== 1 ||
        typeof recording.clipped !== 'boolean' ||
        !Array.isArray(recording.rows) ||
        recording.rows.length < 1 ||
        recording.rows.length > MAX_ROWS ||
        JSON.stringify(recording).length > AUTO_CAPTURE_LIMIT
    )
        throw new Error('Invalid auto-detection recording.');
    let previous = 0;
    for (const row of recording.rows) {
        if (
            !Array.isArray(row) ||
            row.length !== 15 ||
            row.some((cell, index) =>
                cell === null ? ![2, 3, 4].includes(index) : typeof cell !== 'number' || !Number.isFinite(cell),
            ) ||
            row[0] < previous ||
            row[0] < 0 ||
            row[0] > WINDOW_MS ||
            !Number.isInteger(row[1]) ||
            row[1] < 0 ||
            row[1] > 6 ||
            (row[2] !== null && Math.abs(row[2]) > 86_400_000) ||
            [3, 4].some((i) => {
                const value = row[i];
                return value !== null && Math.abs(value) > 10_000;
            }) ||
            ![-2, -1, 0, 1].includes(row[5]) ||
            !Number.isInteger(row[6]) ||
            row[6] < 0 ||
            row[6] >= AUTO_PHASES.length ||
            !Number.isInteger(row[7]) ||
            row[7] < 0 ||
            row[7] > 15 ||
            ![0, 1].includes(row[8]) ||
            ![0, 1].includes(row[9]) ||
            ![500, 1000].includes(row[10]) ||
            row[11] < 0 ||
            row[11] > 60 ||
            row[12] < 0 ||
            row[12] > 86_400 ||
            !Number.isInteger(row[13]) ||
            row[13] < 0 ||
            row[13] >= AUTO_QUALITIES.length ||
            !Number.isInteger(row[14]) ||
            row[14] < 0 ||
            row[14] > 3
        )
            throw new Error('Invalid auto-detection frame.');
        previous = row[0];
    }
    return recording;
};
