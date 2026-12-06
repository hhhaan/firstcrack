import type { RoasterDef } from './types';

export const PHIDGET_MODELS = ['TMP1100', 'TMP1101', 'TMP1200', 'TMP1202', '1048', '1046', '1051'] as const;
export const PHIDGET_THERMOCOUPLES = ['K', 'J', 'E', 'T'] as const;
export const PHIDGET_BRIDGE_GAINS = ['1', '8', '16', '32', '64', '128'] as const;
export const PHIDGET_BRIDGE_TYPES = ['divider', 'wheatstone'] as const;
export const PHIDGET_BRIDGE_RTDS = ['PT100_3850', 'PT1000_3850'] as const;
export const PHIDGET_BRIDGE_POLARITIES = ['normal', 'reversed'] as const;
export const PHIDGET_RTDS = ['PT100_3850', 'PT100_3920', 'PT1000_3850', 'PT1000_3920'] as const;
export const isPhidgetRtd = (model: string): boolean => model === 'TMP1200' || model === 'TMP1202';
/** Boards with one probe input: channel 0 only. */
export const isPhidgetSingleInput = (model: string): boolean =>
    isPhidgetRtd(model) || model === 'TMP1100' || model === '1051';
/** Classic USB boards: no VINT hub port. */
export const isPhidgetUsb = (model: string): boolean => model === '1048' || model === '1046' || model === '1051';

export const initPhidgetParams = (def: RoasterDef, existing?: Record<string, unknown>): Record<string, string> => {
    const saved = { ...def.default_params, ...existing };
    const params: Record<string, string> = {};
    for (const role of ['bt', 'et']) {
        const model = saved[`${role}_device_type`] ?? saved.device_type ?? 'TMP1101';
        const rtd = saved[`${role}_rtd_type`] ?? (model === '1046' ? 'PT100_3850' : 'PT1000_3850');
        const values = {
            device_type: model,
            serial_number: `${role}_serial_number` in saved ? saved[`${role}_serial_number`] : saved.serial_number,
            hub_port: saved[`${role}_hub_port`],
            thermocouple_type: saved[`${role}_thermocouple_type`] ?? 'K',
            rtd_type: rtd,
            rtd_wire_setup: saved[`${role}_rtd_wire_setup`] ?? 4,
            bridge_type: saved[`${role}_bridge_type`] ?? 'divider',
            bridge_polarity: saved[`${role}_bridge_polarity`] ?? 'normal',
            bridge_gain:
                saved[`${role}_bridge_gain`] ??
                ((model === '1046' && rtd === 'PT1000_3850') || saved[`${role}_bridge_type`] === 'wheatstone' ? 1 : 8),
            data_interval: saved[`${role}_data_interval`] ?? 256,
        };
        for (const [key, value] of Object.entries(values))
            params[`${role}_${key}`] = value == null ? '' : String(value);
        const channel = saved[`channel_${role}`];
        params[`channel_${role}`] = channel == null ? (role === 'bt' ? '0' : '') : String(channel);
    }
    params.server_host = saved.server_host == null ? '' : String(saved.server_host);
    params.server_port = saved.server_port == null ? '' : String(saved.server_port);
    return params;
};

export const buildPhidgetParams = (params: Record<string, string>): Record<string, unknown> => {
    const result: Record<string, unknown> = {};
    for (const role of ['bt', 'et']) {
        result[`channel_${role}`] = params[`channel_${role}`]?.trim() ? Number(params[`channel_${role}`]) : null;
        const bridge = params[`${role}_device_type`] === '1046';
        for (const key of [
            'device_type',
            'serial_number',
            'rtd_type',
            ...(bridge ? [] : ['hub_port', 'thermocouple_type', 'rtd_wire_setup']),
        ]) {
            const raw = params[`${role}_${key}`]?.trim();
            result[`${role}_${key}`] = !raw
                ? null
                : ['serial_number', 'hub_port', 'rtd_wire_setup'].includes(key)
                  ? Number(raw)
                  : raw;
        }
        if (bridge) {
            result[`${role}_bridge_type`] = params[`${role}_bridge_type`];
            if (params[`${role}_rtd_type`] === 'PT1000_3850' && params[`${role}_bridge_type`] === 'wheatstone')
                result[`${role}_bridge_polarity`] = params[`${role}_bridge_polarity`];
            result[`${role}_bridge_gain`] = Number(params[`${role}_bridge_gain`]);
            result[`${role}_data_interval`] = Number(params[`${role}_data_interval`]);
        }
    }
    // Blank host = USB. The sidecar defaults the port to 5661.
    const host = params.server_host?.trim();
    result.server_host = host || null;
    result.server_port = host && params.server_port?.trim() ? Number(params.server_port) : null;
    return result;
};

export const invalidPhidgetField = (params: Record<string, string>): string | null => {
    const integerInRange = (raw: string | undefined, min: number, max: number) =>
        Boolean(raw?.trim()) && Number.isInteger(Number(raw)) && Number(raw) >= min && Number(raw) <= max;
    const host = params.server_host?.trim() ?? '';
    if (/\s/.test(host) || host.length > 253) return 'Network Hub Address';
    if (host && params.server_port?.trim() && !integerInRange(params.server_port, 1, 65535)) return 'Network Hub Port';
    for (const role of ['bt', 'et']) {
        if (role === 'et' && !params.channel_et?.trim()) continue;
        const label = role.toUpperCase();
        const model = params[`${role}_device_type`];
        if (!PHIDGET_MODELS.some((value) => value === model)) return `${label} Model`;
        if (!integerInRange(params[`channel_${role}`], 0, isPhidgetSingleInput(model) ? 0 : 3))
            return `${label} Channel`;
        const serial = params[`${role}_serial_number`];
        if (serial?.trim() && !integerInRange(serial, 1, 2147483647)) return `${label} Serial Number`;
        const hub = params[`${role}_hub_port`];
        if (!isPhidgetUsb(model) && hub?.trim() && !integerInRange(hub, 0, 5)) return `${label} Hub Port`;
        if (model === '1046') {
            if (!PHIDGET_BRIDGE_RTDS.some((value) => value === params[`${role}_rtd_type`])) return `${label} RTD Type`;
            if (
                params[`${role}_rtd_type`] === 'PT1000_3850' &&
                params[`${role}_bridge_type`] === 'wheatstone' &&
                !PHIDGET_BRIDGE_POLARITIES.some((value) => value === params[`${role}_bridge_polarity`])
            )
                return `${label} Bridge Polarity`;
            if (!PHIDGET_BRIDGE_TYPES.some((value) => value === params[`${role}_bridge_type`]))
                return `${label} RTD Circuit`;
            if (!PHIDGET_BRIDGE_GAINS.some((value) => value === params[`${role}_bridge_gain`]))
                return `${label} Bridge Gain`;
            if (!integerInRange(params[`${role}_data_interval`], 1, 1000)) return `${label} Data Interval`;
        } else if (isPhidgetRtd(model)) {
            if (!PHIDGET_RTDS.some((value) => value === params[`${role}_rtd_type`])) return `${label} RTD Type`;
            if (!['2', '3', '4'].includes(params[`${role}_rtd_wire_setup`])) return `${label} RTD Wires`;
        } else if (!PHIDGET_THERMOCOUPLES.some((value) => value === params[`${role}_thermocouple_type`])) {
            return `${label} Thermocouple Type`;
        }
    }
    return null;
};

export const updatePhidgetParam = (
    params: Record<string, string>,
    key: string,
    value: string,
): Record<string, string> => {
    const updated = { ...params, [key]: value };
    if (key === 'bt_device_type' || key === 'et_device_type') {
        const role = key.startsWith('bt_') ? 'bt' : 'et';
        const channel = Number(updated[`channel_${role}`]);
        if (
            updated[`channel_${role}`] !== '' &&
            (!Number.isInteger(channel) || channel < 0 || channel > (isPhidgetSingleInput(value) ? 0 : 3))
        )
            updated[`channel_${role}`] = '0';
        if (isPhidgetUsb(value)) updated[`${role}_hub_port`] = '';
        if (value !== params[key] && (value === '1046' || params[key] === '1046')) {
            updated[`${role}_rtd_type`] = value === '1046' ? 'PT100_3850' : 'PT1000_3850';
            updated[`${role}_bridge_gain`] = updated[`${role}_bridge_type`] === 'wheatstone' ? '1' : '8';
        }
    }
    if (['bt_bridge_type', 'et_bridge_type', 'bt_rtd_type', 'et_rtd_type'].includes(key)) {
        const role = key.startsWith('bt_') ? 'bt' : 'et';
        if (updated[`${role}_device_type`] === '1046')
            updated[`${role}_bridge_gain`] =
                updated[`${role}_rtd_type`] === 'PT1000_3850' || updated[`${role}_bridge_type`] === 'wheatstone'
                    ? '1'
                    : '8';
    }
    return updated;
};
