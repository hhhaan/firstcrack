// @vitest-environment jsdom

import { ROASTER_REGISTRY, type SidecarStatus, useMachines } from '@entities/machine';
import { sidecar } from '@shared/lib/sidecar';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { useMachinesPageState } from './useMachinesPageState';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
vi.mock('@shared/lib/features', () => ({
    canAddMachine: () => true,
    planMaxMachines: () => Infinity,
    useAccountPlan: () => 'enterprise',
    useEffectivePlan: () => 'enterprise',
}));

it('stores and updates Loring model metadata separately from connection parameters', async () => {
    const previous = useMachines.getState().machines;
    useMachines.setState({ machines: [] });
    const root = createRoot(document.createElement('div'));
    let page!: ReturnType<typeof useMachinesPageState>;
    const Harness = () => {
        page = useMachinesPageState({
            sidecarStatus: null,
            setSidecarStatus: vi.fn(),
            setTemps: vi.fn(),
            modalOpen: true,
            setModalOpen: vi.fn(),
        });
        return null;
    };
    try {
        await act(async () => root.render(createElement(Harness)));
        act(() =>
            page.handleAdd(
                'loring_smart_roast',
                ROASTER_REGISTRY.loring_smart_roast,
                { host: '192.168.1.69', port: 502 },
                { id: 'loring-test', loringModel: 'S7' },
            ),
        );
        expect(useMachines.getState().machines[0]).toMatchObject({
            loringModel: 'S7',
            connectionParams: { host: '192.168.1.69', port: 502 },
        });
        await act(async () => page.handleEdit('loring-test', { host: '192.168.1.199', port: 502 }, false, 'S15'));
        const saved = useMachines.getState().machines[0];
        expect(saved.loringModel).toBe('S15');
        expect(saved.connectionParams).toEqual({ host: '192.168.1.199', port: 502 });
        act(() => page.openEditModal(saved));
        expect(page.editingMachine?.loringModel).toBe('S15');
    } finally {
        await act(async () => root.unmount());
        useMachines.setState({ machines: previous });
    }
});

it.each(['failed', 'connected'])(
    'saves an edited connected machine and clears its temperatures after a %s disconnect',
    async (reply) => {
        const previous = useMachines.getState().machines;
        useMachines.setState({ machines: [] });
        const root = createRoot(document.createElement('div'));
        const setSidecarStatus = vi.fn();
        const setTemps = vi.fn();
        const connected = {
            connected: true,
            machine_id: 'loring-test',
            roaster: 'loring_smart_roast',
        } as SidecarStatus;
        const disconnect = vi.spyOn(sidecar, 'disconnect');
        if (reply === 'failed') disconnect.mockRejectedValueOnce(new Error('offline'));
        else disconnect.mockResolvedValueOnce(connected);
        let page!: ReturnType<typeof useMachinesPageState>;
        const Harness = () => {
            page = useMachinesPageState({
                sidecarStatus: connected,
                setSidecarStatus,
                setTemps,
                modalOpen: true,
                setModalOpen: vi.fn(),
            });
            return null;
        };
        try {
            await act(async () => root.render(createElement(Harness)));
            act(() =>
                page.handleAdd(
                    'loring_smart_roast',
                    ROASTER_REGISTRY.loring_smart_roast,
                    { host: 'old' },
                    { id: 'loring-test' },
                ),
            );
            await act(async () => page.handleEdit('loring-test', { host: 'new' }));
            expect(useMachines.getState().machines[0].connectionParams).toEqual({ host: 'new' });
            expect(disconnect).toHaveBeenCalledOnce();
            expect(setTemps).toHaveBeenCalledExactlyOnceWith(null);
            if (reply === 'failed') expect(setSidecarStatus).not.toHaveBeenCalled();
            else expect(setSidecarStatus).toHaveBeenCalledExactlyOnceWith(connected);
        } finally {
            await act(async () => root.unmount());
            useMachines.setState({ machines: previous });
            disconnect.mockRestore();
        }
    },
);

it('asks before the edit-save disconnect and keeps the connection on cancel', async () => {
    const previous = useMachines.getState().machines;
    useMachines.setState({ machines: [] });
    const root = createRoot(document.createElement('div'));
    const setSidecarStatus = vi.fn();
    const setTemps = vi.fn();
    const connected = { connected: true, machine_id: 'loring-test', roaster: 'loring_smart_roast' } as SidecarStatus;
    const disconnect = vi.spyOn(sidecar, 'disconnect');
    const confirmDisconnect = vi.fn().mockResolvedValue(false);
    let page!: ReturnType<typeof useMachinesPageState>;
    const Harness = () => {
        page = useMachinesPageState({
            sidecarStatus: connected,
            setSidecarStatus,
            setTemps,
            modalOpen: true,
            setModalOpen: vi.fn(),
            confirmDisconnect,
        });
        return null;
    };
    try {
        await act(async () => root.render(createElement(Harness)));
        act(() =>
            page.handleAdd(
                'loring_smart_roast',
                ROASTER_REGISTRY.loring_smart_roast,
                { host: 'old' },
                { id: 'loring-test' },
            ),
        );
        await act(async () => page.handleEdit('loring-test', { host: 'new' }));
        expect(confirmDisconnect).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ id: 'loring-test' }));
        expect(useMachines.getState().machines[0].connectionParams).toEqual({ host: 'new' });
        expect(disconnect).not.toHaveBeenCalled();
        expect(setTemps).not.toHaveBeenCalled();
        expect(setSidecarStatus).not.toHaveBeenCalled();
    } finally {
        await act(async () => root.unmount());
        useMachines.setState({ machines: previous });
        disconnect.mockRestore();
    }
});
