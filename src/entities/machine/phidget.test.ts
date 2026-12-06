import { describe, expect, it } from 'vitest';
import {
    buildTypedConnectionParams,
    groupRoastersByBrand,
    initRoasterFormParams,
    validateRoasterFormFields,
} from './lib';
import { updatePhidgetParam } from './phidget';
import { ROASTER_REGISTRY } from './roasterRegistry';

const def = ROASTER_REGISTRY.phidget_tmp1101;

describe('Phidget connection settings', () => {
    it('exposes the 1046 USB preset and roundtrips independent bridge settings', () => {
        const bridge = ROASTER_REGISTRY.phidget_1046;
        expect(groupRoastersByBrand(ROASTER_REGISTRY).Phidget.some(({ key }) => key === 'phidget_1046')).toBe(true);
        expect(bridge.display_name).toContain('1046');
        expect(bridge.models).toContain('1046');
        const params = {
            ...initRoasterFormParams(bridge),
            bt_serial_number: '123',
            et_serial_number: '456',
            channel_bt: '3',
            channel_et: '0',
            et_bridge_type: 'wheatstone',
            et_bridge_gain: '1',
            et_data_interval: '100',
        };
        expect(validateRoasterFormFields(bridge, params)).toBeNull();
        const typed = buildTypedConnectionParams(bridge, params);
        expect(typed).toEqual({
            bt_device_type: '1046',
            bt_serial_number: 123,
            channel_bt: 3,
            bt_bridge_type: 'divider',
            bt_rtd_type: 'PT100_3850',
            bt_bridge_gain: 8,
            bt_data_interval: 256,
            et_device_type: '1046',
            et_serial_number: 456,
            channel_et: 0,
            et_bridge_type: 'wheatstone',
            et_rtd_type: 'PT100_3850',
            et_bridge_gain: 1,
            et_data_interval: 100,
            server_host: null,
            server_port: null,
        });
        expect(initRoasterFormParams(bridge, typed)).toEqual(params);
        expect(initRoasterFormParams(bridge, { bt_bridge_type: 'wheatstone' }).bt_bridge_gain).toBe('1');
    });

    it.each(['bt', 'et'])('omits hidden probe fields only for the 1046 %s role', (role) => {
        const params = {
            ...initRoasterFormParams(def),
            [`${role}_device_type`]: '1046',
            [`${role}_hub_port`]: '2',
        };
        const typed = buildTypedConnectionParams(def, params);
        for (const key of ['hub_port', 'thermocouple_type', 'rtd_wire_setup'])
            expect(typed).not.toHaveProperty(`${role}_${key}`);
        const other = role === 'bt' ? 'et' : 'bt';
        expect(typed).toMatchObject({
            [`${other}_device_type`]: 'TMP1101',
            [`${other}_hub_port`]: null,
            [`${other}_thermocouple_type`]: 'K',
            [`${other}_rtd_type`]: 'PT1000_3850',
            [`${other}_rtd_wire_setup`]: 4,
        });
        expect(typed).not.toHaveProperty(`${other}_bridge_type`);
    });

    it.each([
        ['bt_bridge_type', 'other'],
        ['bt_rtd_type', 'PT100_3920'],
        ['bt_rtd_type', 'PT1000_3920'],
        ['bt_rtd_type', ''],
        ['bt_bridge_gain', '2'],
        ['bt_bridge_gain', ''],
        ['bt_data_interval', '0'],
        ['bt_data_interval', '1.5'],
        ['bt_data_interval', '1001'],
    ])('rejects invalid bridge %s = %s', (key, value) => {
        const bridge = ROASTER_REGISTRY.phidget_1046;
        expect(validateRoasterFormFields(bridge, { ...initRoasterFormParams(bridge), [key]: value })).not.toBeNull();
    });

    it('switching to the 1051 drops the VINT hub port and snaps the channel to 0', () => {
        const params = { ...initRoasterFormParams(def), bt_device_type: 'TMP1101', bt_hub_port: '3', channel_bt: '2' };
        const updated = updatePhidgetParam(params, 'bt_device_type', '1051');
        expect(updated.bt_hub_port).toBe('');
        expect(updated.channel_bt).toBe('0');
        expect(validateRoasterFormFields(def, updated)).toBeNull();
    });

    it('sends a network hub only when a host is set and validates its port', () => {
        const usb = initRoasterFormParams(def);
        expect(buildTypedConnectionParams(def, usb)).toMatchObject({ server_host: null, server_port: null });
        const hub = { ...usb, server_host: ' 192.168.0.40 ', server_port: '5662' };
        expect(validateRoasterFormFields(def, hub)).toBeNull();
        expect(buildTypedConnectionParams(def, hub)).toMatchObject({ server_host: '192.168.0.40', server_port: 5662 });
        expect(initRoasterFormParams(def, buildTypedConnectionParams(def, hub))).toMatchObject({
            server_host: '192.168.0.40',
            server_port: '5662',
        });
        expect(validateRoasterFormFields(def, { ...hub, server_port: '70000' })).toBe('Network Hub Port');
        expect(validateRoasterFormFields(def, { ...hub, server_host: 'hub local' })).toBe('Network Hub Address');
        // A stale port with no host stays USB.
        expect(buildTypedConnectionParams(def, { ...usb, server_port: '5662' })).toMatchObject({ server_port: null });
    });

    it('resets circuit gain and removes VINT addressing when switching to 1046', () => {
        const params = { ...initRoasterFormParams(def), bt_hub_port: '2' };
        const bridge = updatePhidgetParam(params, 'bt_device_type', '1046');
        expect(bridge).toMatchObject({ bt_hub_port: '', bt_rtd_type: 'PT100_3850', bt_bridge_gain: '8' });
        expect(updatePhidgetParam(bridge, 'bt_bridge_type', 'wheatstone')).toMatchObject({
            bt_bridge_gain: '1',
            et_bridge_gain: '8',
        });
        expect(updatePhidgetParam(params, 'et_bridge_type', 'divider').et_bridge_gain).toBe('8');
    });

    it.each(['bt', 'et'])('defaults legacy 1046 %s to PT100 and preserves saved gain', (role) => {
        const bridge = ROASTER_REGISTRY.phidget_1046;
        for (const missing of [{}, { [`${role}_rtd_type`]: null }]) {
            expect(initRoasterFormParams(bridge, missing)[`${role}_rtd_type`]).toBe('PT100_3850');
        }
        const params = initRoasterFormParams(bridge, {
            [`${role}_rtd_type`]: 'PT1000_3850',
            [`${role}_bridge_type`]: 'wheatstone',
            [`${role}_bridge_gain`]: 8,
            [`${role}_bridge_polarity`]: 'reversed',
        });
        expect(params[`${role}_bridge_gain`]).toBe('8');
        expect(initRoasterFormParams(bridge, buildTypedConnectionParams(bridge, params))).toEqual(params);
        expect(initRoasterFormParams(bridge, { [`${role}_rtd_type`]: 'PT1000_3850' })[`${role}_bridge_gain`]).toBe('1');
        expect(initRoasterFormParams(ROASTER_REGISTRY.phidget_tmp1200)[`${role}_rtd_type`]).toBe('PT1000_3850');
    });

    it.each(['bt', 'et'])('chooses a suitable gain when changing the 1046 %s probe or circuit', (role) => {
        const params = initRoasterFormParams(ROASTER_REGISTRY.phidget_1046);
        const pt1000 = updatePhidgetParam(params, `${role}_rtd_type`, 'PT1000_3850');
        expect(pt1000[`${role}_bridge_gain`]).toBe('1');
        expect(updatePhidgetParam(pt1000, `${role}_bridge_type`, 'divider')[`${role}_bridge_gain`]).toBe('1');
        const wheatstone = updatePhidgetParam(pt1000, `${role}_bridge_type`, 'wheatstone');
        expect(wheatstone[`${role}_bridge_gain`]).toBe('1');
        expect(updatePhidgetParam(wheatstone, `${role}_rtd_type`, 'PT100_3850')[`${role}_bridge_gain`]).toBe('1');
        expect(updatePhidgetParam(pt1000, `${role}_rtd_type`, 'PT100_3850')[`${role}_bridge_gain`]).toBe('8');
    });

    it('validates and serializes polarity only for PT1000 Wheatstone', () => {
        const bridge = ROASTER_REGISTRY.phidget_1046;
        const params: Record<string, string> = {
            ...initRoasterFormParams(bridge),
            bt_rtd_type: 'PT1000_3850',
            bt_bridge_polarity: 'invalid',
        };
        expect(validateRoasterFormFields(bridge, params)).toBeNull();
        expect(buildTypedConnectionParams(bridge, params)).not.toHaveProperty('bt_bridge_polarity');
        params.bt_bridge_type = 'wheatstone';
        expect(validateRoasterFormFields(bridge, params)).not.toBeNull();
        params.bt_bridge_polarity = 'reversed';
        expect(validateRoasterFormFields(bridge, params)).toBeNull();
        expect(buildTypedConnectionParams(bridge, params)).toMatchObject({
            bt_rtd_type: 'PT1000_3850',
            bt_bridge_polarity: 'reversed',
        });
        params.bt_rtd_type = 'PT100_3850';
        expect(buildTypedConnectionParams(bridge, params)).not.toHaveProperty('bt_bridge_polarity');
    });

    it('hydrates legacy addresses and preserves explicitly disabled ET through a saved roundtrip', () => {
        const params = initRoasterFormParams(def, { device_type: '1048', serial_number: 1234, channel_et: null });
        expect(params).toMatchObject({
            bt_device_type: '1048',
            et_device_type: '1048',
            bt_serial_number: '1234',
            et_serial_number: '1234',
            channel_et: '',
        });
        expect(initRoasterFormParams(def, { serial_number: 999, bt_serial_number: null }).bt_serial_number).toBe('');
        params.bt_serial_number = '';
        const typed = buildTypedConnectionParams(def, params);
        expect(typed).toMatchObject({ bt_serial_number: null, et_serial_number: 1234, channel_et: null });
        expect(typed).not.toHaveProperty('serial_number');
        expect(initRoasterFormParams(def, typed)).toEqual(params);
    });

    it('serializes independent RTD modules with their probe types and numeric addresses', () => {
        const params = {
            ...initRoasterFormParams(ROASTER_REGISTRY.phidget_tmp1202),
            bt_serial_number: '123',
            bt_hub_port: '0',
            et_device_type: 'TMP1200',
            et_serial_number: '123',
            et_hub_port: '1',
            channel_et: '0',
            bt_rtd_type: 'PT100_3850',
            bt_rtd_wire_setup: '3',
        };
        expect(validateRoasterFormFields(def, params)).toBeNull();
        expect(buildTypedConnectionParams(def, params)).toMatchObject({
            bt_device_type: 'TMP1202',
            bt_serial_number: 123,
            bt_hub_port: 0,
            bt_rtd_type: 'PT100_3850',
            bt_rtd_wire_setup: 3,
            et_device_type: 'TMP1200',
            et_hub_port: 1,
            channel_bt: 0,
            channel_et: 0,
        });
    });

    it.each([
        ['channel_bt', '-1'],
        ['channel_bt', '1.5'],
        ['channel_bt', '4'],
        ['bt_serial_number', '0'],
        ['bt_serial_number', '2147483648'],
        ['bt_hub_port', '6'],
        ['bt_hub_port', '0.5'],
        ['bt_thermocouple_type', 'N'],
        ['bt_device_type', 'other'],
    ])('rejects invalid %s = %s', (key, value) => {
        expect(validateRoasterFormFields(def, { ...initRoasterFormParams(def), [key]: value })).not.toBeNull();
    });

    it.each([
        ['channel_bt', '1'],
        ['bt_rtd_type', 'PT100'],
        ['bt_rtd_wire_setup', '5'],
    ])('rejects invalid RTD %s', (key, value) => {
        expect(
            validateRoasterFormFields(ROASTER_REGISTRY.phidget_tmp1200, {
                ...initRoasterFormParams(ROASTER_REGISTRY.phidget_tmp1200),
                [key]: value,
            }),
        ).not.toBeNull();
    });

    it('normalizes only the changed model channel and preserves independent ET settings and disabled state', () => {
        const params = { ...initRoasterFormParams(def), channel_bt: '3', et_serial_number: '123', et_hub_port: '2' };
        expect(updatePhidgetParam(params, 'bt_device_type', 'TMP1200')).toMatchObject({
            channel_bt: '0',
            channel_et: '1',
            et_device_type: 'TMP1101',
            et_serial_number: '123',
            et_hub_port: '2',
        });
        expect(updatePhidgetParam({ ...params, channel_et: '' }, 'et_device_type', 'TMP1202').channel_et).toBe('');
    });
});
