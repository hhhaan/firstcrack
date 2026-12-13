// @vitest-environment jsdom
import type { SidecarStatus } from '@entities/machine';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import { Machines } from './Machines';

const state = vi.hoisted(() => ({ status: null as SidecarStatus | null, connecting: false }));
const machines = vi.hoisted(() => [
    { id: 'one', roasterKey: 'same-model', name: 'One', displayName: 'Model', protocol: 'modbus', brand: 'Brand' },
    { id: 'two', roasterKey: 'same-model', name: 'Two', displayName: 'Model', protocol: 'modbus', brand: 'Brand' },
]);

vi.mock('@entities/machine', () => ({
    useMachines: (select: (value: unknown) => unknown) => select({ removeMachine: vi.fn() }),
    useVisibleMachines: () => machines,
    isSimulatorMachine: () => false,
}));
vi.mock('@features/active-roast', () => ({
    useRoastSettings: () => ({ temperatureUnit: 'C' }),
    formatTemp: () => '—',
}));
vi.mock('@features/machine-connection', () => ({
    useMachineSidecarConnection: () => ({ sidecarStatus: state.status, connecting: state.connecting }),
}));
vi.mock('@widgets/add-machine-modal/model/useMachinesPageState', () => ({
    useMachinesPageState: () => ({
        allowAddMachine: true,
        isThisMachineConnected: (machine: (typeof machines)[number]) =>
            state.status?.connected &&
            state.status.machine_id === machine.id &&
            state.status.roaster === machine.roasterKey,
    }),
}));
vi.mock('@widgets/add-machine-modal/ui/AddMachineModal', () => ({ AddMachineModal: () => null }));
vi.mock('./ui/MachineConnectionDetails', () => ({ MachineConnectionDetails: () => null }));
vi.mock('./ui/MachineExtraReadings', () => ({ MachineExtraReadings: () => null }));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

afterEach(() => {
    state.status = null;
    state.connecting = false;
});

it.each([
    ['idle', null, false, 'machines.notConnected', 'text-secondary', false],
    ['connected', { connected: true }, false, 'common.live', 'text-success', true],
    ['reconnecting', { connected: false, reconnecting: true }, false, 'machines.connectionLost', 'text-danger', true],
    [
        'reconnecting with session held',
        { connected: true, reconnecting: true },
        false,
        'machines.connectionLost',
        'text-danger',
        true,
    ],
    [
        'failed initial connection',
        { connected: false, error: 'failed' },
        false,
        'machines.notConnected',
        'text-secondary',
        false,
    ],
    ['switching', { connected: false, reconnecting: true }, true, 'machines.notConnected', 'text-secondary', false],
    [
        'released',
        { connected: false, machine_id: null, reconnecting: false },
        false,
        'machines.notConnected',
        'text-secondary',
        false,
    ],
] as const)(
    'shows %s accurately without marking the other machine as lost',
    (_name, status, connecting, label, color, hasIcon) => {
        state.status = status ? ({ machine_id: 'one', roaster: 'same-model', ...status } as SidecarStatus) : null;
        state.connecting = connecting;
        const host = document.createElement('div');
        const root = createRoot(host);
        try {
            act(() => root.render(createElement(Machines)));
            const rows = host.querySelectorAll('[data-selected]');
            const badge = rows[0]?.querySelector('span.rounded-full');
            expect(badge?.textContent).toBe(label);
            expect(badge?.className).toContain(color);
            expect(Boolean(badge?.querySelector('svg[aria-hidden="true"]'))).toBe(hasIcon);
            expect(rows[1]?.textContent).toContain('machines.notConnected');
            expect(rows[1]?.textContent).not.toContain('machines.connectionLost');
        } finally {
            act(() => root.unmount());
        }
    },
);
