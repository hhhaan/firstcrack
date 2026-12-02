import type { Machine } from '@entities/machine';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import { MachineConnectionDetails } from './MachineConnectionDetails';

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));

it('shows canonical Phidget identity in the summary and hides disabled ET and inapplicable probe settings', () => {
    const machine: Machine = {
        id: 'phidget',
        name: 'Probes',
        displayName: 'Phidget',
        roasterKey: 'phidget_tmp1200',
        brand: 'Phidget',
        models: ['TMP1200'],
        pid: null,
        protocol: 'phidget',
        capabilities: [],
        createdAt: '2026-11-09T00:00:00Z',
        connectionParams: {
            bt_device_type: 'TMP1200',
            bt_serial_number: 123,
            channel_bt: 0,
            bt_rtd_type: 'PT100_3850',
            bt_rtd_wire_setup: 3,
            bt_thermocouple_type: 'J',
            channel_et: null,
            et_device_type: '1048',
            et_serial_number: 456,
            et_hub_port: 2,
            et_thermocouple_type: 'T',
        },
    };
    const html = renderToStaticMarkup(createElement(MachineConnectionDetails, { machine }));
    const summary = html.split('<details')[0];
    expect(summary).toContain('BT Model');
    expect(summary).toContain('TMP1200');
    expect(summary).toContain('123');
    expect(html).toContain('BT RTD Type');
    expect(html).not.toContain('Thermocouple Type');
    expect(html).not.toContain('ET ');
    expect(html).not.toContain('456');
});

it.each([
    ['PT1000_3850', 'wheatstone', true],
    ['PT100_3850', 'wheatstone', false],
    ['PT1000_3850', 'divider', false],
] as const)('shows applicable 1046 %s %s details', (rtd, circuit, polarity) => {
    const machine: Machine = {
        id: 'bridge',
        name: 'Probes',
        displayName: 'Phidget',
        roasterKey: 'phidget_1046',
        brand: 'Phidget',
        models: ['1046'],
        protocol: 'phidget',
        capabilities: [],
        pid: null,
        createdAt: '2026-12-02T00:00:00Z',
        connectionParams: {
            bt_device_type: '1046',
            channel_bt: 0,
            bt_bridge_type: circuit,
            bt_bridge_gain: 1,
            bt_bridge_polarity: 'reversed',
            bt_data_interval: 256,
            bt_hub_port: 2,
            bt_rtd_type: rtd,
            bt_rtd_wire_setup: 4,
            bt_thermocouple_type: 'K',
            channel_et: 1,
            et_device_type: 'TMP1101',
            et_bridge_type: 'divider',
            et_bridge_gain: 8,
            et_bridge_polarity: 'reversed',
            et_data_interval: 256,
        },
    };
    const html = renderToStaticMarkup(createElement(MachineConnectionDetails, { machine }));
    expect(html).toContain('BT RTD Circuit');
    expect(html).toContain(circuit === 'wheatstone' ? 'Wheatstone bridge' : '1 kΩ voltage divider');
    expect(html).toContain('BT Bridge Gain');
    expect(html).toContain('BT Data Interval (ms)');
    expect(html).not.toContain('BT Thermocouple Type');
    expect(html).not.toContain('Hub Port');
    expect(html).toContain('BT RTD Type');
    expect(html).toContain(rtd);
    if (polarity) {
        expect(html).toContain('BT Bridge Polarity');
        expect(html).toContain('Reversed');
    } else {
        expect(html).not.toContain('BT Bridge Polarity');
    }
    expect(html).not.toContain('ET Bridge Polarity');
    expect(html).not.toContain('RTD Wires');
    expect(html).not.toContain('ET RTD Circuit');
    expect(html).not.toContain('ET Bridge Gain');
    expect(html).not.toContain('ET Data Interval');
});
