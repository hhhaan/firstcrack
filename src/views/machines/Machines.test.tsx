// @vitest-environment jsdom
import type { SidecarStatus } from '@entities/machine';
import { useRoastingStore } from '@features/active-roast/model/status';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import { Machines } from './Machines';

const state = vi.hoisted(() => ({ status: null as SidecarStatus | null, connecting: false }));
const { ask, connect } = vi.hoisted(() => ({ ask: vi.fn(), connect: vi.fn() }));
const machines = vi.hoisted(() => [
    {
        id: 'one',
        roasterKey: 'same-model',
        name: 'One',
        displayName: 'Model',
        protocol: 'modbus',
        brand: 'Brand',
        capabilities: [],
        connectionParams: {},
    },
    {
        id: 'two',
        roasterKey: 'same-model',
        name: 'Two',
        displayName: 'Model',
        protocol: 'modbus',
        brand: 'Brand',
        capabilities: [],
        connectionParams: {},
    },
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
    useMachineSidecarConnection: () => ({
        sidecarStatus: state.status,
        connecting: state.connecting,
        sidecarReady: true,
        handleConnect: connect,
    }),
}));
vi.mock('@shared/ui/confirm-dialog/confirmDialog', () => ({ confirmDialog: ask }));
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
    ask.mockReset();
    connect.mockReset();
    useRoastingStore.setState({ phase: 'idle', machineSnapshot: null });
});

it('selects named machine cards with Enter, Space and pointer clicks', () => {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);
    try {
        act(() => root.render(createElement(Machines)));
        const cards = host.querySelectorAll<HTMLElement>('[data-selected]');
        expect(cards[0].textContent).toContain('One');
        expect(cards[1].textContent).toContain('Two');
        expect(cards[0].textContent).toContain('Model');
        expect(cards[0].textContent).toContain('machines.notConnected');
        expect(cards[0].hasAttribute('aria-label')).toBe(false);
        expect([...cards].every((card) => card.tabIndex === 0 && card.getAttribute('role') === 'button')).toBe(true);
        cards[0].focus();
        expect(document.activeElement).toBe(cards[0]);
        for (const [index, key] of [
            [0, 'Enter'],
            [1, ' '],
        ] as const) {
            const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true });
            act(() => cards[index].dispatchEvent(event));
            expect(event.defaultPrevented).toBe(true);
            expect(cards[index].getAttribute('aria-pressed')).toBe('true');
            expect(cards[1 - index].getAttribute('aria-pressed')).toBe('false');
            expect(host.querySelector('h2')?.textContent).toBe(machines[index].name);
        }
        act(() => cards[0].click());
        expect(cards[0].getAttribute('aria-pressed')).toBe('true');
        act(() => cards[1].dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })));
        expect(cards[1].getAttribute('aria-pressed')).toBe('false');
    } finally {
        act(() => root.unmount());
        host.remove();
    }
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

it.each([
    ['connected to the roast machine, Connect another', { connected: true }, 1, true],
    ['reconnecting the roast machine, Connect another', { connected: false, reconnecting: true }, 1, true],
    ['reconnecting the roast machine, Connect it again', { connected: false, reconnecting: true }, 0, false],
    ['released, Connect the roast machine again', { connected: false, reconnecting: false }, 0, false],
] as const)('mid-roast %s', async (_name, status, row, asks) => {
    state.status = { machine_id: 'one', roaster: 'same-model', ...status } as SidecarStatus;
    useRoastingStore.setState({
        phase: 'roasting',
        machineSnapshot: { machine_id: 'one', machine_roaster_key: 'same-model' } as never,
    });
    ask.mockResolvedValue(false);
    const host = document.createElement('div');
    const root = createRoot(host);
    try {
        act(() => root.render(createElement(Machines)));
        const rows = host.querySelectorAll<HTMLElement>('[data-selected]');
        act(() => rows[row]?.click());
        const button = [...host.querySelectorAll('button')].find((b) => b.textContent?.includes('machines.connect'));
        expect(button).toBeDefined();
        await act(async () => button?.click());
        // Cancel sends nothing; no prompt connects straight away.
        expect(ask).toHaveBeenCalledTimes(asks ? 1 : 0);
        expect(connect).toHaveBeenCalledTimes(asks ? 0 : 1);
    } finally {
        act(() => root.unmount());
    }
});
