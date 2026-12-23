import {
    addressFormFieldsForProtocol,
    buildProtocolRoasterDef,
    initRoasterFormParams,
    ROASTER_REGISTRY,
    writeMapFormFlags,
} from '@entities/machine';
import { describe, expect, it } from 'vitest';
import { assembleConnectionParams, persistConnectionParams } from './assembleConnectionParams';

describe('read-only hardware presets', () => {
    it('adds the Bullet R2 / R2 Pro using automatic USB detection', () => {
        const def = ROASTER_REGISTRY.aillio_r2;
        expect(def.models).toEqual(['Bullet R2', 'Bullet R2 Pro']);
        expect(def.capabilities).toEqual([]);
        expect(assembleConnectionParams(def, initRoasterFormParams(def), false, false)).toEqual({
            ok: true,
            typed: {},
        });
    });

    it('adds the Bullet R1 with no fields and HB-Roaster with a required serial port', () => {
        for (const key of ['aillio_r1', 'aillio_r1_ibts'] as const) {
            const def = ROASTER_REGISTRY[key];
            expect(def.capabilities).toEqual([]);
            expect(assembleConnectionParams(def, initRoasterFormParams(def), false, false).ok).toBe(true);
        }
        const hb = ROASTER_REGISTRY.hb_model_s;
        expect(hb.capabilities).toEqual([]);
        expect(assembleConnectionParams(hb, initRoasterFormParams(hb), false, false).ok).toBe(false);
        expect(
            assembleConnectionParams(hb, { ...initRoasterFormParams(hb), comport: 'COM4' }, false, false),
        ).toMatchObject({ ok: true, typed: { comport: 'COM4', baudrate: 115200 } });
    });

    it('adds and edits the RX5 Master with BLE auto detection or an explicit identity', () => {
        const def = ROASTER_REGISTRY.santoker_rx;
        const defaults = initRoasterFormParams(def);
        expect(def.models).toEqual(['RX5 Master', 'Cube', 'Cube PID', 'Q Series Bluetooth', 'Q Series WiFi']);
        expect(def.capabilities).toEqual([]);
        expect(assembleConnectionParams(def, defaults, false, false)).toEqual({ ok: true, typed: { mode: 'ble' } });
        const params = { ...defaults, address: 'A1:B2:C3:D4:E5:F6' };
        expect(assembleConnectionParams(def, params, false, false)).toEqual({
            ok: true,
            typed: { mode: 'ble', address: params.address },
        });
        expect(initRoasterFormParams(def, { mode: 'ble', address: params.address })).toEqual(params);
    });

    it('persists only WiFi fields and requires its host', () => {
        const def = ROASTER_REGISTRY.santoker_rx;
        const params = { ...initRoasterFormParams(def), mode: 'tcp', address: 'previous-ble-device' };
        expect(assembleConnectionParams(def, params, false, false)).toEqual({
            ok: true,
            typed: { mode: 'tcp', host: '10.10.100.254', port: 20001 },
        });
        expect(assembleConnectionParams(def, { ...params, host: '  ' }, false, false)).toEqual({
            ok: false,
            missing: 'IP Address',
        });
    });

    it('Phidget + Modbus presets send only the board and serial settings, never a Modbus map', () => {
        const def = ROASTER_REGISTRY.mill_city_phidget_delta_back;
        expect(def.protocol).toBe('phidget_modbus');
        expect(def.capabilities).toEqual([]);
        expect(def.form_fields.map((f) => f.key)).toEqual([
            'serial_number',
            'comport',
            'baudrate',
            'bytesize',
            'parity',
            'stopbits',
        ]);
        expect(addressFormFieldsForProtocol(def.protocol)).toEqual([]);
        const params = initRoasterFormParams(def, undefined, { includeAddressMap: true });
        expect(assembleConnectionParams(def, params, true, false)).toEqual({ ok: false, missing: 'Serial Port' });
        expect(assembleConnectionParams(def, { ...params, comport: '/dev/ttyUSB0' }, true, true)).toEqual({
            ok: true,
            typed: { comport: '/dev/ttyUSB0', baudrate: 19200, bytesize: 8, parity: 'N', stopbits: 2 },
        });
    });

    it('Hive Data Dome uses the single-input 1051 on channel 0 without ET or a hub port', () => {
        const def = ROASTER_REGISTRY.hive_data_dome;
        const params = initRoasterFormParams(def);
        const result = assembleConnectionParams(def, params, false, false);
        expect(result).toMatchObject({
            ok: true,
            typed: { bt_device_type: '1051', channel_bt: 0, channel_et: null, bt_hub_port: null },
        });
        expect(assembleConnectionParams(def, { ...params, channel_bt: '1' }, false, false)).toEqual({
            ok: false,
            invalid: 'BT Channel',
        });
    });
});

describe('persistConnectionParams', () => {
    it('strips write_map when includeWriteMap is false', () => {
        expect(persistConnectionParams({ host: '10.0.0.1', write_map: { heater: { db: 2 } } }, false)).toEqual({
            host: '10.0.0.1',
        });
    });

    it('keeps write_map when includeWriteMap is true', () => {
        const typed = { host: '10.0.0.1', write_map: { heater: { db: 2 } } };
        expect(persistConnectionParams(typed, true)).toEqual(typed);
    });
});

describe('supported model address overrides', () => {
    it('persists only changed Modbus registers and restores them for editing', () => {
        const def = ROASTER_REGISTRY.diedrich_cr;
        const defaults = initRoasterFormParams(def);
        expect(defaults.bt_register).toBe('0');
        expect(defaults.et_register).toBe('4');
        const assembled = assembleConnectionParams(
            def,
            { ...defaults, bt_register: '123', et_register: '' },
            false,
            false,
        );
        expect(assembled.ok).toBe(true);
        if (!assembled.ok) return;
        expect(assembled.typed).toMatchObject({ bt_register: 123 });
        expect(assembled.typed).not.toHaveProperty('et_register');
        expect(initRoasterFormParams(def, assembled.typed).bt_register).toBe('123');
        expect(initRoasterFormParams(def, assembled.typed).et_register).toBe('4');
    });

    it('persists individual S7 fields and rejects invalid addresses', () => {
        const def = ROASTER_REGISTRY.giesen_standard;
        const params = { ...initRoasterFormParams(def), bt_offset: '200', et_db: '4' };
        expect(initRoasterFormParams(def)).toMatchObject({
            bt_db: '3',
            bt_offset: '116',
            et_db: '3',
            et_offset: '112',
        });
        const assembled = assembleConnectionParams(def, params, false, false);
        expect(assembled.ok).toBe(true);
        if (assembled.ok) expect(assembled.typed).toMatchObject({ bt_offset: 200, et_db: 4 });
        expect(assembleConnectionParams(def, { ...params, bt_offset: '-1' }, false, false)).toEqual({
            ok: false,
            invalid: 'BT Offset',
        });
    });
});

describe('custom Modbus address round trip', () => {
    it.each(['modbus', 's7'])(
        'retains %s feedback addresses and physical units when editing temperatures',
        (protocol) => {
            const def = buildProtocolRoasterDef(protocol);
            const heater = { register: 21, func: 3, unit_id: 1, signed: true, div: 1, unit: '%' };
            const fan = { role: 'fan', db: 3, offset: 16, area: 6, type: 0, div: 1, unit: 'Pa' };
            const drum = { role: 'drum', db: 3, offset: 18, area: 6, type: 0, div: 1, unit: 'Hz' };
            const existing =
                protocol === 'modbus'
                    ? {
                          host: '10.0.0.1',
                          mode: 'tcp',
                          modbus_registers: { BT: { register: 19 }, ET: { register: 20 }, heater },
                      }
                    : {
                          host: '10.0.0.1',
                          channels: [{ role: 'BT', db: 3, offset: 0 }, { role: 'ET', db: 3, offset: 4 }, fan, drum],
                      };
            const params: Record<string, string> = {
                ...initRoasterFormParams(def, existing, { includeAddressMap: true }),
                host: '10.0.0.2',
            };
            params[protocol === 'modbus' ? 'et_register' : 'et_db'] = '';
            const assembled = assembleConnectionParams(def, params, true, false, existing);
            expect(assembled.ok).toBe(true);
            if (!assembled.ok) return;
            expect(assembled.typed.host).toBe('10.0.0.2');
            if (protocol === 'modbus') expect(assembled.typed.modbus_registers).toMatchObject({ ET: null, heater });
            else expect(assembled.typed.channels).toEqual([expect.objectContaining({ role: 'BT' }), fan, drum]);
            expect(assembled.typed).not.toHaveProperty('write_map');
        },
    );

    it('preserves imported signed channels through host-only edits and keeps ET deletion', () => {
        const def = buildProtocolRoasterDef('modbus');
        const imported = {
            host: '10.0.0.1',
            mode: 'tcp',
            port: 502,
            modbus_registers: {
                BT: { register: 1000, func: 4, unit_id: 1, float: false, signed: true, div: 1, mode: 'C' },
                ET: { register: 1001, func: 4, unit_id: 1, float: false, signed: true, div: 1, mode: 'C' },
            },
        };
        const params = { ...initRoasterFormParams(def, imported, { includeAddressMap: true }), host: '10.0.0.2' };
        const assembled = assembleConnectionParams(def, params, true, false);
        expect(assembled.ok).toBe(true);
        if (!assembled.ok) return;
        expect(assembled.typed).toMatchObject({
            host: '10.0.0.2',
            modbus_registers: { BT: { signed: true }, ET: { signed: true } },
        });

        const withoutEt = assembleConnectionParams(def, { ...params, et_register: '' }, true, false);
        expect(withoutEt.ok).toBe(true);
        if (withoutEt.ok) expect(withoutEt.typed).toMatchObject({ modbus_registers: { ET: null } });
    });

    it('does not carry a Modbus map into a protocol change', () => {
        const def = buildProtocolRoasterDef('s7');
        const params = initRoasterFormParams(
            def,
            {
                host: '10.0.0.1',
                modbus_registers: { BT: { register: 1000, signed: true } },
            },
            { includeAddressMap: true },
        );
        const assembled = assembleConnectionParams(def, params, true, false);
        expect(assembled.ok).toBe(true);
        if (assembled.ok) expect(assembled.typed).not.toHaveProperty('modbus_registers');
    });
});

describe('assembleConnectionParams write-map gate', () => {
    it.each(['modbus', 's7'])('preserves %s calibration and extra channels through edits', (protocol) => {
        const def = buildProtocolRoasterDef(protocol);
        const bt =
            protocol === 'modbus'
                ? {
                      register: 10,
                      func: 3,
                      unit_id: 1,
                      float: true,
                      div: 2,
                      mode: 'C',
                      compensation: 1.25,
                      preserve_precision: true,
                      word_order: 'little',
                  }
                : {
                      role: 'BT',
                      db: 4,
                      offset: 10,
                      area: 6,
                      type: 1,
                      div: 2,
                      compensation: 1.25,
                      preserve_precision: true,
                  };
        const extra =
            protocol === 'modbus'
                ? { register: 20, func: 4, unit_id: 2, float: true, label: 'Pressure target', unit: 'Pa' }
                : { role: 'extra_2', db: 4, offset: 20, area: 6, type: 1, label: 'Pressure target', unit: 'Pa' };
        const existing = {
            host: '10.0.0.1',
            mode: 'tcp',
            port: protocol === 'modbus' ? 502 : 102,
            rack: 0,
            slot: 1,
            ...(protocol === 'modbus'
                ? { modbus_registers: { BT: bt, ET: null, extra_2: extra } }
                : { channels: [bt, extra] }),
        };
        const params = { ...initRoasterFormParams(def, existing, { includeAddressMap: true }), host: '10.0.0.2' };
        const result = assembleConnectionParams(def, params, true, false, existing);
        expect(result.ok).toBe(true);
        if (!result.ok) return;
        expect(result.typed.host).toBe('10.0.0.2');
        expect(protocol === 'modbus' ? result.typed.modbus_registers : result.typed.channels).toEqual(
            protocol === 'modbus' ? { BT: { ...bt, signed: false }, ET: null, extra_2: extra } : [bt, extra],
        );
        const deleted = assembleConnectionParams(def, { ...params, et_register: '', et_db: '' }, true, false, existing);
        expect(deleted.ok).toBe(true);
    });

    it('keeps an imported 32-bit integer format until the user picks float', () => {
        const def = buildProtocolRoasterDef('modbus');
        const bt = { register: 10, func: 3, unit_id: 1, float: false, signed: true, div: 1, mode: 'C', int32: true };
        const existing = { mode: 'tcp', host: '10.0.0.1', port: 502, modbus_registers: { BT: bt, ET: null } };
        const form = initRoasterFormParams(def, existing, { includeAddressMap: true });
        const kept = assembleConnectionParams(def, form, true, false, existing);
        expect(kept.ok && kept.typed.modbus_registers).toEqual({ BT: bt, ET: null });
        const picked = assembleConnectionParams(def, { ...form, bt_float: 'true' }, true, false, existing);
        const { int32: _, ...rest } = bt;
        expect(picked.ok && picked.typed.modbus_registers).toEqual({ BT: { ...rest, float: true }, ET: null });
    });

    it('keeps an imported marker address and preset correction through edits', () => {
        const custom = buildProtocolRoasterDef('s7');
        const existing = { host: '10.0.0.1', channels: [{ role: 'BT', db: 0, offset: 40, area: 3, type: 0, div: 0 }] };
        const form = initRoasterFormParams(custom, existing, { includeAddressMap: true });
        const edited = assembleConnectionParams(custom, form, true, false, existing);
        expect(edited.ok && edited.typed.channels).toEqual(existing.channels);

        const bt_calibration = { compensation: 1.5, preserve_precision: true };
        const preset = assembleConnectionParams(
            ROASTER_REGISTRY.giesen_w1,
            { host: '10.0.0.2', port: '102', rack: '0', slot: '0' },
            false,
            false,
            { host: '10.0.0.1', bt_calibration },
        );
        expect(preset.ok && preset.typed).toMatchObject({ host: '10.0.0.2', bt_calibration });
    });

    it('known machine never persists write_map (includeWriteMap === showWriteMap === false)', () => {
        const def = ROASTER_REGISTRY.giesen_standard;
        const flags = writeMapFormFlags({
            isCustom: false,
            protocol: def.protocol,
            canConfigureControl: true,
        });
        expect(flags.includeWriteMap).toBe(flags.showWriteMap);
        expect(flags.includeWriteMap).toBe(false);
        const assembled = assembleConnectionParams(
            def,
            { host: '172.30.30.50', port: '102', rack: '0', slot: '0' },
            false,
            flags.includeWriteMap,
        );
        expect(assembled.ok).toBe(true);
        if (assembled.ok) expect(assembled.typed).not.toHaveProperty('write_map');
    });

    it('custom s7 without plan flag does not persist write_map', () => {
        const flags = writeMapFormFlags({ isCustom: true, protocol: 's7', canConfigureControl: false });
        expect(flags.includeWriteMap).toBe(flags.showWriteMap);
        expect(flags.includeWriteMap).toBe(false);
        const def = buildProtocolRoasterDef('s7');
        const assembled = assembleConnectionParams(def, { host: '10.0.0.1' }, false, flags.includeWriteMap);
        expect(assembled.ok).toBe(true);
        if (assembled.ok) {
            expect(assembled.typed).not.toHaveProperty('write_map');
            expect(
                persistConnectionParams(
                    { ...assembled.typed, write_map: { heater: { db: 2 } } },
                    flags.includeWriteMap,
                ),
            ).not.toHaveProperty('write_map');
        }
    });

    it('custom s7 with plan flag keeps write_map on persist', () => {
        const flags = writeMapFormFlags({ isCustom: true, protocol: 's7', canConfigureControl: true });
        expect(flags.includeWriteMap).toBe(flags.showWriteMap);
        expect(flags.includeWriteMap).toBe(true);
        expect(
            persistConnectionParams({ host: '10.0.0.1', write_map: { heater: { db: 2 } } }, flags.includeWriteMap),
        ).toEqual({ host: '10.0.0.1', write_map: { heater: { db: 2 } } });
    });
});
