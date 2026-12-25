import type { ArtisanSettingsSnapshot } from '@shared/types/artisan';
import {
    type ChannelCalibration,
    channelCalibration,
    type DisplayUnit,
    type LinearReading,
    parseLinearFormula,
} from './artisanFormula';
import { STARTER_BLOCKED_ROASTER_KEYS } from './roasterAccess';
import { ROASTER_REGISTRY } from './roasterRegistry';
import type { Machine } from './types';

export type ArtisanMachineIssue = {
    field: string;
    code:
        | 'missing'
        | 'invalid-type'
        | 'invalid-value'
        | 'unsupported-device'
        | 'unsupported-transport'
        | 'unsupported-sensor-type'
        // The two below never block the import.
        | 'unsupported-channel'
        | 'formula-dropped';
    /** Sensor name or formula to show, for the issues that do not block. */
    detail?: string;
};

export type ArtisanMachineMapping = {
    sourceId: 'native';
    name: string;
    driver: string;
    transport: string;
    draft: Omit<Machine, 'id' | 'createdAt'> | null;
    issues: ArtisanMachineIssue[];
};

// Newer versions do not save values that equal their defaults. 1.6.2 to 5.0.0 share these.
const DEFAULTS: Record<string, unknown> = {
    'Modbus/type': 0,
    'Modbus/comport': 'COM5',
    'Modbus/baudrate': 115200,
    'Modbus/bytesize': 8,
    'Modbus/parity': 'N',
    'Modbus/stopbits': 1,
    'Modbus/wordorderLittle': true,
};

const finiteInteger = (value: unknown, min: number, max: number): number | null =>
    typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max ? value : null;
const nonempty = (value: unknown): string | null => (typeof value === 'string' && value.trim() ? value.trim() : null);
/** Artisan `+MODBUS 34/56/78/910/1112` extra devices and their first Modbus input. */
const MODBUS_EXTRA_FIRST_INPUT: Record<number, number> = { 33: 3, 55: 5, 109: 7, 150: 9, 207: 11 };
/** The same for `+S7 34/56/78/910/1112`. */
const S7_EXTRA_FIRST_INPUT: Record<number, number> = { 80: 3, 81: 5, 82: 7, 110: 9, 151: 11 };
/** Artisan's default event type names for `{0}`–`{3}` in extra curve names. */
const EVENT_TYPE_NAMES = ['Air', 'Drum', 'Damper', 'Burner'];
const listItem = (list: unknown, index: number): unknown => (Array.isArray(list) ? list[index] : undefined);
const extraName = (raw: unknown, input: number): string =>
    nonempty(
        typeof raw === 'string'
            ? raw.replace(/\{([0-3])\}/g, (_, n: string) => EVENT_TYPE_NAMES[Number(n)]).replace(/\{\d+\}/g, '')
            : null,
    ) ?? `Input ${input}`;

/**
 * Artisan machine setup names (`roastertype_setup`, from its bundled .aset files) for presets
 * whose plan is locked. A match imports as that preset so its plan lock applies; an unmatched
 * import stays custom. Exact names only: Besca "Bee v2" shares BSC manual v2's addresses but is small.
 */
export const LOCKED_PRESET_BY_ARTISAN_SETUP: Record<string, string> = {
    BESCABSCMANUAL: 'besca_bsc_manual_v1', // Up to 2.1
    BESCABSCMANUALV1: 'besca_bsc_manual_v1',
    BESCABSCMANUALV2: 'besca_bsc_manual_v2',
    BESCABSCAUTO: 'besca_bsc_automatic',
    BESCABSCFULLAUTO: 'besca_bsc_automatic',
    CTEGHIBLI: 'coffeetech_ghibli_usb',
    CTEGHIBLITOUCH: 'coffeetech_ghibli_touch',
    IMF: 'imf_rm_legacy', // Up to 2.1
    IMFRM: 'imf_rm',
    IMFRMAUTO: 'imf_rm_auto',
    IMFRMCONTROL: 'imf_rm_control',
    IMFRMLEGACY: 'imf_rm_legacy',
    NEUHAUSNEOTECPLC: 'neuhaus_neoroast',
    NEUHAUSNEOTECNEOROAST: 'neuhaus_neoroast',
    NEUHAUSNEOTECRFB: 'neuhaus_rfb',
    PETRONCINIASEM: 'petroncini_asem',
    LORING: 'loring_smart_roast',
    LORINGAUTO: 'loring_smart_roast_auto',
    TRINITAST7: 'trinitas_t7',
    TRINITAST7GAS: 'trinitas_t7',
    TRINITAST7LEGACY: 'trinitas_t7',
};
type S7PresetMatch = {
    /** More than one key when Artisan uses one name for several: the BT/ET addresses pick. */
    keys: string[];
    /** The format Artisan reads BT and ET in. Default: a data block (6), REAL (1), °C. */
    area?: number;
    type?: number;
    unit?: DisplayUnit;
    /** The Artisan input that is the preset's ET. Default 2. */
    etInput?: number;
};
const giesen = (...keys: string[]): S7PresetMatch => ({ keys });
const giesenInt = (...keys: string[]): S7PresetMatch => ({ keys, type: 0 });
/** Artisan draws the BT setpoint as its second curve; FC's ET is the inlet temperature, input 3. */
const buhler = (key: string): S7PresetMatch => ({ keys: [key], etInput: 3 });
/**
 * Artisan S7 setup names → presets. Artisan ships W140A v2 under the v1 name, and `setupKey` drops
 * the `+` of WxA+ and the `ü` of Bühler. Brambati's file has no name, so it imports as custom.
 */
export const S7_PRESETS_BY_ARTISAN_SETUP: Record<string, S7PresetMatch[]> = {
    GIESEN: [giesenInt('giesen_wxa'), giesen('giesen_wxa_plus')], // WxA and WxA+ up to 2.1
    GIESENGPE: [giesen('giesen_sample')],
    GIESENWPG: [giesen('giesen_sample')],
    GIESENW1A: [giesen('giesen_w1')],
    GIESENW1E: [giesen('giesen_w1')],
    GIESENW6A: [giesen('giesen_standard')],
    GIESENW6E: [giesen('giesen_standard')],
    GIESENW6APRO: [giesen('giesen_w6a_pro')],
    GIESENW15A: [giesen('giesen_w15a')],
    GIESENW15E: [giesen('giesen_w15e')],
    GIESENW30A: [giesen('giesen_w30a')],
    GIESENW30APRO: [giesen('giesen_w30a_pro')],
    GIESENW45A: [giesen('giesen_w45a_w60a')],
    GIESENW60A: [giesen('giesen_w45a_w60a')],
    GIESENW140AV1: [giesen('giesen_w140a_v1', 'giesen_w140a_v2')],
    GIESENWXA: [giesenInt('giesen_wxa'), giesen('giesen_wxa_plus')],
    GIESENWXAIR: [giesenInt('giesen_wxa'), giesen('giesen_wxa_plus')],
    GIESENWXAIRENV: [giesenInt('giesen_wxa'), giesen('giesen_wxa_plus')],
    GIESENWXACOARSE: [giesenInt('giesen_wxa_coarse')],
    // Kirsch+Mausser files carry the Probat names and addresses.
    PROBATGUG: [{ keys: ['probat_gug_s7'] }],
    KMUGRETRO: [{ keys: ['probat_gug_s7'] }], // Up to 2.1
    PROBATGUGCONTROL: [{ keys: ['probat_gug_control_s7'] }],
    // One file for all sizes up to 2.8, with the ET as its second curve.
    BHLERROASTMASTER: [{ keys: ['buhler_rm20_simatic_legacy', 'buhler_rm60_240'] }],
    BHLERRM20PLAYONE: [buhler('buhler_rm20_playone')],
    BHLERRM20SIMATIC: [buhler('buhler_rm20_simatic')],
    BHLERRM20SIMATICLEGACY: [buhler('buhler_rm20_simatic_legacy')],
    BHLERRM60240: [buhler('buhler_rm60_240')],
    PETRONCINIMAESTRO: [{ keys: ['petroncini_maestro'], area: 3, type: 0 }],
    PETRONCINITRADITIONAL: [{ keys: ['petroncini_traditional'], area: 3, type: 0 }],
    PETRONCINIMAESTROI06: [{ keys: ['petroncini_maestro_i06'] }],
    COGENSERIESCV2: [{ keys: ['cogen_series_c_v2'] }],
    KUBANSUPREMEAUTOMATIC: [{ keys: ['kuban_supreme_automatic'] }],
    LILLA: [{ keys: ['lilla_plc'], unit: 'F' }],
};
const setupKey = (value: unknown) => (typeof value === 'string' ? value.toUpperCase().replace(/[^A-Z0-9]/g, '') : '');

/**
 * Artisan's Machine menu labels (`machinesetup`) of plan-locked models → setup names above. The user can
 * rename `roastertype_setup` but not the label. "PLC" and "PLC control" are left out: several brands use them.
 */
export const LOCKED_SETUP_BY_MENU_LABEL: Record<string, string> = {
    BSCAUTOMATIC: 'BESCABSCAUTO',
    BSCFULLAUTOMATIC: 'BESCABSCFULLAUTO',
    BSCMANUAL: 'BESCABSCMANUAL',
    BSCMANUALV1: 'BESCABSCMANUALV1',
    BSCMANUALV2: 'BESCABSCMANUALV2',
    GHIBLI: 'CTEGHIBLI',
    GHIBLIUSB: 'CTEGHIBLI',
    GHIBLITOUCH: 'CTEGHIBLITOUCH',
    GUG: 'PROBATGUG',
    GUGCONTROL: 'PROBATGUGCONTROL',
    IMFRM: 'IMF',
    RM: 'IMFRM',
    RMAUTO: 'IMFRMAUTO',
    RMCONTROL: 'IMFRMCONTROL',
    RMLEGACY: 'IMFRMLEGACY',
    LORINGS: 'LORING',
    LORINGSMARTROAST: 'LORING',
    SMARTROAST: 'LORING',
    SMARTROASTAUTO: 'LORINGAUTO',
    NEOROAST: 'NEUHAUSNEOTECNEOROAST',
    NEUHAUSNEOTECPLC: 'NEUHAUSNEOTECPLC',
    RFB: 'NEUHAUSNEOTECRFB',
    BUEHLERROASTMASTER: 'BHLERROASTMASTER',
    RM20PLAYONE: 'BHLERRM20PLAYONE',
    RM20SIMATIC: 'BHLERRM20SIMATIC',
    RM20SIMATICLEGACY: 'BHLERRM20SIMATICLEGACY',
    RM60240: 'BHLERRM60240',
    T7: 'TRINITAST7',
    T7GAS: 'TRINITAST7GAS',
    T7LEGACY: 'TRINITAST7LEGACY',
    TTASEM: 'PETRONCINIASEM',
    TTMAESTROAVANTGARDE: 'PETRONCINIMAESTRO',
    TTMAESTROI06AVANTGARDE: 'PETRONCINIMAESTROI06',
    TTTRADITIONAL: 'PETRONCINITRADITIONAL',
    W6A: 'GIESENW6A',
    W6E: 'GIESENW6E',
    W6APRO: 'GIESENW6APRO',
    W15A: 'GIESENW15A',
    W15E: 'GIESENW15E',
    W30A: 'GIESENW30A',
    W30APRO: 'GIESENW30APRO',
    W45A: 'GIESENW45A',
    W60A: 'GIESENW60A',
    W140AV1: 'GIESENW140AV1',
    W140AV2: 'GIESENW140AV1',
};

/** The model name: `roastertype_setup`, before 2.4 `roastertype`, and the menu label when neither is known. */
const setupName = (settings: Settings): string => {
    const name = setupKey(nonempty(settings.roastertype_setup) ?? settings['RoastProperties/roastertype']);
    if (name in LOCKED_PRESET_BY_ARTISAN_SETUP || name in S7_PRESETS_BY_ARTISAN_SETUP) return name;
    return LOCKED_SETUP_BY_MENU_LABEL[setupKey(settings.machinesetup)] ?? name;
};

/** The locked preset with this name, whatever addresses the machine uses. */
const lockedPresetKey = (name: string): string | undefined =>
    [
        LOCKED_PRESET_BY_ARTISAN_SETUP[name],
        ...(S7_PRESETS_BY_ARTISAN_SETUP[name] ?? []).flatMap(({ keys }) => keys),
    ].find((key) => key !== undefined && STARTER_BLOCKED_ROASTER_KEYS.includes(key));

/** Artisan main device ids. Its default, 18 (none), is not saved. */
const MODBUS_DEVICE = 29;
const S7_DEVICE = 79;

/** Connection values only: the sidecar fills in the preset's own address map. */
const presetDraft = (
    roasterKey: string,
    connectionParams: Record<string, unknown>,
): Omit<Machine, 'id' | 'createdAt'> => {
    const preset = ROASTER_REGISTRY[roasterKey];
    return {
        name: preset.display_name,
        roasterKey,
        displayName: preset.display_name,
        brand: preset.brand,
        models: preset.models,
        protocol: preset.protocol,
        connectionParams,
        capabilities: preset.capabilities,
        importSource: { product: 'Artisan', sourceId: 'native' },
    };
};

type Issue = (field: string, code: ArtisanMachineIssue['code'], detail?: string) => void;
type Settings = Record<string, unknown>;
/** One Artisan input as an FC channel, before any formula. `unit` is null when it is not a temperature. */
type InputSpec = { spec: Record<string, unknown>; unit: DisplayUnit | null };
type ReadInput = (input: number, role: 'main' | 'extra', issue: Issue) => InputSpec | null;
type Curve = { input: number; name: string; reading: LinearReading | null };
type Readings = { bt: LinearReading | null; et: LinearReading | null; extras: Curve[] };

const BT_INPUT = 1;
const ET_INPUT = 2;
const plain = (input: number): LinearReading => ({ input, a: 1, b: 0 });
const formulaText = (value: unknown) => (typeof value === 'string' ? value.trim() : '');

/**
 * Follows Artisan's sampling order: extra-curve formulas first, in order, then ET, then BT. Each sees
 * the results so far. In formulas `x` is the curve's own reading, Y1 ET, Y2 BT, Y3… the extra curves
 * and T1… the tare values. Tares change nothing unless a formula names them.
 */
const resolveReadings = (settings: Settings, firstInput: Record<number, number>, issue: Issue): Readings => {
    const curves = new Map<string, LinearReading | null>([
        ['Y1', plain(ET_INPUT)],
        ['Y2', plain(BT_INPUT)],
    ]);
    const evaluate = (curve: string, formula: unknown): LinearReading | null => {
        const own = curves.get(curve) ?? null;
        const text = formulaText(formula);
        if (!text) return own;
        const result = parseLinearFormula(text, (name) => {
            if (name === 'x') return own;
            if (/^T\d{1,2}$/.test(name)) {
                const tare = listItem(settings.ChannelTares, Number(name.slice(1)) - 1) ?? 0;
                return typeof tare === 'number' ? { input: null, a: 0, b: tare } : null;
            }
            return curves.get(name) ?? null;
        });
        return result && result.input !== null && result.a !== 0 ? result : null;
    };

    const devices = settings['ExtraDev/extradevices'];
    const deviceList: unknown[] = Array.isArray(devices) ? devices : [];
    // Qt saves an empty list as `@Invalid()`, which the Windows reader returns as null.
    if (devices != null && devices !== '@Invalid()' && !Array.isArray(devices))
        issue('ExtraDev/extradevices', 'unsupported-channel');
    const inputs = deviceList.map((device) => (typeof device === 'number' ? firstInput[device] : undefined));
    // Artisan draws curve 1 from the lower input, curve 2 from the higher one.
    inputs.forEach((first, index) => {
        for (const curve of [0, 1])
            curves.set(`Y${3 + 2 * index + curve}`, first === undefined ? null : plain(first + curve));
    });
    const extras: Curve[] = [];
    inputs.forEach((first, index) => {
        for (const curve of [0, 1]) {
            const key = `Y${3 + 2 * index + curve}`;
            const label = listItem(settings[`ExtraDev/extraname${curve + 1}`], index);
            if (first === undefined) {
                const name = nonempty(label);
                if (curve === 0 || name) issue('ExtraDev/extradevices', 'unsupported-channel', name ?? undefined);
                continue;
            }
            const field = `ExtraDev/extramathexpression${curve + 1}`;
            const reading = evaluate(key, listItem(settings[field], index));
            curves.set(key, reading);
            extras.push({ input: first + curve, name: extraName(label, first + curve), reading });
        }
    });
    const et = evaluate('Y1', settings.ETfunction);
    curves.set('Y1', et);
    return { bt: evaluate('Y2', settings.BTfunction), et, extras };
};

const withCalibration = (
    { spec, unit }: InputSpec,
    reading: LinearReading,
    displayUnit: DisplayUnit,
): Record<string, unknown> | null => {
    const calibration = channelCalibration(reading, unit, displayUnit);
    return calibration && { ...spec, ...calibration };
};

type Channels = {
    BT: Record<string, unknown> | null;
    ET: Record<string, unknown> | null;
    extras: { input: number; name: string; spec: Record<string, unknown>; unit: DisplayUnit | null }[];
};

/** BT, ET and the readable extra curves of a machine that has no preset. */
const customChannels = (
    settings: Settings,
    readings: Readings,
    readInput: ReadInput,
    displayUnit: DisplayUnit,
    issue: Issue,
): Channels => {
    const main = (role: 'BT' | 'ET', ownInput: number, reading: LinearReading | null) => {
        if (reading && reading.input !== null) {
            const read = readInput(reading.input, 'main', issue);
            // An unused ET stays off. A formula that points at an unused input has no reading either.
            if (!read) return null;
            const spec = withCalibration(read, reading, displayUnit);
            if (spec) return spec;
        }
        issue(`${role}function`, 'formula-dropped', `${role} = ${formulaText(settings[`${role}function`])}`);
        return readInput(ownInput, 'main', issue)?.spec ?? null;
    };
    const BT = main('BT', BT_INPUT, readings.bt);
    const ET = main('ET', ET_INPUT, readings.et);
    const extras: Channels['extras'] = [];
    for (const { input, name, reading } of readings.extras) {
        if (extras.some((known) => known.input === input)) continue;
        let readable = true;
        // A formula can show another input; the role keeps the curve's own number.
        const read = readInput(reading?.input ?? input, 'extra', () => {
            readable = false;
        });
        if (!read && readable) continue;
        const spec = read && readable && reading ? withCalibration(read, reading, displayUnit) : null;
        if (read && spec) extras.push({ input, name, spec, unit: read.unit });
        else issue(`ExtraDev/input${input}`, 'unsupported-channel', name);
    }
    return { BT, ET, extras };
};

const numberIn = (value: unknown, allowed: readonly number[]) =>
    typeof value === 'number' && allowed.includes(value) ? value : null;

const s7Input =
    (settings: Settings, displayUnit: DisplayUnit): ReadInput =>
    (input, role, issue) => {
        const at = (field: string, fallback: number): unknown => {
            const list = settings[`S7/${field}`];
            return list === undefined ? fallback : listItem(list, input - 1);
        };
        const area = at('area', 0);
        if (area === 0 || (area === undefined && Array.isArray(settings['S7/area']))) return null;
        const db = finiteInteger(at('db_nr', 1), 0, 65535);
        const type = finiteInteger(at('type', 0), 0, 1000);
        // FLOAT2INT (2) is a REAL that Artisan shows without decimals.
        const realType = type === 0 ? 0 : type === 1 || type === 2 ? 1 : null;
        const offset = finiteInteger(at('start', 0), 0, 2_147_483_643);
        const mode = numberIn(at('mode', 0), [0, 1, 2]);
        const div = numberIn(at('div', 0), [0, 1, 2]);
        if (area !== 3 && area !== 6) issue('S7/area', 'unsupported-sensor-type');
        if (db === null) issue('S7/db_nr', 'invalid-value');
        if (offset === null) issue('S7/start', 'invalid-value');
        if (type === null) issue('S7/type', 'invalid-value');
        else if (realType === null) issue('S7/type', 'unsupported-sensor-type');
        if (mode === null) issue('S7/mode', 'invalid-value');
        if (div === null) issue('S7/div', 'invalid-value');
        // Without a unit Artisan takes the number as it is, so BT and ET are in the display unit.
        const unit = mode === 1 ? 'C' : mode === 2 ? 'F' : role === 'main' ? displayUnit : null;
        return { spec: { db, offset, area, type: realType, div, ...(unit === 'F' ? { mode: 'F' } : {}) }, unit };
    };

/**
 * Artisan number formats → sidecar channel flags, in the order Artisan checks them. The first one set
 * wins. `FloatsAsInt` is a 32-bit integer, `bcd` takes two registers, `BCDsAsInt` one.
 */
const MODBUS_FORMATS = [
    ['float', 'float'],
    ['FloatsAsInt', 'int32'],
    ['bcd', 'bcd'],
    ['BCDsAsInt', 'bcd_as_int'],
] as const;

const wordOrderLittle = (settings: Settings): unknown =>
    settings['Modbus/wordorderLittle'] ?? DEFAULTS['Modbus/wordorderLittle'];

/** `littleEndianFloats` swapped the bytes of each register. 3.1.2 dropped it, but a saved value can remain. */
const swapsBytes = (settings: Settings, version: string | null): boolean => {
    if (settings['Modbus/littleEndianFloats'] !== true) return false;
    const [major, minor = 0, patch = 0] = (version ?? '').split('.').map((part) => Number.parseInt(part, 10));
    return major < 3 || (major === 3 && (minor < 1 || (minor === 1 && patch < 2)));
};

const modbusInput =
    (settings: Settings, displayUnit: DisplayUnit, network: boolean, version: string | null): ReadInput =>
    (input, role, issue) => {
        const prefix = `Modbus/input${input}`;
        const read = (suffix: string, fallback: unknown) =>
            `${prefix}${suffix}` in settings ? settings[`${prefix}${suffix}`] : fallback;
        // Unit 255 is the Modbus TCP "no unit" address; serial slaves stop at 247.
        // Up to 3.2 the key was `slave`. Like Artisan, `deviceId` wins when both are saved.
        const unit_id = finiteInteger(read('deviceId', read('slave', 0)), 0, network ? 255 : 247);
        if (unit_id === 0) return null;
        if (unit_id === null) {
            issue(`${prefix}deviceId`, 'invalid-value');
            return null;
        }
        const register = finiteInteger(read('register', 0), 0, 65535);
        const func = finiteInteger(read('code', 3), 3, 4);
        const div = finiteInteger(read('div', 0), 0, 2);
        const mode = read('mode', 'C');
        const signed = read('Signed', false);
        const format = MODBUS_FORMATS.find(([key]) => read(key, false) !== false);
        const twoRegisters = format !== undefined && format[1] !== 'bcd_as_int';
        // The sidecar can swap the bytes of a float or a 32-bit integer only.
        const swapped = swapsBytes(settings, version);
        if (swapped && format?.[1] !== 'float' && format?.[1] !== 'int32')
            issue('Modbus/littleEndianFloats', 'unsupported-sensor-type');
        if (register === null || (twoRegisters && register === 65535)) issue(`${prefix}register`, 'invalid-value');
        if (func === null) issue(`${prefix}code`, 'invalid-value');
        if (div === null) issue(`${prefix}div`, 'invalid-value');
        if (mode !== 'C' && mode !== 'F' && mode !== '') issue(`${prefix}mode`, 'invalid-value');
        if (typeof signed !== 'boolean') issue(`${prefix}Signed`, 'invalid-type');
        if (format && read(format[0], false) !== true) issue(`${prefix}${format[0]}`, 'invalid-type');
        const unit = mode === 'C' || mode === 'F' ? mode : role === 'main' ? displayUnit : null;
        const spec = {
            ...{ register, func, unit_id, float: false, signed, div, mode: unit ?? '' },
            ...(format ? { [format[1]]: true } : {}),
            // Artisan swapped the bytes inside each register. The sidecar reverses all four, words included.
            ...(swapped ? { byte_order: 'little', word_order: wordOrderLittle(settings) ? 'big' : 'little' } : {}),
        };
        return { spec, unit };
    };

/** The preset with this Artisan name whose BT and ET addresses and format equal the saved ones. */
const matchS7Preset = (setup: string, readings: Readings, readInput: ReadInput) => {
    for (const match of S7_PRESETS_BY_ARTISAN_SETUP[setup] ?? []) {
        const etInput = match.etInput ?? ET_INPUT;
        const et = etInput === ET_INPUT ? readings.et : readings.extras.find(({ input }) => input === etInput)?.reading;
        const expected = { area: match.area ?? 6, type: match.type ?? 1, div: 0 };
        const same = (role: 'bt' | 'et', input: number, params: Record<string, unknown>) => {
            let clean = true;
            const read = readInput(input, 'main', () => {
                clean = false;
            });
            return (
                clean &&
                read !== null &&
                read.unit === (match.unit ?? 'C') &&
                read.spec.db === params[`${role}_db`] &&
                read.spec.offset === params[`${role}_offset`] &&
                Object.entries(expected).every(([field, value]) => read.spec[field] === value)
            );
        };
        const key = match.keys.find((candidate) => {
            const params = ROASTER_REGISTRY[candidate]?.default_params;
            // A formula that shows another input is a different address, not a correction.
            return (
                params !== undefined &&
                same('bt', readings.bt?.input ?? BT_INPUT, params) &&
                same('et', et?.input ?? etInput, params)
            );
        });
        if (key) return { key, unit: match.unit ?? 'C', bt: readings.bt, et: et ?? null, etInput };
    }
    return null;
};

const hasCorrection = (calibration: ChannelCalibration) => Object.keys(calibration).length > 0;

export const mapArtisanMachine = (source: ArtisanSettingsSnapshot): ArtisanMachineMapping => {
    const issues: ArtisanMachineIssue[] = [];
    const issue: Issue = (field, code, detail) => {
        if (!issues.some((known) => known.field === field && known.code === code && known.detail === detail))
            issues.push({ field, code, ...(detail ? { detail } : {}) });
    };
    const blocked = () => issues.some(({ code }) => code !== 'unsupported-channel' && code !== 'formula-dropped');
    const settings = source.settings;
    const deviceId = settings?.['Device/id'];
    const driver = deviceId === MODBUS_DEVICE ? 'Modbus' : deviceId === S7_DEVICE ? 'S7' : '';
    const result = (draft: ArtisanMachineMapping['draft'], transport = ''): ArtisanMachineMapping => ({
        sourceId: 'native',
        name: draft?.name ?? `Artisan ${driver}`.trim(),
        driver,
        transport,
        draft,
        issues,
    });
    if (source.status !== 'found') {
        issue('status', 'invalid-value');
        return result(null);
    }
    if (!settings) {
        issue('settings', 'missing');
        return result(null);
    }
    if (!driver) {
        issue('Device/id', 'unsupported-device');
        return result(null);
    }
    const value = (key: string, fallback: unknown) => (key in settings ? settings[key] : fallback);
    for (const key of ['BTfunction', 'ETfunction'])
        if (key in settings && typeof settings[key] !== 'string') issue(key, 'invalid-type');
    const displayUnit: DisplayUnit = settings.Mode === 'F' ? 'F' : 'C';
    const networkAddress = (group: 'Modbus' | 'S7', defaultPort: number) => {
        const host = nonempty(value(`${group}/host`, '127.0.0.1'));
        const port = finiteInteger(value(`${group}/port`, defaultPort), 1, 65535);
        if (!host || /[\s/]/.test(host)) issue(`${group}/host`, 'invalid-value');
        if (port === null) issue(`${group}/port`, 'invalid-value');
        return { host, port };
    };
    const setup = setupName(settings);
    const planRoasterKey = lockedPresetKey(setup);
    const customDraft = (protocol: 'modbus' | 's7', connectionParams: Record<string, unknown>) => ({
        name: `Artisan ${driver}`,
        roasterKey: `custom_${protocol}`,
        displayName: `Artisan ${driver}`,
        brand: 'Artisan',
        models: [],
        protocol,
        connectionParams,
        capabilities: [],
        ...(planRoasterKey ? { planRoasterKey } : {}),
        importSource: { product: 'Artisan' as const, sourceId: 'native' as const },
    });
    const dropFormula = (role: 'BT' | 'ET', detail = formulaText(settings[`${role}function`])) =>
        issue(`${role}function`, 'formula-dropped', `${role} = ${detail}`);

    if (driver === 'S7') {
        const address = networkAddress('S7', 102);
        const rack = finiteInteger(value('S7/rack', 0), 0, 7);
        const slot = finiteInteger(value('S7/slot', 0), 0, 31);
        if (rack === null) issue('S7/rack', 'invalid-value');
        if (slot === null) issue('S7/slot', 'invalid-value');
        const connection = { ...address, rack, slot };
        const readInput = s7Input(settings, displayUnit);
        const preset = matchS7Preset(
            setup,
            // The preset has its own extra channels, so extra curves it cannot use are not reported.
            resolveReadings(settings, S7_EXTRA_FIRST_INPUT, () => {}),
            readInput,
        );
        if (preset) {
            const calibrations: Record<string, ChannelCalibration> = {};
            for (const role of ['bt', 'et'] as const) {
                const reading = preset[role];
                const calibration = reading && channelCalibration(reading, preset.unit, displayUnit);
                if (!calibration) {
                    if (role === 'et' && preset.etInput !== ET_INPUT) dropFormula('ET', `Input ${preset.etInput}`);
                    else dropFormula(role === 'bt' ? 'BT' : 'ET');
                } else if (hasCorrection(calibration)) calibrations[`${role}_calibration`] = calibration;
            }
            return result(blocked() ? null : presetDraft(preset.key, { ...connection, ...calibrations }));
        }
        const readings = resolveReadings(settings, S7_EXTRA_FIRST_INPUT, issue);
        const { BT, ET, extras } = customChannels(settings, readings, readInput, displayUnit, issue);
        if (!BT && !blocked()) issue('S7/area', 'missing');
        if (blocked()) return result(null);
        const channels = [
            { role: 'BT', ...BT },
            ...(ET ? [{ role: 'ET', ...ET }] : []),
            // Read only. Heat and air are never mapped to control roles: imports must not grant control.
            ...extras.map(({ input, name, spec, unit }) => ({
                role: `extra_${input}`,
                ...spec,
                label: name,
                unit: unit ? 'C' : '',
            })),
        ];
        return result(customDraft('s7', { ...connection, channels }));
    }

    const type = finiteInteger(value('Modbus/type', DEFAULTS['Modbus/type']), 0, 4);
    const modes = ['rtu', 'ascii', '', 'tcp', 'udp'] as const;
    const mode = type === null ? '' : modes[type];
    if (!mode) issue('Modbus/type', type === 2 ? 'unsupported-transport' : 'invalid-value');
    const connectionParams: Record<string, unknown> = { mode };
    if (mode === 'rtu' || mode === 'ascii') {
        const comport = nonempty(value('Modbus/comport', DEFAULTS['Modbus/comport']));
        const baudrate = finiteInteger(value('Modbus/baudrate', DEFAULTS['Modbus/baudrate']), 1, 4_000_000);
        const bytesize = finiteInteger(value('Modbus/bytesize', DEFAULTS['Modbus/bytesize']), 5, 8);
        const parity = value('Modbus/parity', DEFAULTS['Modbus/parity']);
        const stopbits = value('Modbus/stopbits', DEFAULTS['Modbus/stopbits']);
        if (!comport) issue('Modbus/comport', 'invalid-value');
        if (baudrate === null) issue('Modbus/baudrate', 'invalid-value');
        if (bytesize === null) issue('Modbus/bytesize', 'invalid-value');
        if (!['N', 'E', 'O'].includes(typeof parity === 'string' ? parity : ''))
            issue('Modbus/parity', 'invalid-value');
        if (stopbits !== 1 && stopbits !== 2) issue('Modbus/stopbits', 'invalid-value');
        Object.assign(connectionParams, { comport, baudrate, bytesize, parity, stopbits });
    } else if (mode === 'tcp' || mode === 'udp') {
        Object.assign(connectionParams, networkAddress('Modbus', 502));
    }

    const readInput = modbusInput(settings, displayUnit, mode === 'tcp' || mode === 'udp', source.source.version);
    const presetKey = LOCKED_PRESET_BY_ARTISAN_SETUP[setup];
    const preset = presetKey ? ROASTER_REGISTRY[presetKey] : undefined;
    if (presetKey && preset?.protocol === 'modbus') {
        const readings = resolveReadings(settings, MODBUS_EXTRA_FIRST_INPUT, () => {});
        for (const [role, input] of [
            ['BT', BT_INPUT],
            ['ET', ET_INPUT],
        ] as const) {
            // The preset decodes its own channels, so the saved number format does not matter.
            const read = readInput(input, 'main', () => {});
            if (!read) {
                if (role === 'BT') issue(`Modbus/input${input}deviceId`, 'missing');
                continue;
            }
            // The preset's scale is not known here, so only a plain correction on its own input is safe.
            const reading = role === 'BT' ? readings.bt : readings.et;
            const calibration =
                reading?.input === input && reading.a === 1
                    ? channelCalibration(reading, read.unit, displayUnit)
                    : null;
            if (!calibration) dropFormula(role);
            else if (hasCorrection(calibration)) connectionParams[`${role.toLowerCase()}_calibration`] = calibration;
        }
        // Transport only: the sidecar fills the preset's own address map under these values.
        return result(blocked() ? null : presetDraft(presetKey, connectionParams), mode);
    }

    const readings = resolveReadings(settings, MODBUS_EXTRA_FIRST_INPUT, issue);
    const { BT, ET, extras } = customChannels(settings, readings, readInput, displayUnit, issue);
    if (!BT && !blocked()) issue(`Modbus/input${BT_INPUT}deviceId`, 'missing');
    const little = wordOrderLittle(settings);
    if (typeof little !== 'boolean') issue('Modbus/wordorderLittle', 'invalid-type');
    if (blocked()) return result(null, mode);
    connectionParams.modbus_registers = {
        BT,
        ET,
        // Read only. Heat and air are never mapped to control roles: imports must not grant control.
        ...Object.fromEntries(
            extras.map(({ input, name, spec, unit }) => [
                `extra_${input}`,
                { ...spec, unit: unit ? 'C' : '', label: name },
            ]),
        ),
    };
    connectionParams.word_order = little ? 'little' : 'big';
    return result(customDraft('modbus', connectionParams), mode);
};
