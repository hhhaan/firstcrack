// @vitest-environment jsdom

import { type Machine, type NetworkHost, ROASTER_REGISTRY } from '@entities/machine';
import { subscribeExplicitMachineDisconnect } from '@shared/lib/explicitMachineDisconnect';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useAddMachineForm } from './useAddMachineForm';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
const io = vi.hoisted(() => ({ scan: vi.fn(), connect: vi.fn(), disconnect: vi.fn(), temperatures: vi.fn() }));
vi.mock('@shared/lib/sidecar', () => ({
    sidecar: {
        getSerialPorts: async () => [],
        scanNetwork: io.scan,
        connect: io.connect,
        disconnect: io.disconnect,
        getTemperatures: io.temperatures,
    },
}));
vi.mock('@shared/lib/features', () => ({
    FEATURE: { customMachineControl: 'customMachineControl' },
    useFeature: () => true,
}));
vi.mock('@shared/lib/features/useAccountPlan', () => ({ useAccountPlan: () => 'enterprise' }));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));

describe('machine form status', () => {
    let root: Root;
    let form: ReturnType<typeof useAddMachineForm>;
    const onClose = vi.fn();
    const onAdd = vi.fn();
    const onEdit = vi.fn();
    let editing: Machine | null;
    function Harness() {
        form = useAddMachineForm({ open: true, onClose, onAdd, onEdit, editing });
        return null;
    }

    beforeEach(async () => {
        vi.resetAllMocks();
        editing = null;
        onEdit.mockResolvedValue(undefined);
        io.disconnect.mockResolvedValue({ connected: false });
        io.temperatures.mockResolvedValue({ bt: 180 });
        root = createRoot(document.createElement('div'));
        await act(async () => root.render(createElement(Harness)));
    });
    afterEach(() => act(() => root.unmount()));

    it('distinguishes no scan from an empty result and retains results while rescanning', async () => {
        expect(form.scannedNetworkOnce).toBe(false);
        expect(form.networkHosts).toEqual([]);
        let resolve!: (hosts: NetworkHost[]) => void;
        io.scan.mockReturnValue(
            new Promise<NetworkHost[]>((yes) => {
                resolve = yes;
            }),
        );
        act(() => form.scanNetworkHosts('s7'));
        expect(form.scanningNetwork).toBe(true);
        expect(form.scannedNetworkOnce).toBe(false);
        const hosts = [{ host: '192.0.2.10' }];
        await act(async () => resolve(hosts));
        expect(form.networkHosts).toEqual(hosts);
        expect(form.scannedNetworkOnce).toBe(true);
        expect(form.scanningNetwork).toBe(false);

        io.scan.mockReturnValue(
            new Promise<NetworkHost[]>((yes) => {
                resolve = yes;
            }),
        );
        act(() => form.scanNetworkHosts('s7'));
        expect(form.networkHosts).toEqual(hosts);
        expect(form.scanningNetwork).toBe(true);
        expect(form.scannedNetworkOnce).toBe(true);
        await act(async () => resolve([]));
        expect(form.networkHosts).toEqual([]);
        expect(form.scannedNetworkOnce).toBe(true);
        expect(form.scanningNetwork).toBe(false);

        io.scan.mockRejectedValue(new Error('Scan failed'));
        await act(async () => form.scanNetworkHosts('s7'));
        expect(form.networkHosts).toEqual([]);
        expect(form.scannedNetworkOnce).toBe(true);
        expect(form.scanningNetwork).toBe(false);
    });

    it('keeps connection feedback atomic and clears it when parameters change', async () => {
        act(() => form.selectRoaster('virtual'));
        let resolve!: (status: { connected: boolean; error?: string }) => void;
        io.connect.mockReturnValue(
            new Promise((yes) => {
                resolve = yes;
            }),
        );
        let pending!: Promise<void>;
        await act(async () => {
            pending = form.handleTestConnection();
        });
        expect(form.connectionTest).toEqual({ status: 'testing' });
        await act(async () => {
            resolve({ connected: true });
            await pending;
        });
        expect(form.connectionTest).toEqual({ status: 'success', message: 'addMachine.connectedWithBt' });

        act(() => form.setParam('host', '192.0.2.11'));
        expect(form.connectionTest).toEqual({ status: 'idle' });
        io.connect.mockResolvedValue({ connected: false, error: 'Denied' });
        await act(async () => form.handleTestConnection());
        expect(form.connectionTest).toEqual({ status: 'failed', message: 'Denied' });

        act(() => form.selectRoaster('virtual'));
        expect(form.connectionTest).toEqual({ status: 'idle' });
        io.connect.mockRejectedValue(new Error('Offline'));
        await act(async () => form.handleTestConnection());
        expect(form.connectionTest).toEqual({ status: 'failed', message: 'Offline' });
        expect(io.disconnect).toHaveBeenCalled();
    });

    it.each(['host', 'port', 'bt_register', 'model', 'close'])(
        'ignores a pending Loring connection after %s changes, and disconnects it',
        async (change) => {
            act(() => form.selectRoaster('loring_smart_roast'));
            let resolve!: (status: { connected: boolean }) => void;
            io.connect.mockReturnValueOnce(
                new Promise((done) => {
                    resolve = done;
                }),
            );
            let pending!: Promise<void>;
            await act(async () => {
                pending = form.handleTestConnection();
            });
            expect(form.testInFlight).toBe(true);
            if (change === 'model') act(() => form.selectLoringModel('S15'));
            else if (change === 'close') await act(async () => form.handleClose());
            else act(() => form.setParam(change, change === 'host' ? '10.0.0.12' : '503'));
            await act(async () => form.commit('add'));
            expect(onAdd).not.toHaveBeenCalled();
            await act(async () => {
                resolve({ connected: true });
                await pending;
            });
            expect(form.connectionTest.status).toBe('idle');
            expect(form.testInFlight).toBe(false);
            expect(io.disconnect).toHaveBeenCalledOnce();
        },
    );

    it('ignores stale BT readings and allows a fresh test only after cleanup', async () => {
        act(() => form.selectRoaster('loring_smart_roast'));
        io.connect.mockResolvedValue({ connected: true });
        let resolve!: (temps: { bt: number }) => void;
        io.temperatures.mockReturnValueOnce(
            new Promise((done) => {
                resolve = done;
            }),
        );
        let pending!: Promise<void>;
        await act(async () => {
            pending = form.handleTestConnection();
        });
        act(() => form.setParam('et_register', '775'));
        await act(async () => form.handleTestConnection());
        expect(io.connect).toHaveBeenCalledOnce();
        await act(async () => {
            resolve({ bt: 182 });
            await pending;
        });
        expect(form.connectionTest.status).toBe('idle');
        expect(io.disconnect).toHaveBeenCalledOnce();
        await act(async () => form.handleTestConnection());
        expect(form.connectionTest.status).toBe('success');
    });

    it.each(['close', 'add'])(
        'disconnects a successful Loring test on %s without retaining an unrequested connection',
        async (action) => {
            act(() => form.selectRoaster('loring_smart_roast'));
            io.connect.mockResolvedValue({ connected: true });
            await act(async () => form.handleTestConnection());
            await act(async () => (action === 'close' ? form.handleClose() : form.commit('add')));
            expect(io.disconnect).toHaveBeenCalledOnce();
            expect(onClose).toHaveBeenCalledOnce();
        },
    );

    it.each(['close', 'add', 'retest'])(
        'does not reset the live curve when %s confirms release of a test connection',
        async (action) => {
            const resetCurve = vi.fn();
            const unsubscribe = subscribeExplicitMachineDisconnect(resetCurve);
            try {
                act(() => form.selectRoaster('loring_smart_roast'));
                io.connect.mockResolvedValue({ connected: true });
                await act(async () => form.handleTestConnection());
                await act(async () => {
                    if (action === 'close') await form.handleClose();
                    else if (action === 'add') await form.commit('add');
                    else await form.handleTestConnection();
                });
                expect(io.disconnect).toHaveBeenCalledOnce();
                expect(resetCurve).not.toHaveBeenCalled();
            } finally {
                unsubscribe();
            }
        },
    );

    it.each(['close', 'add', 'retest'])(
        'relinquishes a completed test on %s even when disconnect has no status',
        async (action) => {
            act(() => form.selectRoaster('loring_smart_roast'));
            io.connect.mockResolvedValueOnce({ connected: true }).mockResolvedValue({ connected: false });
            await act(async () => form.handleTestConnection());
            expect(form.connectionTest.status).toBe('success');
            io.disconnect.mockRejectedValue(new Error('offline'));
            await act(async () => {
                if (action === 'close') await form.handleClose();
                else if (action === 'add') await form.commit('add');
                else await form.handleTestConnection();
            });
            expect(io.disconnect).toHaveBeenCalledOnce();
            if (action === 'retest') expect(form.connectionTest.status).toBe('failed');
            else expect(onClose).toHaveBeenCalledOnce();
            await act(async () => form.handleClose());
            expect(io.disconnect).toHaveBeenCalledOnce();
        },
    );

    it.each(['missing', 'connected'])(
        'retains cleanup ownership after a stale successful test with a %s disconnect reply',
        async (reply) => {
            act(() => form.selectRoaster('loring_smart_roast'));
            let finish!: (value: { connected: boolean }) => void;
            io.connect.mockReturnValueOnce(
                new Promise((resolve) => {
                    finish = resolve;
                }),
            );
            let pending!: Promise<void>;
            await act(async () => {
                pending = form.handleTestConnection();
            });
            act(() => form.setParam('host', '10.0.0.12'));
            if (reply === 'missing') io.disconnect.mockRejectedValueOnce(new Error('offline'));
            else io.disconnect.mockResolvedValueOnce({ connected: true });
            await act(async () => {
                finish({ connected: true });
                await pending;
            });
            expect(form.connectionTest.status).toBe('idle');
            expect(form.testInFlight).toBe(false);
            expect(io.disconnect).toHaveBeenCalledOnce();
            await act(async () => form.handleClose());
            expect(io.disconnect).toHaveBeenCalledTimes(2);
            expect(onClose).toHaveBeenCalledOnce();
        },
    );

    const savedLoring = (overrides: Partial<Machine> = {}): Machine => ({
        id: 'loring-1',
        name: 'Loring',
        roasterKey: 'loring_smart_roast',
        displayName: 'Loring Smart Roast',
        brand: 'Loring',
        models: ROASTER_REGISTRY.loring_smart_roast.models,
        protocol: 'modbus',
        connectionParams: { mode: 'tcp', host: '192.168.1.69', port: 502 },
        capabilities: ['heater'],
        createdAt: '2026-12-12T00:00:00Z',
        ...overrides,
    });

    it('starts Loring with no model or IP, and changes only the automatic host for each model', () => {
        act(() => form.selectRoaster('loring_smart_roast'));
        expect(form.loringModel).toBe('');
        expect(form.params).toMatchObject({ host: '', port: '502' });
        expect(form.canCommit).toBe(false);
        const initial = form.params;
        for (const model of ['S15', 'S35', 'S70', 'S7']) {
            act(() => form.selectLoringModel(model));
            expect(form.params).toEqual({ ...initial, host: model === 'S7' ? '192.168.1.69' : '192.168.1.199' });
            expect(form.selectedKey).toBe('loring_smart_roast');
        }
        expect(form.canCommit).toBe(true);
        act(() => form.selectLoringModel('S135'));
        expect(form.loringModel).toBe('S7');
    });

    it('preserves a custom IP across model choices, and resumes defaults after default or blank input', () => {
        act(() => form.selectRoaster('loring_smart_roast'));
        act(() => form.setParam('host', '10.0.0.12'));
        act(() => form.selectLoringModel('S15'));
        act(() => form.selectLoringModel('S7'));
        expect(form.params.host).toBe('10.0.0.12');
        expect(form.loringHostEdited).toBe(true);
        act(() => form.setParam('host', '192.168.1.69'));
        act(() => form.selectLoringModel('S35'));
        expect(form.params.host).toBe('192.168.1.199');
        act(() => form.setParam('host', ''));
        act(() => form.selectLoringModel('S7'));
        expect(form.params.host).toBe('192.168.1.69');
    });

    it('persists the chosen model as metadata, keeps it out of driver params, and restores it on edit', async () => {
        act(() => form.selectRoaster('loring_smart_roast'));
        act(() => form.selectLoringModel('S35'));
        io.connect.mockResolvedValue({ connected: true });
        await act(async () => form.handleTestConnection());
        expect(form.connectionTest.status).toBe('success');
        expect(io.connect.mock.calls[0][1]).not.toHaveProperty('loringModel');
        act(() => form.selectLoringModel('S15'));
        expect(form.connectionTest.status).toBe('idle');
        await act(async () => form.commit('add'));
        const [key, , params, meta] = onAdd.mock.calls[0];
        expect(key).toBe('loring_smart_roast');
        expect(meta.loringModel).toBe('S15');
        expect(params).not.toHaveProperty('loringModel');
        editing = savedLoring({ connectionParams: params, loringModel: meta.loringModel });
        await act(async () => root.render(createElement(Harness)));
        expect(form.loringModel).toBe('S15');
        act(() => form.selectLoringModel('S7'));
        expect(form.params.host).toBe('192.168.1.69');
        await act(async () => form.commit('save'));
        expect(onEdit).toHaveBeenCalledWith(editing.id, expect.objectContaining({ host: '192.168.1.69' }), false, 'S7');
    });

    it.each([
        { model: 'S7', host: '10.0.0.9' },
        { model: undefined, host: '192.168.1.199' },
        { model: undefined, host: '192.168.1.69' },
    ])('does not infer or overwrite an existing model/custom host: $model $host', async ({ model, host }) => {
        editing = savedLoring({ loringModel: model, connectionParams: { mode: 'tcp', host, port: 502 } });
        await act(async () => root.render(createElement(Harness)));
        expect(form.loringModel).toBe(model ?? '');
        act(() => form.selectLoringModel('S70'));
        expect(form.params.host).toBe(host);
    });

    it('retains the legacy Auto key and saved S135 metadata without assigning a new default', async () => {
        editing = savedLoring({
            roasterKey: 'loring_smart_roast_auto',
            loringModel: 'S135',
            connectionParams: { mode: 'tcp', host: '10.0.0.135', port: 502 },
        });
        await act(async () => root.render(createElement(Harness)));
        expect(form.isLoring).toBe(true);
        expect(form.selectedKey).toBe('loring_smart_roast_auto');
        expect(form.loringModel).toBe('S135');
        expect(form.params.host).toBe('10.0.0.135');
        io.connect.mockResolvedValue({ connected: true });
        await act(async () => form.handleTestConnection());
        expect(io.connect).toHaveBeenCalledWith(
            'loring_smart_roast_auto',
            expect.objectContaining({ host: '10.0.0.135' }),
            expect.any(String),
        );
        await act(async () => form.commit('save'));
        expect(onEdit).toHaveBeenCalledWith(editing.id, expect.objectContaining({ host: '10.0.0.135' }), false, 'S135');
    });
});
