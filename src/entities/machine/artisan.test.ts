import type { ArtisanSettingsSnapshot } from '@shared/types/artisan';
import { describe, expect, it } from 'vitest';
import { flattenAddressMaps, nestAddressMaps } from './addressMap';
import { LOCKED_PRESET_BY_ARTISAN_SETUP, mapArtisanMachine } from './artisan';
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
        const mapped = mapArtisanMachine(snapshot({ ...trinitasT7Gas, roastertype_setup: '' }), '4.2.0');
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

    it('keeps curve names that the Windows registry decoded as numbers or booleans', () => {
        const mapped = mapArtisanMachine(
            snapshot({
                ...trinitasT7Gas,
                roastertype_setup: '',
                'ExtraDev/extraname1': [2],
                'ExtraDev/extraname2': [true],
            }),
            '4.2.0',
        );
        expect(mapped.issues).toEqual([]);
        expect(mapped.draft?.connectionParams.modbus_registers).toMatchObject({
            extra_3: { label: '2' },
            extra_4: { label: 'true' },
        });
    });

    it('imports a locked Artisan machine setup as its preset so the plan lock applies', () => {
        const mapped = mapArtisanMachine(snapshot(trinitasT7Gas), '4.2.0');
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
        expect(mapArtisanMachine(snapshot(bee), '4.2.0').draft?.roasterKey).toBe('custom_modbus');
        expect(
            mapArtisanMachine(snapshot({ ...bee, roastertype_setup: 'Besca BSC manual v2' }), '4.2.0').draft
                ?.roasterKey,
        ).toBe('besca_bsc_manual_v2');
    });

    it('skips a disabled extra input', () => {
        const mapped = mapArtisanMachine(
            snapshot({ ...trinitasT7Gas, roastertype_setup: '', 'Modbus/input4deviceId': 0 }),
            '4.2.0',
        );
        expect(Object.keys(mapped.draft?.connectionParams.modbus_registers as object)).toEqual(['BT', 'ET', 'extra_3']);
    });

    it('requires version confirmation before restoring omitted Artisan defaults', () => {
        const source = snapshot({
            'Device/id': 29,
            'Modbus/input1deviceId': 1,
            'Modbus/input1register': 1000,
        });
        expect(mapArtisanMachine(source, null)).toMatchObject({
            draft: null,
            issues: [{ field: 'source/version', code: 'needs-version' }],
        });
        expect(mapArtisanMachine(source, '4.2.0').draft?.connectionParams).toMatchObject({
            mode: 'rtu',
            baudrate: 115200,
            modbus_registers: {
                BT: { register: 1000, func: 3, unit_id: 1, signed: false, div: 0, mode: 'C' },
                ET: null,
            },
        });
        expect(mapArtisanMachine(snapshot(source.settings ?? {}, '4.9.0'), null).issues).toContainEqual({
            field: 'source/version',
            code: 'needs-version',
        });
        expect(mapArtisanMachine(snapshot(source.settings ?? {}, '4.9.0'), '4.2.0').draft).toBeNull();
    });

    it('requires active BT and ignores stale settings on disabled ET', () => {
        expect(mapArtisanMachine(snapshot({ 'Device/id': 29 }), '4.2.0')).toMatchObject({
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
            '4.2.0',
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
            null,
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
            '4.2.0',
        );
        expect(tcp.issues).toEqual([]);
        expect(tcp.draft?.connectionParams.modbus_registers).toMatchObject({ BT: { unit_id: 255 } });
        expect(tcp.draft?.connectionParams).not.toHaveProperty('write_map');
        expect(tcp.draft?.capabilities ?? []).toEqual([]);
        const rtu = mapArtisanMachine(snapshot(at255), '4.2.0');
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
        // Windows REG_MULTI_SZ items decode like scalars, so an expression "2" arrives as a number.
        [
            {
                'Device/id': 29,
                'Modbus/input1deviceId': 1,
                'Modbus/input3deviceId': 3,
                'ExtraDev/extradevices': [33],
                'ExtraDev/extramathexpression1': [2],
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
        const mapped = mapArtisanMachine(snapshot(settings), '4.2.0');
        expect(mapped.draft).toBeNull();
        expect(mapped.issues).toContainEqual({ field, code });
    });
});
