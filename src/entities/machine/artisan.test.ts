import type { ArtisanSettingsSnapshot } from '@shared/types/artisan';
import { describe, expect, it } from 'vitest';
import { flattenAddressMaps, nestAddressMaps } from './addressMap';
import {
    LOCKED_PRESET_BY_ARTISAN_SETUP,
    LOCKED_SETUP_BY_MENU_LABEL,
    mapArtisanMachine,
    S7_PRESETS_BY_ARTISAN_SETUP,
} from './artisan';
import { machineLock, roasterLock } from './roasterAccess';
import { ROASTER_REGISTRY } from './roasterRegistry';

const snapshot = (settings: Record<string, unknown>, version: string | null = null): ArtisanSettingsSnapshot => ({
    status: 'found',
    source: { product: 'Artisan', version, sourceId: 'native' },
    settings,
});

describe('mapArtisanMachine', () => {
    // Artisan TRINITAS/T7_gas.aset: +MODBUS 34 with curve names {0} (Air) and {3} (Burner).
    const trinitasT7Gas = {
        'Device/id': 29,
        'Modbus/type': 0,
        'Modbus/baudrate': 9600,
        'Modbus/stopbits': 1,
        'Modbus/comport': '/dev/tty.usbserial',
        'Modbus/input1deviceId': 3,
        'Modbus/input1register': 1,
        'Modbus/input2deviceId': 3,
        'Modbus/input2register': 0,
        'Modbus/input3deviceId': 3,
        'Modbus/input3register': 2,
        'Modbus/input3div': 1,
        'Modbus/input3mode': '',
        'Modbus/input4deviceId': 3,
        'Modbus/input4register': 3,
        'Modbus/input4div': 1,
        'Modbus/input4mode': '',
        'ExtraDev/extradevices': [33],
        'ExtraDev/extraname1': ['{0}'],
        'ExtraDev/extraname2': ['{3}'],
        'ExtraDev/extramathexpression1': [''],
        'ExtraDev/extramathexpression2': [''],
        roastertype_setup: 'TRINITAS T7 gas',
    };

    it('imports Modbus extra devices as read-only extras, never control roles', () => {
        const mapped = mapArtisanMachine(snapshot({ ...trinitasT7Gas, roastertype_setup: '' }));
        expect(mapped.issues).toEqual([]);
        const registers = mapped.draft?.connectionParams.modbus_registers as Record<string, unknown>;
        expect(registers).toMatchObject({
            BT: { register: 1, unit_id: 3, func: 3, mode: 'C' },
            ET: { register: 0, unit_id: 3, func: 3, mode: 'C' },
            extra_3: { register: 2, unit_id: 3, div: 1, mode: '', unit: '', label: 'Air' },
            extra_4: { register: 3, unit_id: 3, div: 1, mode: '', unit: '', label: 'Burner' },
        });
        expect(Object.keys(registers)).not.toEqual(expect.arrayContaining(['heater']));
        expect(mapped.draft?.capabilities).toEqual([]);
        expect(mapped.draft?.connectionParams).not.toHaveProperty('write_map');
    });

    it('imports a locked Artisan machine setup as its preset so the plan lock applies', () => {
        const mapped = mapArtisanMachine(snapshot(trinitasT7Gas));
        expect(mapped.draft).toMatchObject({ roasterKey: 'trinitas_t7', brand: 'Trinitas', protocol: 'modbus' });
        expect(mapped.draft?.connectionParams).toEqual({
            mode: 'rtu',
            comport: '/dev/tty.usbserial',
            baudrate: 9600,
            bytesize: 8,
            parity: 'N',
            stopbits: 1,
        });
        expect(roasterLock(mapped.draft?.roasterKey ?? '', 'starter')).toBe('starter_capacity');
    });

    it.each([
        ['IMF RM Auto', 'imf_rm_auto'],
        ['Neuhaus Neotec Neoroast', 'neuhaus_neoroast'],
        ['Neuhaus Neotec RFB', 'neuhaus_rfb'],
    ])('keeps %s behind the Enterprise lock', (setup, key) => {
        const mapped = mapArtisanMachine(
            snapshot({
                'Device/id': 29,
                roastertype_setup: setup,
                'Modbus/input1deviceId': 1,
                'Modbus/input1float': true,
            }),
        );
        expect(mapped.draft?.roasterKey).toBe(key);
        expect(roasterLock(key, 'starter')).toBe('enterprise');
    });

    it.each(Object.entries(LOCKED_PRESET_BY_ARTISAN_SETUP))('%s maps to a locked Modbus preset', (_, key) => {
        expect(ROASTER_REGISTRY[key]?.protocol).toBe('modbus');
        expect(roasterLock(key, 'starter')).not.toBeNull();
    });

    // First two channels (BT, ET) of every Artisan 4.2.0 and 5.0.0 Giesen .aset file.
    const giesen = (setup: string, db: number[], start: number[], type = [1, 1]) => ({
        'Device/id': 79,
        roastertype_setup: setup,
        'S7/host': '10.0.0.7',
        'S7/area': [6, 6],
        'S7/db_nr': db,
        'S7/start': start,
        'S7/type': type,
        'S7/mode': [1, 1],
        'S7/div': [0, 0],
        'ExtraDev/extradevices': [80, 81, 82, 25, 110],
        'ExtraDev/extramathexpression1': ['', '', 'x-1', '', ''],
    });
    const w1a = giesen('Giesen W1A', [3, 3], [118, 114]);

    it.each([
        ['Giesen GPE', [3, 3], [118, 114], [1, 1], 'giesen_sample'],
        ['Giesen WPG', [3, 3], [118, 114], [1, 1], 'giesen_sample'],
        ['Giesen W1A', [3, 3], [118, 114], [1, 1], 'giesen_w1'],
        ['Giesen W1E', [3, 3], [118, 114], [1, 1], 'giesen_w1'],
        ['Giesen W6A', [3, 3], [116, 112], [1, 1], 'giesen_standard'],
        ['Giesen W6E', [3, 3], [116, 112], [1, 1], 'giesen_standard'],
        ['Giesen W6A PRO', [1006, 1006], [30, 16], [1, 1], 'giesen_w6a_pro'],
        ['Giesen W15A', [3, 3], [116, 112], [1, 1], 'giesen_w15a'],
        ['Giesen W15E', [3, 3], [116, 112], [1, 1], 'giesen_w15e'],
        ['Giesen W30A', [3, 3], [116, 112], [1, 1], 'giesen_w30a'],
        ['Giesen W30A PRO', [3, 3], [116, 112], [1, 1], 'giesen_w30a_pro'],
        ['Giesen W45A', [3, 3], [116, 112], [1, 1], 'giesen_w45a_w60a'],
        ['Giesen W60A', [3, 3], [116, 112], [1, 1], 'giesen_w45a_w60a'],
        ['Giesen W140A v1', [3, 3], [116, 112], [1, 1], 'giesen_w140a_v1'],
        ['Giesen W140A v1', [3, 3], [196, 192], [1, 1], 'giesen_w140a_v2'],
        ['Giesen WxA', [2, 2], [38, 36], [0, 0], 'giesen_wxa'],
        ['Giesen WxA IR', [2, 2], [38, 36], [0, 0], 'giesen_wxa'],
        ['Giesen WxA IR Env', [2, 2], [38, 36], [0, 0], 'giesen_wxa'],
        ['Giesen WxA+', [4, 4], [10, 6], [1, 1], 'giesen_wxa_plus'],
        ['Giesen WxA+ IR', [4, 4], [10, 6], [1, 1], 'giesen_wxa_plus'],
        ['Giesen WxA+ IR Env', [4, 4], [10, 6], [1, 1], 'giesen_wxa_plus'],
        ['Giesen WxA coarse', [2, 2], [38, 36], [0, 0], 'giesen_wxa_coarse'],
    ])('imports %s %j %j as its preset with only the saved network address', (setup, db, start, type, key) => {
        const mapped = mapArtisanMachine(snapshot(giesen(setup, db, start, type)));
        expect(mapped.issues).toEqual([]);
        expect(mapped.driver).toBe('S7');
        expect(mapped.draft).toMatchObject({ roasterKey: key, brand: 'Giesen', protocol: 's7' });
        expect(mapped.draft?.connectionParams).toEqual({ host: '10.0.0.7', port: 102, rack: 0, slot: 0 });
    });

    // A hand-made 2.8.4 setup on Windows: two controllers, whole tenths, and no model or extra sensors.
    it.each([null, '@Invalid()'])('imports a 2.8.4 setup whose extra sensor list is saved as %s', (empty) => {
        const mapped = mapArtisanMachine(
            snapshot(
                {
                    'Device/id': 29,
                    Mode: 'C',
                    roastertype_setup: '',
                    BTfunction: 'x/10',
                    ETfunction: 'x/10',
                    ChannelTares: [0, 0],
                    'ExtraDev/extradevices': empty,
                    'ExtraDev/extraname1': empty,
                    'ExtraDev/extramathexpression1': empty,
                    'Modbus/type': 0,
                    'Modbus/comport': 'COM3',
                    'Modbus/baudrate': 9600,
                    'Modbus/littleEndianFloats': false,
                    'Modbus/input1slave': 1,
                    'Modbus/input1code': 4,
                    'Modbus/input1Signed': true,
                    'Modbus/input2slave': 2,
                    'Modbus/input2code': 4,
                    'Modbus/input2Signed': true,
                },
                '2.8.4',
            ),
        );
        expect(mapped.issues).toEqual([]);
        expect(mapped.draft?.connectionParams).toMatchObject({
            mode: 'rtu',
            comport: 'COM3',
            baudrate: 9600,
            modbus_registers: {
                BT: { unit_id: 1, register: 0, func: 4, signed: true, multiplier: 10 },
                ET: { unit_id: 2, register: 0, func: 4, signed: true, multiplier: 10 },
            },
        });
    });

    // Artisan 3.2 and older saved `slave`; every machine setup file of those versions has it.
    it('reads the device id key of older versions, and lets the newer key win', () => {
        const old = {
            'Device/id': 29,
            'Modbus/input1slave': 1,
            'Modbus/input1register': 10,
            'Modbus/input2slave': 2,
            'Modbus/input2register': 11,
        };
        const registers = (settings: Record<string, unknown>) =>
            mapArtisanMachine(snapshot(settings, '2.4.6')).draft?.connectionParams.modbus_registers;
        expect(registers(old)).toMatchObject({ BT: { register: 10, unit_id: 1 }, ET: { register: 11, unit_id: 2 } });
        expect(registers({ ...old, 'Modbus/input1deviceId': 7, 'Modbus/input2deviceId': 0 })).toMatchObject({
            BT: { unit_id: 7 },
            ET: null,
        });
    });

    it.each([
        ['IMF', { 'Device/id': 29, 'Modbus/input1slave': 1, 'Modbus/input2slave': 1 }, 'imf_rm_legacy'],
        ['Besca BSC manual', { 'Device/id': 29, 'Modbus/input1slave': 1 }, 'besca_bsc_manual_v1'],
        [
            'Giesen',
            { 'Device/id': 79, 'S7/area': [6, 6], 'S7/db_nr': [2, 2], 'S7/start': [38, 36], 'S7/mode': [1, 1] },
            'giesen_wxa',
        ],
        [
            'K+M UG retro',
            {
                ...{ 'Device/id': 79, 'S7/area': [6, 6], 'S7/db_nr': [100, 100], 'S7/start': [4, 8] },
                ...{ 'S7/type': [1, 1], 'S7/mode': [1, 1] },
            },
            'probat_gug_s7',
        ],
        [
            'Bühler Roastmaster',
            {
                ...{ 'Device/id': 79, 'S7/area': [6, 6], 'S7/db_nr': [1604, 1604], 'S7/start': [16, 12] },
                ...{ 'S7/type': [1, 1], 'S7/mode': [1, 1] },
            },
            'buhler_rm20_simatic_legacy',
        ],
    ])('knows the machine name %s of older versions', (name, settings, key) => {
        const mapped = mapArtisanMachine(snapshot({ ...settings, 'RoastProperties/roastertype': name }, '2.0.0'));
        expect(mapped.draft?.roasterKey).toBe(key);
        const renamed = { ...settings, 'RoastProperties/roastertype': name, roastertype_setup: 'Mine' };
        expect(mapArtisanMachine(snapshot(renamed)).draft?.roasterKey).toMatch(/^custom_/);
    });

    it('swaps bytes only for versions that used the setting, and only where the sidecar can', () => {
        const swapped = {
            'Device/id': 29,
            'Modbus/input1slave': 1,
            'Modbus/input1float': true,
            'Modbus/littleEndianFloats': true,
        };
        const map = (settings: Record<string, unknown>, version: string | null) => {
            const { draft, issues } = mapArtisanMachine(snapshot(settings, version));
            return { bt: (draft?.connectionParams.modbus_registers as Record<string, unknown>)?.BT, issues };
        };
        // Checked against pymodbus 2.5.3: word little + byte little reads r0 r1 as four reversed bytes.
        expect(map(swapped, '3.1.1').bt).toMatchObject({ byte_order: 'little', word_order: 'big' });
        expect(map({ ...swapped, 'Modbus/wordorderLittle': false }, '2.0.0').bt).toMatchObject({
            byte_order: 'little',
            word_order: 'little',
        });
        for (const version of ['3.1.2', '5.0.0', null])
            expect(map(swapped, version).bt).not.toHaveProperty('byte_order');
        expect(map({ ...swapped, 'Modbus/input1float': false }, '2.4.6')).toMatchObject({
            bt: undefined,
            issues: [{ field: 'Modbus/littleEndianFloats', code: 'unsupported-sensor-type' }],
        });
    });

    it.each(Object.entries(LOCKED_SETUP_BY_MENU_LABEL))('the menu label %s names a locked model', (_, setup) => {
        const s7 = (S7_PRESETS_BY_ARTISAN_SETUP[setup] ?? []).flatMap(({ keys }) => keys);
        const keys = [LOCKED_PRESET_BY_ARTISAN_SETUP[setup] ?? [], s7].flat();
        expect(keys.length).toBeGreaterThan(0);
        for (const key of keys) expect(roasterLock(key, 'starter')).not.toBeNull();
    });

    it.each([
        ['its addresses were changed', { roastertype_setup: 'Giesen W45A', machinesetup: 'W45A' }],
        ['it was also renamed', { roastertype_setup: 'My roaster', machinesetup: 'W45A' }],
    ])('keeps an Enterprise S7 machine locked when %s', (_, names) => {
        const mapped = mapArtisanMachine(
            snapshot({
                ...{ 'Device/id': 79, 'S7/area': [6, 6], 'S7/db_nr': [9, 9], 'S7/start': [0, 4] },
                ...{ 'S7/type': [1, 1], 'S7/mode': [1, 1], ...names },
            }),
        );
        expect(mapped.draft).toMatchObject({ roasterKey: 'custom_s7', planRoasterKey: 'giesen_w45a_w60a' });
        if (!mapped.draft) return;
        expect(machineLock(mapped.draft, 'pro')).toBe('enterprise');
        expect(machineLock(mapped.draft, 'enterprise')).toBeNull();
    });

    it('keeps a renamed Enterprise Modbus machine locked, and other custom machines open', () => {
        const modbus = { 'Device/id': 29, 'Modbus/input1deviceId': 1 };
        const renamed = mapArtisanMachine(
            snapshot({ ...modbus, roastertype_setup: 'Mine', machinesetup: 'RM control' }),
        );
        expect(renamed.draft?.roasterKey).toBe('imf_rm_control');
        const other = mapArtisanMachine(snapshot({ ...modbus, roastertype_setup: 'Nordic PLC', machinesetup: 'PLC' }));
        expect(other.draft?.roasterKey).toBe('custom_modbus');
        expect(other.draft).not.toHaveProperty('planRoasterKey');
    });

    it('lists only existing S7 presets', () => {
        for (const key of Object.values(S7_PRESETS_BY_ARTISAN_SETUP)
            .flat()
            .flatMap(({ keys }) => keys))
            expect(ROASTER_REGISTRY[key]?.protocol).toBe('s7');
    });

    // The first inputs of the other S7 .aset files of Artisan 4.2.0 and 5.0.0.
    const s7 = (setup: string, area: number, db: number[], start: number[], type: number, mode: number) => ({
        'Device/id': 79,
        Mode: 'C',
        roastertype_setup: setup,
        'S7/host': '10.0.0.7',
        'S7/slot': 1,
        'S7/area': db.map(() => area),
        'S7/db_nr': db,
        'S7/start': start,
        'S7/type': db.map(() => type),
        'S7/mode': db.map(() => mode),
        'S7/div': db.map(() => 0),
        'ExtraDev/extradevices': [80],
        'ExtraDev/extraname1': ['IT'],
        'ExtraDev/extraname2': ['Pressure'],
    });

    it.each([
        ['Probat G/UG', 6, [100, 100], [4, 8], 1, 1, 'probat_gug_s7'],
        ['Probat G/UG control', 6, [200, 200], [18, 22], 1, 1, 'probat_gug_control_s7'],
        ['Bühler RM 20 Playone', 6, [1606, 1606, 1606], [244, 214, 240], 1, 1, 'buhler_rm20_playone'],
        ['Bühler RM 20 Simatic', 6, [1604, 1604, 1604], [16, 78, 12], 1, 1, 'buhler_rm20_simatic'],
        ['Bühler RM 20 Simatic Legacy', 6, [1604, 1604, 1604], [16, 78, 12], 1, 1, 'buhler_rm20_simatic_legacy'],
        ['Bühler RM 60-240', 6, [84, 1630, 84], [8, 346, 100], 1, 1, 'buhler_rm60_240'],
        ['Petroncini Maestro', 3, [0, 0], [32, 34], 0, 1, 'petroncini_maestro'],
        ['Petroncini Traditional', 3, [0, 0], [40, 42], 0, 1, 'petroncini_traditional'],
        ['Petroncini Maestro i06', 6, [31, 31], [0, 8], 1, 1, 'petroncini_maestro_i06'],
        ['Cogen Series C v2', 6, [6, 6], [400, 404], 1, 0, 'cogen_series_c_v2'],
        ['Kuban Supreme Automatic', 6, [94, 94], [0, 4], 1, 0, 'kuban_supreme_automatic'],
        ['Lilla', 6, [100, 100], [0, 8], 1, 2, 'lilla_plc'],
    ])('imports %s as its preset', (setup, area, db, start, type, mode, key) => {
        const mapped = mapArtisanMachine(snapshot(s7(setup, area, db, start, type, mode)));
        expect(mapped.issues).toEqual([]);
        expect(mapped.draft?.roasterKey).toBe(key);
        expect(mapped.draft?.connectionParams).toEqual({ host: '10.0.0.7', port: 102, rack: 0, slot: 1 });
    });

    it('imports an S7 machine without a preset with its own addresses, read only', () => {
        const mapped = mapArtisanMachine(
            snapshot({
                ...s7('My PLC', 6, [14, 14, 4, 4], [64, 68, 8, 12], 1, 1),
                'S7/mode': [1, 2, 1, 0],
                'S7/type': [1, 2, 0, 1],
                'S7/div': [0, 0, 1, 0],
            }),
        );
        expect(mapped.issues).toEqual([]);
        expect(mapped.draft).toMatchObject({ roasterKey: 'custom_s7', protocol: 's7', capabilities: [] });
        expect(mapped.draft?.connectionParams).toEqual({
            host: '10.0.0.7',
            port: 102,
            rack: 0,
            slot: 1,
            channels: [
                { role: 'BT', db: 14, offset: 64, area: 6, type: 1, div: 0 },
                { role: 'ET', db: 14, offset: 68, area: 6, type: 1, div: 0, mode: 'F' },
                { role: 'extra_3', db: 4, offset: 8, area: 6, type: 0, div: 1, label: 'IT', unit: 'C' },
                { role: 'extra_4', db: 4, offset: 12, area: 6, type: 1, div: 0, label: 'Pressure', unit: '' },
            ],
        });
    });

    it.each([
        { 'S7/start': [120, 114] },
        { 'S7/start': [118, 116] },
        { 'S7/type': [0, 1] },
        { 'S7/mode': [2, 2] },
        { 'S7/div': [1, 0] },
        { roastertype_setup: '' },
        // A formula that shows another input is another address.
        { BTfunction: 'Y1' },
    ])('imports a Giesen that differs from the preset with its own addresses %#', (change) => {
        const mapped = mapArtisanMachine(snapshot({ ...w1a, Mode: 'C', ...change }));
        expect(mapped.draft).toMatchObject({ roasterKey: 'custom_s7', capabilities: [] });
        expect(mapped.draft?.connectionParams).not.toHaveProperty('write_map');
    });

    it.each([
        [{ 'S7/db_nr': null }, 'S7/db_nr', 'invalid-value'],
        [{ 'S7/area': [0, 6] }, 'S7/area', 'missing'],
        [{ 'S7/area': [2, 6] }, 'S7/area', 'unsupported-sensor-type'],
        [{ 'S7/type': [3, 1] }, 'S7/type', 'unsupported-sensor-type'],
        [{ 'S7/host': 'bad host' }, 'S7/host', 'invalid-value'],
        [{ 'S7/rack': 8 }, 'S7/rack', 'invalid-value'],
    ])('blocks S7 settings without a readable BT or address %#', (change, field, code) => {
        const mapped = mapArtisanMachine(snapshot({ ...w1a, ...change }));
        expect(mapped).toMatchObject({ draft: null, name: 'Artisan S7' });
        expect(mapped.issues).toContainEqual({ field, code });
    });

    it('keeps a preset and adds its BT and ET corrections', () => {
        const mapped = mapArtisanMachine(snapshot({ ...w1a, Mode: 'C', BTfunction: 'x+1.5', ETfunction: '(x-2)*2' }));
        expect(mapped.issues).toEqual([]);
        expect(mapped.draft).toMatchObject({
            roasterKey: 'giesen_w1',
            connectionParams: {
                bt_calibration: { compensation: 1.5, preserve_precision: true },
                et_calibration: { multiplier: 0.5, raw_offset: 2, preserve_precision: true },
            },
        });
        const locked = mapArtisanMachine(
            snapshot({ ...trinitasT7Gas, Mode: 'C', BTfunction: 'x+1', ETfunction: 'x/10' }),
        );
        expect(locked.draft?.roasterKey).toBe('trinitas_t7');
        expect(locked.draft?.connectionParams).toMatchObject({ bt_calibration: { compensation: 1 } });
        expect(locked.draft?.connectionParams).not.toHaveProperty('et_calibration');
        expect(locked.issues).toEqual([{ field: 'ETfunction', code: 'formula-dropped', detail: 'ET = x/10' }]);
    });

    it('ignores tare values that no formula names', () => {
        expect(mapArtisanMachine(snapshot({ ...w1a, ChannelTares: [2, 3] }))).toMatchObject({
            issues: [],
            draft: { roasterKey: 'giesen_w1', connectionParams: { host: '10.0.0.7' } },
        });
        expect(
            mapArtisanMachine(snapshot({ ...w1a, Mode: 'C', ChannelTares: [2, 3], BTfunction: 'x-T2' })).draft
                ?.connectionParams,
        ).toMatchObject({ bt_calibration: { compensation: -3 } });
    });

    const modbus = {
        'Device/id': 29,
        Mode: 'C',
        'Modbus/input1deviceId': 1,
        'Modbus/input1register': 10,
        'Modbus/input2deviceId': 1,
        'Modbus/input2register': 20,
        'Modbus/input3deviceId': 1,
        'Modbus/input3register': 30,
        'Modbus/input4deviceId': 1,
        'Modbus/input4register': 40,
        'ExtraDev/extradevices': [33],
        'ExtraDev/extraname1': ['Inlet'],
        'ExtraDev/extraname2': ['Gas'],
    };

    it.each([
        [{ float: true }, { float: true }],
        [
            { FloatsAsInt: true, Signed: true },
            { float: false, int32: true, signed: true },
        ],
        [{ bcd: true }, { float: false, bcd: true }],
        [{ BCDsAsInt: true }, { float: false, bcd_as_int: true }],
        // Artisan checks float first.
        [{ float: true, bcd: true, FloatsAsInt: true }, { float: true }],
        [{}, { float: false }],
    ])('reads the number format %j', (flags, format) => {
        const saved = Object.fromEntries(Object.entries(flags).map(([key, on]) => [`Modbus/input1${key}`, on]));
        const mapped = mapArtisanMachine(snapshot({ ...modbus, ...saved, 'Modbus/wordorderLittle': false }));
        expect(mapped.issues).toEqual([]);
        expect(mapped.draft?.connectionParams).toMatchObject({ word_order: 'big' });
        const registers = mapped.draft?.connectionParams.modbus_registers as Record<string, unknown>;
        expect(registers.BT).toEqual({
            register: 10,
            func: 3,
            unit_id: 1,
            signed: false,
            div: 0,
            mode: 'C',
            ...format,
        });
    });

    it('converts formulas on every channel and follows references to other curves', () => {
        const mapped = mapArtisanMachine(
            snapshot({
                ...modbus,
                BTfunction: 'x/10',
                ETfunction: 'Y3',
                'ExtraDev/extramathexpression1': ['x-1'],
                'ExtraDev/extramathexpression2': ['x*2'],
            }),
        );
        expect(mapped.issues).toEqual([]);
        expect(mapped.draft?.connectionParams.modbus_registers).toMatchObject({
            BT: { register: 10, multiplier: 10, raw_offset: 0 },
            ET: { register: 30, compensation: -1 },
            extra_3: { register: 30, compensation: -1, label: 'Inlet' },
            extra_4: { register: 40, multiplier: 0.5, raw_offset: 0, label: 'Gas' },
        });
    });

    it('imports without a BT or ET formula it cannot convert and names the formula', () => {
        const mapped = mapArtisanMachine(snapshot({ ...modbus, BTfunction: 'max(x, 0)', ETfunction: '(x+Y3)/2' }));
        expect(mapped.issues).toEqual([
            { field: 'BTfunction', code: 'formula-dropped', detail: 'BT = max(x, 0)' },
            { field: 'ETfunction', code: 'formula-dropped', detail: 'ET = (x+Y3)/2' },
        ]);
        const registers = mapped.draft?.connectionParams.modbus_registers as Record<string, object>;
        expect(registers).toMatchObject({ BT: { register: 10 }, ET: { register: 20 } });
        expect(registers.BT).not.toHaveProperty('multiplier');
    });

    it('leaves out only the extra curves it cannot read', () => {
        const mapped = mapArtisanMachine(
            snapshot({
                ...modbus,
                'Modbus/input4code': 1,
                'ExtraDev/extradevices': [33, 25],
                'ExtraDev/extraname1': ['Inlet', 'Virtual'],
                'ExtraDev/extraname2': ['Gas', ''],
                'ExtraDev/extramathexpression1': ['x**2', ''],
            }),
        );
        expect(Object.keys(mapped.draft?.connectionParams.modbus_registers as object)).toEqual(['BT', 'ET']);
        expect(mapped.issues.map(({ code, detail }) => [code, detail])).toEqual([
            ['unsupported-channel', 'Virtual'],
            ['unsupported-channel', 'Inlet'],
            ['unsupported-channel', 'Gas'],
        ]);
    });

    it('does not call an unknown device Modbus', () => {
        expect(mapArtisanMachine(snapshot({ 'Device/id': 34 }))).toMatchObject({ name: 'Artisan', driver: '' });
        expect(mapArtisanMachine(snapshot({}))).toMatchObject({ name: 'Artisan', driver: '' });
    });

    it('keeps a small machine with the same addresses as a locked one custom', () => {
        const bee = {
            'Device/id': 29,
            'Modbus/input1deviceId': 1,
            'Modbus/input1register': 45,
            'Modbus/input1div': 1,
            'Modbus/input2deviceId': 1,
            'Modbus/input2register': 46,
            'Modbus/input2div': 1,
            roastertype_setup: 'Besca Bee v2',
        };
        expect(mapArtisanMachine(snapshot(bee)).draft?.roasterKey).toBe('custom_modbus');
        expect(
            mapArtisanMachine(snapshot({ ...bee, roastertype_setup: 'Besca BSC manual v2' })).draft?.roasterKey,
        ).toBe('besca_bsc_manual_v2');
    });

    it('skips a disabled extra input', () => {
        const mapped = mapArtisanMachine(
            snapshot({ ...trinitasT7Gas, roastertype_setup: '', 'Modbus/input4deviceId': 0 }),
        );
        expect(Object.keys(mapped.draft?.connectionParams.modbus_registers as object)).toEqual(['BT', 'ET', 'extra_3']);
    });

    it.each([null, '4.2.0', '4.9.0', '5.0.0'])('restores omitted Artisan defaults (version %s)', (version) => {
        const mapped = mapArtisanMachine(
            snapshot({ 'Device/id': 29, 'Modbus/input1deviceId': 1, 'Modbus/input1register': 1000 }, version),
        );
        expect(mapped.issues).toEqual([]);
        expect(mapped.draft?.connectionParams).toMatchObject({
            mode: 'rtu',
            comport: 'COM5',
            baudrate: 115200,
            modbus_registers: {
                BT: { register: 1000, func: 3, unit_id: 1, signed: false, div: 0, mode: 'C' },
                ET: null,
            },
        });
    });

    it('requires active BT and ignores stale settings on disabled ET', () => {
        expect(mapArtisanMachine(snapshot({ 'Device/id': 29 }))).toMatchObject({
            draft: null,
            issues: [{ field: 'Modbus/input1deviceId', code: 'missing' }],
        });
        const mapped = mapArtisanMachine(
            snapshot({
                'Device/id': 29,
                'Modbus/input1deviceId': 1,
                'Modbus/input2deviceId': 0,
                'Modbus/input2register': 999999,
                'Modbus/input2float': true,
                'Modbus/input2mode': 'K',
            }),
        );
        expect(mapped.issues).toEqual([]);
        expect(mapped.draft?.connectionParams).toMatchObject({ modbus_registers: { BT: {}, ET: null } });
    });

    it('maps explicit TCP channels, preserving zero and false values and F units', () => {
        const mapped = mapArtisanMachine(
            snapshot(
                {
                    'Device/id': 29,
                    'Modbus/type': 3,
                    'Modbus/host': '192.0.2.4',
                    'Modbus/port': 502,
                    'Modbus/input1deviceId': 1,
                    'Modbus/input1register': 0,
                    'Modbus/input1code': 4,
                    'Modbus/input1div': 0,
                    'Modbus/input1mode': 'F',
                    'Modbus/input1Signed': false,
                    'Modbus/input2deviceId': 2,
                    'Modbus/input2register': 1001,
                    'Modbus/input2code': 3,
                    'Modbus/input2div': 1,
                    'Modbus/input2mode': 'C',
                },
                '4.2.0',
            ),
        );
        expect(mapped.draft).toMatchObject({
            protocol: 'modbus',
            importSource: { product: 'Artisan', sourceId: 'native' },
            connectionParams: {
                mode: 'tcp',
                host: '192.0.2.4',
                port: 502,
                modbus_registers: {
                    BT: { register: 0, func: 4, unit_id: 1, div: 0, mode: 'F', float: false, signed: false },
                    ET: { register: 1001, func: 3, unit_id: 2, div: 1, mode: 'C' },
                },
            },
        });
        const params = mapped.draft?.connectionParams ?? {};
        expect(nestAddressMaps('modbus', flattenAddressMaps('modbus', params))).toEqual({
            modbus_registers: params.modbus_registers,
            word_order: 'little',
        });
    });

    it('accepts unit 255 over TCP/UDP only, without importing writes', () => {
        const at255 = { 'Device/id': 29, 'Modbus/input1deviceId': 255, 'Modbus/input1register': 5000 };
        const tcp = mapArtisanMachine(
            snapshot({ ...at255, 'Modbus/type': 3, 'Modbus/host': '192.0.2.4', 'Modbus/port': 502 }),
        );
        expect(tcp.issues).toEqual([]);
        expect(tcp.draft?.connectionParams.modbus_registers).toMatchObject({ BT: { unit_id: 255 } });
        expect(tcp.draft?.connectionParams).not.toHaveProperty('write_map');
        expect(tcp.draft?.capabilities ?? []).toEqual([]);
        const rtu = mapArtisanMachine(snapshot(at255));
        expect(rtu.draft).toBeNull();
        expect(rtu.issues).toContainEqual({ field: 'Modbus/input1deviceId', code: 'invalid-value' });
    });

    it.each([
        [{ 'Device/id': 1 }, 'Device/id', 'unsupported-device'],
        [{ 'Device/id': 29, 'Modbus/type': 2 }, 'Modbus/type', 'unsupported-transport'],
        [
            { 'Device/id': 29, 'Modbus/input1deviceId': 1, 'Modbus/input1float': 'yes' },
            'Modbus/input1float',
            'invalid-type',
        ],
        [
            {
                'Device/id': 29,
                'Modbus/input1deviceId': 1,
                'Modbus/input1register': 65535,
                'Modbus/input1float': true,
            },
            'Modbus/input1register',
            'invalid-value',
        ],
        [{ 'Device/id': 29, BTfunction: null }, 'BTfunction', 'invalid-type'],
        [
            { 'Device/id': 29, 'Modbus/input1deviceId': 1, 'Modbus/input1register': 65536 },
            'Modbus/input1register',
            'invalid-value',
        ],
    ])('blocks unsafe or incompatible settings %#', (settings, field, code) => {
        const mapped = mapArtisanMachine(snapshot(settings));
        expect(mapped.draft).toBeNull();
        expect(mapped.issues).toContainEqual({ field, code });
    });
});
