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
    'Modbus/host': '127.0.0.1',
    'Modbus/port': 502,
    'Modbus/wordorderLittle': true,
};

const finiteInteger = (value: unknown, min: number, max: number): number | null =>
    typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max ? value : null;
const nonempty = (value: unknown): string | null => (typeof value === 'string' && value.trim() ? value.trim() : null);
// shortcut: only v4.2.0 defaults are verified, extend after comparing another release.
const knownVersion = (source: ArtisanSettingsSnapshot, confirmed: '4.2.0' | null) =>
    source.source.version === '4.2.0' || (source.source.version === null && confirmed === '4.2.0');

/** Artisan `+MODBUS 34/56/78/910` extra devices and their first Modbus input. */
const MODBUS_EXTRA_FIRST_INPUT: Record<number, number> = { 33: 3, 55: 5, 109: 7, 150: 9 };
/** Artisan's default event type names for `{0}`–`{3}` in extra curve names. */
const EVENT_TYPE_NAMES = ['Air', 'Drum', 'Damper', 'Burner'];
// Windows stores list items as text and decodes "2"/"true" like scalars; names and expressions are text.
const listItem = (list: unknown, index: number): unknown => {
    const item: unknown = Array.isArray(list) ? list[index] : undefined;
    return typeof item === 'number' || typeof item === 'boolean' ? String(item) : item;
};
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
const setupKey = (value: unknown) => (typeof value === 'string' ? value.toUpperCase().replace(/[^A-Z0-9]/g, '') : '');
const TRANSPORT_KEYS = ['mode', 'comport', 'baudrate', 'bytesize', 'parity', 'stopbits', 'host', 'port'];

export const mapArtisanMachine = (
    source: ArtisanSettingsSnapshot,
    confirmedVersion: '4.2.0' | null,
): ArtisanMachineMapping => {
    const issues: ArtisanMachineIssue[] = [];
    const issue = (field: string, code: ArtisanMachineIssue['code']) => issues.push({ field, code });
    const settings = source.settings;
    const result = (draft: ArtisanMachineMapping['draft'], transport = ''): ArtisanMachineMapping => ({
        sourceId: 'native',
        name: draft?.name ?? 'Artisan Modbus',
        driver: 'Modbus',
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
    if (settings['Device/id'] !== 29) {
        issue('Device/id', 'unsupported-device');
        return result(null);
    }
    if (!knownVersion(source, confirmedVersion)) {
        issue('source/version', 'needs-version');
        return result(null);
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
    for (const key of ['BTfunction', 'ETfunction']) {
        if (!(key in settings)) continue;
        if (typeof settings[key] !== 'string') issue(key, 'invalid-type');
        else if (nonempty(settings[key])) issue(key, 'unsupported-calibration');
    }
    const tares = settings.ChannelTares;
    if ('ChannelTares' in settings) {
        if (!Array.isArray(tares)) issue('ChannelTares', 'invalid-type');
        else if (tares.some((value) => typeof value !== 'number' || value !== 0))
            issue('ChannelTares', 'unsupported-calibration');
    }

    const value = (key: string, fallback: unknown) => (key in settings ? settings[key] : fallback);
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
        const host = nonempty(value('Modbus/host', V4_DEFAULTS['Modbus/host']));
        const port = finiteInteger(value('Modbus/port', V4_DEFAULTS['Modbus/port']), 1, 65535);
        if (!host || /[\s/]/.test(host)) issue('Modbus/host', 'invalid-value');
        if (port === null) issue('Modbus/port', 'invalid-value');
        Object.assign(connectionParams, { host, port });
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
        return result(
            {
                name: preset.display_name,
                roasterKey: presetKey,
                displayName: preset.display_name,
                brand: preset.brand,
                models: preset.models,
                protocol: 'modbus',
                connectionParams: transport,
                capabilities: preset.capabilities,
                importSource: { product: 'Artisan', sourceId: 'native' },
            },
            mode,
        );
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
