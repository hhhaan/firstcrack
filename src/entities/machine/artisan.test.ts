import type { ArtisanSettingsSnapshot } from '@shared/types/artisan';
import { describe, expect, it } from 'vitest';
import { flattenAddressMaps, nestAddressMaps } from './addressMap';
import { GIESEN_PRESETS_BY_ARTISAN_SETUP, LOCKED_PRESET_BY_ARTISAN_SETUP, mapArtisanMachine } from './artisan';
import { roasterLock } from './roasterAccess';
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
        const mapped = mapArtisanMachine(snapshot({ ...trinitasT7Gas, roastertype_setup: '' }), true);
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
        const mapped = mapArtisanMachine(snapshot(trinitasT7Gas), true);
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
        const mapped = mapArtisanMachine(snapshot(giesen(setup, db, start, type)), true);
        expect(mapped.issues).toEqual([]);
        expect(mapped.driver).toBe('S7');
        expect(mapped.draft).toMatchObject({ roasterKey: key, brand: 'Giesen', protocol: 's7' });
        expect(mapped.draft?.connectionParams).toEqual({ host: '10.0.0.7', port: 102, rack: 0, slot: 0 });
    });

    it('lists only existing S7 presets for Giesen setups', () => {
        for (const key of Object.values(GIESEN_PRESETS_BY_ARTISAN_SETUP).flat())
            expect(ROASTER_REGISTRY[key]?.protocol).toBe('s7');
    });

    it.each([
        [{ 'S7/start': [120, 114] }, 'S7/start', 'preset-mismatch'],
        [{ 'S7/start': [118, 116] }, 'S7/start', 'preset-mismatch'],
        [{ 'S7/type': [0, 1] }, 'S7/start', 'preset-mismatch'],
        [{ 'S7/mode': [2, 2] }, 'S7/start', 'preset-mismatch'],
        [{ 'S7/div': [1, 0] }, 'S7/start', 'preset-mismatch'],
        [{ 'S7/db_nr': null }, 'S7/start', 'preset-mismatch'],
        [{ roastertype_setup: 'Probat G' }, 'Device/id', 'unsupported-device'],
        [{ roastertype_setup: '' }, 'Device/id', 'unsupported-device'],
        [{ BTfunction: 'x+1' }, 'BTfunction', 'unsupported-calibration'],
        [{ ChannelTares: [2] }, 'ChannelTares', 'unsupported-calibration'],
        [{ 'S7/host': 'bad host' }, 'S7/host', 'invalid-value'],
        [{ 'S7/rack': 8 }, 'S7/rack', 'invalid-value'],
    ])('blocks a Giesen that differs from the preset %#', (change, field, code) => {
        const mapped = mapArtisanMachine(snapshot({ ...w1a, ...change }), true);
        expect(mapped).toMatchObject({ draft: null, name: 'Artisan S7' });
        expect(mapped.issues).toContainEqual({ field, code });
    });

    it('asks for the Artisan version before importing a Giesen', () => {
        expect(mapArtisanMachine(snapshot(w1a), false).issues).toEqual([
            { field: 'source/version', code: 'needs-version' },
        ]);
    });

    it('does not call an unknown device Modbus', () => {
        expect(mapArtisanMachine(snapshot({ 'Device/id': 34 }), true)).toMatchObject({ name: 'Artisan', driver: '' });
        expect(mapArtisanMachine(snapshot({}), true)).toMatchObject({ name: 'Artisan', driver: '' });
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
        expect(mapArtisanMachine(snapshot(bee), true).draft?.roasterKey).toBe('custom_modbus');
        expect(
            mapArtisanMachine(snapshot({ ...bee, roastertype_setup: 'Besca BSC manual v2' }), true).draft?.roasterKey,
        ).toBe('besca_bsc_manual_v2');
    });

    it('skips a disabled extra input', () => {
        const mapped = mapArtisanMachine(
            snapshot({ ...trinitasT7Gas, roastertype_setup: '', 'Modbus/input4deviceId': 0 }),
            true,
        );
        expect(Object.keys(mapped.draft?.connectionParams.modbus_registers as object)).toEqual(['BT', 'ET', 'extra_3']);
    });

    it('requires version confirmation before restoring omitted Artisan defaults', () => {
        const source = snapshot({
            'Device/id': 29,
            'Modbus/input1deviceId': 1,
            'Modbus/input1register': 1000,
        });
        expect(mapArtisanMachine(source, false)).toMatchObject({
            draft: null,
            issues: [{ field: 'source/version', code: 'needs-version' }],
        });
        expect(mapArtisanMachine(source, true).draft?.connectionParams).toMatchObject({
            mode: 'rtu',
            baudrate: 115200,
            modbus_registers: {
                BT: { register: 1000, func: 3, unit_id: 1, signed: false, div: 0, mode: 'C' },
                ET: null,
            },
        });
        expect(mapArtisanMachine(snapshot(source.settings ?? {}, '4.9.0'), false).issues).toContainEqual({
            field: 'source/version',
            code: 'needs-version',
        });
        expect(mapArtisanMachine(snapshot(source.settings ?? {}, '4.9.0'), true).draft).toBeNull();
        expect(mapArtisanMachine(snapshot(source.settings ?? {}, '5.0.0'), false).draft).not.toBeNull();
    });

    it('requires active BT and ignores stale settings on disabled ET', () => {
        expect(mapArtisanMachine(snapshot({ 'Device/id': 29 }), true)).toMatchObject({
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
            true,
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
            false,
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
            true,
        );
        expect(tcp.issues).toEqual([]);
        expect(tcp.draft?.connectionParams.modbus_registers).toMatchObject({ BT: { unit_id: 255 } });
        expect(tcp.draft?.connectionParams).not.toHaveProperty('write_map');
        expect(tcp.draft?.capabilities ?? []).toEqual([]);
        const rtu = mapArtisanMachine(snapshot(at255), true);
        expect(rtu.draft).toBeNull();
        expect(rtu.issues).toContainEqual({ field: 'Modbus/input1deviceId', code: 'invalid-value' });
    });

    it.each([
        [{ 'Device/id': 1 }, 'Device/id', 'unsupported-device'],
        [{ 'Device/id': 29, 'Modbus/type': 2 }, 'Modbus/type', 'unsupported-transport'],
        [
            { 'Device/id': 29, 'Modbus/input1deviceId': 1, 'Modbus/input1float': true },
            'Modbus/input1float',
            'unsupported-sensor-type',
        ],
        [{ 'Device/id': 29, 'ExtraDev/extradevices': [25] }, 'ExtraDev/extradevices', 'unsupported-channel'],
        [
            {
                'Device/id': 29,
                'Modbus/input1deviceId': 1,
                'Modbus/input3deviceId': 3,
                'ExtraDev/extradevices': [33],
                'ExtraDev/extramathexpression1': ['x/2'],
            },
            'ExtraDev/extramathexpression1',
            'unsupported-calibration',
        ],
        [{ 'Device/id': 29, BTfunction: 'x+1' }, 'BTfunction', 'unsupported-calibration'],
        [{ 'Device/id': 29, BTfunction: null }, 'BTfunction', 'invalid-type'],
        [{ 'Device/id': 29, ChannelTares: null }, 'ChannelTares', 'invalid-type'],
        [
            { 'Device/id': 29, 'Modbus/input1deviceId': 1, 'Modbus/input1register': 65536 },
            'Modbus/input1register',
            'invalid-value',
        ],
    ])('blocks unsafe or incompatible settings %#', (settings, field, code) => {
        const mapped = mapArtisanMachine(snapshot(settings), true);
        expect(mapped.draft).toBeNull();
        expect(mapped.issues).toContainEqual({ field, code });
    });
});
