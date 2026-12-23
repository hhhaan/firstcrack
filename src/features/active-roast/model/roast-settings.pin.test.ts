import { isDeepStrictEqual } from 'node:util';
import { describe, expect, it, vi } from 'vitest';
import { DEFAULT_CURVE_STYLES } from '../lib/curve-style';
import { DEFAULT_EVENT_BUTTONS } from '../lib/event-buttons';
import { DEFAULT_MANUAL_CONTROLS } from '../lib/manual-controls';
import { normalizeRoastSettings, type RoastSettings } from './settings';

vi.mock('@shared/lib/settings-store', () => ({
    settingsGet: vi.fn().mockResolvedValue(null),
    settingsSet: vi.fn().mockResolvedValue(undefined),
}));

/**
 * Pins what `normalizeRoastSettings` does to stored and edited values, field by field.
 * A changed snapshot means a user's saved settings load differently. Review each changed line.
 */

type Raw = Record<string, unknown>;

const normalize = (raw: Raw, previous?: Raw) =>
    normalizeRoastSettings(raw as never, previous as RoastSettings | undefined) as unknown as Raw;

const show = (value: unknown): string => {
    if (value === undefined) return 'undefined';
    if (typeof value === 'number') return Object.is(value, -0) ? '-0' : String(value);
    return JSON.stringify(value, (_key, item) =>
        typeof item === 'number' && !Number.isFinite(item) ? String(item) : item === undefined ? 'undefined' : item,
    );
};

/** Keys whose value differs between two results, `∅` for a key only one side has. */
const diff = (base: Raw, out: Raw, skip?: string): string =>
    [...new Set([...Object.keys(base), ...Object.keys(out)])]
        .sort()
        .filter((key) => key !== skip && (key in base !== key in out || show(base[key]) !== show(out[key])))
        .map((key) => `${key}: ${key in out ? show(out[key]) : '∅'}`)
        .join(', ');

/** Every field set to a valid value other than its default, so "previous" and "default" never look alike. */
const NON_DEFAULT: Raw = {
    batchTitleSource: 'profile',
    batchTitleNumbering: 'both',
    totalBatchPrefix: 'LOT',
    profileBatchPrefix: 'No.',
    dayBatchPrefix: 'Day',
    batchTitleDaily: 'day',
    pollIntervalMs: 500,
    rorSpanSec: 60,
    btSmoothing: 40,
    etSmoothing: 30,
    rorSmoothing: 20,
    etRorSmoothing: 10,
    temperatureUnit: 'F',
    fontScalePct: 150,
    showET: false,
    showTargetCurve: false,
    showProfileBt: false,
    showProfileEt: false,
    showProfileRor: false,
    showProfileEtRor: false,
    showProfileDrum: false,
    showProfileHeat: false,
    showProfileFan: false,
    showTargetDeltaLabel: true,
    confirmDiscard: false,
    showRoRChart: false,
    showRoRET: true,
    showControlChart: false,
    logExpanded: true,
    hiddenReadings: ['et'],
    showControlDrum: false,
    showControlHeat: false,
    showControlFan: false,
    controlChartHeightPct: 30,
    mergeControlChart: true,
    controlYMin: 10,
    controlYMax: 90,
    showPhaseBar: false,
    showFcBand: false,
    bbpEnabled: false,
    bbpWindowMin: 10,
    bbpJoinCharge: true,
    eventMarkerStyle: 'callout',
    eventButtons: { ...DEFAULT_EVENT_BUTTONS, yellow: false },
    recordVirtualControls: false,
    manualControls: DEFAULT_MANUAL_CONTROLS.map((row) => (row.id === 'gas' ? { ...row, enabled: false } : row)),
    manualControlsByMachine: {
        'machine-1': DEFAULT_MANUAL_CONTROLS.map((row) => (row.id === 'drum' ? { ...row, enabled: false } : row)),
    },
    curveStyles: { ...DEFAULT_CURVE_STYLES, bt: { ...DEFAULT_CURVE_STYLES.bt, color: '#112233', width: 3 } },
    targetCurveTone: 'gray',
    tempMinC: 100,
    tempMaxC: 260,
    tempLabelInterval: 30,
    timeTickPresetSec: 90,
    tempTickMode: 'list',
    timeTickCustom: true,
    tempTicksC: [100, 150, 200],
    timeTickIntervalSec: 45,
    timeMinorTickIntervalSec: 15,
    timeRangePresetMin: 20,
    timeRangeCustom: true,
    timeRangeMin: 25,
    horizontalGridInterval: 7,
    horizontalGridPresetInterval: 5,
    horizontalGridMode: 'custom',
    rorTickMode: 'list',
    rorTicksC: [0, 10, 20],
    rorLabelInterval: 4,
    rorYMin: -10,
    rorYMax: 30,
    yellowTempC: 160,
    autoYellowEnabled: false,
    autoChargeEnabled: false,
    autoChargeMode: 'sensitive',
    autoDropEnabled: false,
    autoDropMode: 'sensitive',
    replayOnCharge: true,
    dischargeAssistEnabled: false,
    dischargeAssistLeadC: 2.5,
    dischargeCloseEnabled: false,
    dischargeAssistCloseSec: 20,
    fillCloseEnabled: false,
    fillCloseSec: 30,
    autoFillOpen: true,
    autoDischargeOpen: true,
    reheatEnabled: true,
    reheatHeater: 40,
    reheatTargetBtC: 180,
    reheatTargetMode: 'charge',
    reheatChargeOffsetC: 10,
    autoDropStartMin: 4,
    alertsEnabled: false,
    alertSoundEnabled: false,
    alertTpEnabled: false,
    alertChargeTempEnabled: false,
    alertSoundKind: 'chime',
    alertRorCrashCPerMin: -3,
    alertBtMaxC: 230,
    alertAfterChargeEnabled: true,
    alertAfterChargeMin: 6,
    alertBeforeFcEnabled: true,
    alertBeforeFcMin: 2,
    alertBeforeDropEnabled: true,
    alertBeforeDropMin: 3,
    alertAfterDropEnabled: true,
    alertAfterDropMin: 4,
    pidDropBehavior: 'zero',
};

const NUMBERS = [
    -1e9,
    -101,
    -100,
    -99.5,
    -51,
    -50,
    -21,
    -20,
    -5,
    -1,
    -0.4,
    -0,
    0,
    0.2,
    0.4,
    0.5,
    1,
    1.5,
    2,
    2.5,
    3,
    3.5,
    5,
    5 / 9,
    50 / 9,
    7,
    10,
    11,
    12,
    13,
    15,
    20,
    21,
    30,
    31,
    40,
    41,
    49,
    50,
    60,
    90,
    99,
    100,
    100.5,
    101,
    120,
    121,
    130,
    150,
    180,
    181,
    200,
    201,
    240,
    250,
    300,
    301,
    400,
    401,
    500,
    501,
    1000,
    3600,
    3601,
    10000,
    10001,
    250000,
    250001,
    1e9,
    Number.NaN,
    Number.POSITIVE_INFINITY,
    Number.NEGATIVE_INFINITY,
];

const STRINGS = [
    '',
    'x',
    '7',
    'profile',
    'bean',
    'total',
    'both',
    'none',
    'C',
    'F',
    'line',
    'tempLine',
    'callout',
    'point',
    'interval',
    'list',
    'preset',
    'custom',
    'standard',
    'sensitive',
    'hold',
    'zero',
    'pulse',
    'chime',
    'tubular',
    'color',
    'gray',
    '  LOT# ',
];

const OTHERS = [
    undefined,
    null,
    true,
    false,
    [],
    [1, 2],
    [200, 100, 100, 180],
    [-50, 20],
    ['et', '', 'et', 2],
    {},
    { a: 1 },
];

/** `missing` removes the key. Every other probe stores that value under the key. */
const MISSING = Symbol('missing');
const PROBES: unknown[] = [MISSING, ...OTHERS, ...NUMBERS, ...STRINGS];

const DEFAULTS = normalize({});
const PREVIOUS = normalize(NON_DEFAULT);
const FIELDS = Object.keys(DEFAULTS).sort();

const seen: Array<[string, Raw]> = [];

/** Runs `fn` once. Tests that fill `seen` share these results, so any test can run alone. */
const once = <T>(fn: () => T): (() => T) => {
    let cached: { value: T } | undefined;
    return () => {
        cached ??= { value: fn() };
        return cached.value;
    };
};

/**
 * One line per distinct result. `=` means the probe was stored as given, `also …` lists other fields
 * the probe moved, and the result most probes share is written once as `everything else`.
 */
const probeFieldOnce = (field: string, previous?: Raw) => {
    const base = previous ?? DEFAULTS;
    const groups = new Map<string, string[]>();
    for (const probe of PROBES) {
        const raw: Raw = previous ? { ...previous } : {};
        if (probe === MISSING) delete raw[field];
        else raw[field] = probe;
        const out = normalize(raw, previous);
        const label = probe === MISSING ? 'missing' : show(probe);
        seen.push([`${field}=${label}${previous ? ' (edit)' : ''}`, out]);
        const own = !(field in out) ? '∅' : probe !== MISSING && show(out[field]) === label ? '=' : show(out[field]);
        const others = diff(base, out, field);
        const result = others ? `${own} also ${others}` : own;
        groups.set(result, [...(groups.get(result) ?? []), label]);
    }
    const most = Math.max(...[...groups.values()].map((labels) => labels.length));
    const common = [...groups].find(([, labels]) => labels.length === most)?.[0];
    return Object.fromEntries(
        [...groups].map(([result, labels]) => [result, result === common ? 'everything else' : labels.join(' ')]),
    );
};

const probeCache = new Map<string, ReturnType<typeof probeFieldOnce>>();
const probeField = (field: string, previous?: Raw) => {
    const key = `${previous ? 'edit' : 'load'}:${field}`;
    if (!probeCache.has(key)) probeCache.set(key, probeFieldOnce(field, previous));
    return probeCache.get(key) as ReturnType<typeof probeFieldOnce>;
};

const LEGACY_SPACE: Record<string, unknown[]> = {
    rorAxisMode: ['preset', 'list', 'x'],
    rorGridInterval: [5, 7, 2.5, 0],
    rorGridPresetInterval: [5, 10, 7],
    tempAxisMode: ['preset', 'list'],
    tempGridInterval: [10, 25, 0],
    tempGridPresetInterval: [15, 7],
    tempLabelEvery: [5, 2, 2.5],
    tempLabelPresetEvery: [2, 4],
    tempLabelCustom: [true, false],
    rorLabelEvery: [2, 1.5],
    rorLabelPresetEvery: [2, 3],
    rorLabelCustom: [true, false],
    bbpWindowMinutes: [5],
    autoChargeDropC: [7],
    autoDropConfirmC: [4],
    dischargeAssistLeadSec: [3],
    // Current keys the old-key rules read.
    tempTicksC: [[100, 200], []],
    tempTickMode: ['list', 'interval'],
    rorTickMode: ['list', 'interval'],
    horizontalGridMode: ['preset', 'custom'],
    horizontalGridInterval: [5, 7],
    horizontalGridPresetInterval: [5, 10],
    tempLabelInterval: [30],
    rorLabelInterval: [4],
    temperatureUnit: ['F', 'C'],
    timeTickIntervalSec: [60, 90],
    timeTickCustom: [true, false],
    dischargeAssistEnabled: [false, true],
    dischargeCloseEnabled: [true, false],
};

/** Deterministic, so the same blobs are generated on every run. */
const mulberry32 = (seed: number) => () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

const legacyBlobs = (count: number, seed: number): Raw[] => {
    const random = mulberry32(seed);
    return Array.from({ length: count }, () => {
        const raw: Raw = {};
        for (const [key, values] of Object.entries(LEGACY_SPACE)) {
            if (random() < 0.3) raw[key] = values[Math.floor(random() * values.length)];
        }
        return raw;
    });
};

const legacyLoads = once(() =>
    legacyBlobs(80, 1).map((raw) => {
        const out = normalize(raw);
        seen.push([show(raw), out]);
        return `${show(raw)} → ${diff(DEFAULTS, out)}`;
    }),
);

const legacyEdits = once(() =>
    legacyBlobs(30, 2).map((raw) => {
        const out = normalize({ ...PREVIOUS, ...raw }, PREVIOUS);
        seen.push([`${show(raw)} (edit)`, out]);
        return `${show(raw)} → ${diff(PREVIOUS, out)}`;
    }),
);

/** Every result the other tests pin, built once whichever test runs first. */
const allSeen = () => {
    for (const field of FIELDS) {
        probeField(field);
        probeField(field, PREVIOUS);
    }
    legacyLoads();
    legacyEdits();
    return seen;
};

// The two probe tests take ~1 s each on an idle machine; parallel workers push them past the 5 s default.
const HEAVY_TEST_TIMEOUT_MS = 30_000;

describe('roast settings normalization (pinned)', () => {
    it('lists every setting with its default', () => {
        expect(Object.fromEntries(FIELDS.map((field) => [field, show(DEFAULTS[field])]))).toMatchSnapshot();
    });

    it('accepts a fixture where every field holds a valid non-default value', () => {
        expect(PREVIOUS).toStrictEqual(NON_DEFAULT);
        expect(FIELDS.filter((field) => show(PREVIOUS[field]) === show(DEFAULTS[field]))).toEqual([]);
    });

    it(
        'loads each stored field: missing, wrong type, out of range and boundary values',
        () => {
            expect(Object.fromEntries(FIELDS.map((field) => [field, probeField(field)]))).toMatchSnapshot();
        },
        HEAVY_TEST_TIMEOUT_MS,
    );

    it(
        'applies the same values as an edit on top of previous settings',
        () => {
            expect(Object.fromEntries(FIELDS.map((field) => [field, probeField(field, PREVIOUS)]))).toMatchSnapshot();
        },
        HEAVY_TEST_TIMEOUT_MS,
    );

    it('converts settings saved by older versions', () => {
        expect(legacyLoads()).toMatchSnapshot();
    });

    it('prefers previous settings over old keys during an edit', () => {
        expect(legacyEdits()).toMatchSnapshot();
    });

    it('keeps keys it does not know and drops retired ones', () => {
        const out = normalize({ futureSetting: { a: 1 }, autoChargeDropC: 7, rorAxisMode: 'list' });
        expect(diff(DEFAULTS, out)).toMatchSnapshot();
    });

    it(
        'returns the same settings when a normalized result is loaded or edited again',
        () => {
            const results = allSeen();
            expect(results.length).toBeGreaterThan(20000);
            const changed = results.flatMap(([label, out]) => {
                const reloaded = normalize(out);
                const edited = normalize(out, out);
                return isDeepStrictEqual(reloaded, out) && isDeepStrictEqual(edited, out)
                    ? []
                    : [`${label} → reload {${diff(out, reloaded)}} edit {${diff(out, edited)}}`];
            });
            expect(changed).toMatchSnapshot();
        },
        HEAVY_TEST_TIMEOUT_MS,
    );
});
