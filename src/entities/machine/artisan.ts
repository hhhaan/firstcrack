import type { ArtisanSettingsSnapshot } from '@shared/types/artisan';
import { ROASTER_REGISTRY } from './roasterRegistry';
import type { Machine } from './types';

export type ArtisanMachineIssue = {
    field: string;
    code:
        | 'missing'
        | 'invalid-type'
        | 'invalid-value'
        | 'needs-version'
        | 'unsupported-device'
        | 'preset-mismatch'
        | 'unsupported-transport'
        | 'unsupported-sensor-type'
        | 'unsupported-calibration'
        | 'unsupported-channel';
};

export type ArtisanMachineMapping = {
    sourceId: 'native';
    name: string;
    driver: string;
    transport: string;
    draft: Omit<Machine, 'id' | 'createdAt'> | null;
    issues: ArtisanMachineIssue[];
};

const V4_DEFAULTS: Record<string, unknown> = {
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
// shortcut: these releases share the defaults in V4_DEFAULTS, extend after comparing another one.
const VERIFIED_VERSIONS = ['4.2.0', '5.0.0'];
/** Artisan saves its version only in exported files, so the user confirms it for native settings. */
const knownVersion = (source: ArtisanSettingsSnapshot, confirmed: boolean) =>
    source.source.version === null ? confirmed : VERIFIED_VERSIONS.includes(source.source.version);

/** Artisan `+MODBUS 34/56/78/910` extra devices and their first Modbus input. */
const MODBUS_EXTRA_FIRST_INPUT: Record<number, number> = { 33: 3, 55: 5, 109: 7, 150: 9 };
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
    BESCABSCMANUALV1: 'besca_bsc_manual_v1',
    BESCABSCMANUALV2: 'besca_bsc_manual_v2',
    BESCABSCAUTO: 'besca_bsc_automatic',
    BESCABSCFULLAUTO: 'besca_bsc_automatic',
    CTEGHIBLI: 'coffeetech_ghibli_usb',
    CTEGHIBLITOUCH: 'coffeetech_ghibli_touch',
    IMFRM: 'imf_rm',
    IMFRMCONTROL: 'imf_rm_control',
    IMFRMLEGACY: 'imf_rm_legacy',
    NEUHAUSNEOTECPLC: 'neuhaus_neoroast',
    PETRONCINIASEM: 'petroncini_asem',
    LORING: 'loring_smart_roast',
    LORINGAUTO: 'loring_smart_roast_auto',
    TRINITAST7: 'trinitas_t7',
    TRINITAST7GAS: 'trinitas_t7',
    TRINITAST7LEGACY: 'trinitas_t7',
};
/**
 * Giesen setup names → presets. Artisan ships W140A v2 under the v1 name, and `setupKey` drops the
 * `+` of WxA+, so the BT/ET addresses pick between the candidates.
 */
export const GIESEN_PRESETS_BY_ARTISAN_SETUP: Record<string, string[]> = {
    GIESENGPE: ['giesen_sample'],
    GIESENWPG: ['giesen_sample'],
    GIESENW1A: ['giesen_w1'],
    GIESENW1E: ['giesen_w1'],
    GIESENW6A: ['giesen_standard'],
    GIESENW6E: ['giesen_standard'],
    GIESENW6APRO: ['giesen_w6a_pro'],
    GIESENW15A: ['giesen_w15a'],
    GIESENW15E: ['giesen_w15e'],
    GIESENW30A: ['giesen_w30a'],
    GIESENW30APRO: ['giesen_w30a_pro'],
    GIESENW45A: ['giesen_w45a_w60a'],
    GIESENW60A: ['giesen_w45a_w60a'],
    GIESENW140AV1: ['giesen_w140a_v1', 'giesen_w140a_v2'],
    GIESENWXA: ['giesen_wxa', 'giesen_wxa_plus'],
    GIESENWXAIR: ['giesen_wxa', 'giesen_wxa_plus'],
    GIESENWXAIRENV: ['giesen_wxa', 'giesen_wxa_plus'],
    GIESENWXACOARSE: ['giesen_wxa_coarse'],
};
/** These read BT/ET as INT; every other Giesen preset reads REAL. */
const GIESEN_INT_PRESETS = new Set(['giesen_wxa', 'giesen_wxa_coarse']);
/** Compares Artisan BT (channel 0) and ET (channel 1) with the preset: area DB, °C, no divider. */
const matchesGiesenPreset = (settings: Record<string, unknown>, key: string): boolean => {
    const params = ROASTER_REGISTRY[key]?.default_params;
    const type = GIESEN_INT_PRESETS.has(key) ? 0 : 1;
    return (['bt', 'et'] as const).every((role, channel) => {
        const at = (field: string) => listItem(settings[`S7/${field}`], channel);
        return (
            params !== undefined &&
            at('db_nr') === params[`${role}_db`] &&
            at('start') === params[`${role}_offset`] &&
            at('area') === 6 &&
            at('type') === type &&
            at('mode') === 1 &&
            (at('div') ?? 0) === 0
        );
    });
};
const setupKey = (value: unknown) => (typeof value === 'string' ? value.toUpperCase().replace(/[^A-Z0-9]/g, '') : '');
const TRANSPORT_KEYS = ['mode', 'comport', 'baudrate', 'bytesize', 'parity', 'stopbits', 'host', 'port'];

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

export const mapArtisanMachine = (
    source: ArtisanSettingsSnapshot,
    versionConfirmed: boolean,
): ArtisanMachineMapping => {
    const issues: ArtisanMachineIssue[] = [];
    const issue = (field: string, code: ArtisanMachineIssue['code']) => issues.push({ field, code });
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
    const presets = deviceId === S7_DEVICE ? GIESEN_PRESETS_BY_ARTISAN_SETUP[setupKey(settings.roastertype_setup)] : [];
    if (!driver || !presets) {
        issue('Device/id', 'unsupported-device');
        return result(null);
    }
    if (!knownVersion(source, versionConfirmed)) {
        issue('source/version', 'needs-version');
        return result(null);
    }
    const value = (key: string, fallback: unknown) => (key in settings ? settings[key] : fallback);
    const checkCalibration = () => {
        for (const key of ['BTfunction', 'ETfunction']) {
            if (!(key in settings)) continue;
            if (typeof settings[key] !== 'string') issue(key, 'invalid-type');
            else if (nonempty(settings[key])) issue(key, 'unsupported-calibration');
        }
        const tares = settings.ChannelTares;
        if ('ChannelTares' in settings) {
            if (!Array.isArray(tares)) issue('ChannelTares', 'invalid-type');
            else if (tares.some((tare) => typeof tare !== 'number' || tare !== 0))
                issue('ChannelTares', 'unsupported-calibration');
        }
    };
    const networkAddress = (group: 'Modbus' | 'S7', defaultPort: number) => {
        const host = nonempty(value(`${group}/host`, '127.0.0.1'));
        const port = finiteInteger(value(`${group}/port`, defaultPort), 1, 65535);
        if (!host || /[\s/]/.test(host)) issue(`${group}/host`, 'invalid-value');
        if (port === null) issue(`${group}/port`, 'invalid-value');
        return { host, port };
    };

    if (driver === 'S7') {
        // Extra curves are not read: the preset already has its own channels.
        checkCalibration();
        const presetKey = presets.find((key) => matchesGiesenPreset(settings, key));
        if (!presetKey) issue('S7/start', 'preset-mismatch');
        const address = networkAddress('S7', 102);
        const rack = finiteInteger(value('S7/rack', 0), 0, 7);
        const slot = finiteInteger(value('S7/slot', 0), 0, 31);
        if (rack === null) issue('S7/rack', 'invalid-value');
        if (slot === null) issue('S7/slot', 'invalid-value');
        if (issues.length || !presetKey) return result(null);
        return result(presetDraft(presetKey, { ...address, rack, slot }));
    }

    const extraInputs: { input: number; name: string; field: string; expression: unknown }[] = [];
    if ('ExtraDev/extradevices' in settings) {
        const extraDevices = settings['ExtraDev/extradevices'];
        const names = [settings['ExtraDev/extraname1'], settings['ExtraDev/extraname2']];
        const expressions = [settings['ExtraDev/extramathexpression1'], settings['ExtraDev/extramathexpression2']];
        if (!Array.isArray(extraDevices)) issue('ExtraDev/extradevices', 'invalid-type');
        else
            extraDevices.forEach((device, index) => {
                const first = typeof device === 'number' ? MODBUS_EXTRA_FIRST_INPUT[device] : undefined;
                if (!first) {
                    issue('ExtraDev/extradevices', 'unsupported-channel');
                    return;
                }
                // Artisan draws curve 1 from the lower input, curve 2 from the higher one.
                for (const curve of [0, 1] as const) {
                    extraInputs.push({
                        input: first + curve,
                        name: extraName(listItem(names[curve], index), first + curve),
                        field: `ExtraDev/extramathexpression${curve + 1}`,
                        expression: listItem(expressions[curve], index),
                    });
                }
            });
    }
    checkCalibration();

    const type = finiteInteger(value('Modbus/type', V4_DEFAULTS['Modbus/type']), 0, 4);
    const modes = ['rtu', 'ascii', '', 'tcp', 'udp'] as const;
    const mode = type === null ? '' : modes[type];
    if (!mode) issue('Modbus/type', type === 2 ? 'unsupported-transport' : 'invalid-value');
    const connectionParams: Record<string, unknown> = { mode };
    if (mode === 'rtu' || mode === 'ascii') {
        const comport = nonempty(value('Modbus/comport', V4_DEFAULTS['Modbus/comport']));
        const baudrate = finiteInteger(value('Modbus/baudrate', V4_DEFAULTS['Modbus/baudrate']), 1, 4_000_000);
        const bytesize = finiteInteger(value('Modbus/bytesize', V4_DEFAULTS['Modbus/bytesize']), 5, 8);
        const parity = value('Modbus/parity', V4_DEFAULTS['Modbus/parity']);
        const stopbits = value('Modbus/stopbits', V4_DEFAULTS['Modbus/stopbits']);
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

    const readInput = (number: number, temperature: 'required' | 'optional') => {
        const prefix = `Modbus/input${number}`;
        const read = (suffix: string, fallback: unknown) => value(`${prefix}${suffix}`, fallback);
        // Unit 255 is the Modbus TCP "no unit" address; serial slaves stop at 247.
        const unit_id = finiteInteger(read('deviceId', 0), 0, mode === 'tcp' || mode === 'udp' ? 255 : 247);
        if (unit_id === 0) return { prefix, spec: null };
        if (unit_id === null) {
            issue(`${prefix}deviceId`, 'invalid-value');
            return { prefix, spec: null };
        }
        const register = finiteInteger(read('register', 0), 0, 65535);
        const func = finiteInteger(read('code', 3), 3, 4);
        const div = finiteInteger(read('div', 0), 0, 2);
        const unit = read('mode', 'C');
        const signed = read('Signed', false);
        const flags = ['float', 'bcd', 'FloatsAsInt', 'BCDsAsInt'].filter((key) => read(key, false) !== false);
        if (register === null) issue(`${prefix}register`, 'invalid-value');
        if (func === null) issue(`${prefix}code`, 'invalid-value');
        if (div === null) issue(`${prefix}div`, 'invalid-value');
        const temperatureUnit = unit === 'C' || unit === 'F';
        if (!temperatureUnit && (temperature === 'required' || unit !== '')) issue(`${prefix}mode`, 'invalid-value');
        if (typeof signed !== 'boolean') issue(`${prefix}Signed`, 'invalid-type');
        if (flags.length) issue(`${prefix}${flags[0]}`, 'unsupported-sensor-type');
        return { prefix, spec: { register, func, unit_id, float: false, signed, div, mode: unit }, temperatureUnit };
    };

    const registers: Record<string, Record<string, unknown> | null> = { BT: null, ET: null };
    for (const [number, role] of [
        [1, 'BT'],
        [2, 'ET'],
    ] as const) {
        const { prefix, spec } = readInput(number, 'required');
        if (!spec && role === 'BT' && value(`${prefix}deviceId`, 0) === 0) issue(`${prefix}deviceId`, 'missing');
        registers[role] = spec;
    }
    // Read-only extras. Heat and air are never mapped to control roles: imports must not grant control.
    for (const extra of extraInputs) {
        const { spec, temperatureUnit } = readInput(extra.input, 'optional');
        if (!spec) continue;
        if (typeof extra.expression === 'string' && extra.expression.trim())
            issue(extra.field, 'unsupported-calibration');
        registers[`extra_${extra.input}`] = {
            ...spec,
            ...(temperatureUnit ? { unit: 'C' } : { mode: '', unit: '' }),
            label: extra.name,
        };
    }
    const little = value('Modbus/wordorderLittle', V4_DEFAULTS['Modbus/wordorderLittle']);
    if (typeof little !== 'boolean') issue('Modbus/wordorderLittle', 'invalid-type');
    connectionParams.modbus_registers = registers;
    connectionParams.word_order = little ? 'little' : 'big';

    if (issues.length) return result(null, mode);
    const presetKey = LOCKED_PRESET_BY_ARTISAN_SETUP[setupKey(settings.roastertype_setup)];
    const preset = presetKey ? ROASTER_REGISTRY[presetKey] : undefined;
    if (presetKey && preset?.protocol === 'modbus') {
        // Transport only: the sidecar fills the preset's own address map under these values.
        const transport = Object.fromEntries(
            TRANSPORT_KEYS.flatMap((key) => (key in connectionParams ? [[key, connectionParams[key]]] : [])),
        );
        return result(presetDraft(presetKey, transport), mode);
    }
    return result(
        {
            name: 'Artisan Modbus',
            roasterKey: 'custom_modbus',
            displayName: 'Artisan Modbus',
            brand: 'Artisan',
            models: [],
            protocol: 'modbus',
            connectionParams,
            capabilities: [],
            importSource: { product: 'Artisan', sourceId: 'native' },
        },
        mode,
    );
};
