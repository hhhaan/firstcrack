// @vitest-environment jsdom
import { i18n } from '@shared/i18n';
import ko from '@shared/i18n/locales/ko.json';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const { ask } = vi.hoisted(() => ({ ask: vi.fn() }));

vi.mock('@shared/ui/confirm-dialog/confirmDialog', () => ({ confirmDialog: ask }));

import {
    connectMachineWithRoastGuard,
    type DisconnectMachineRef,
    disconnectMachineWithRoastGuard,
    type RoastDisconnectSession,
    removeMachineWithDisconnect,
} from './roastDisconnectConfirm';

const roastingMachine: DisconnectMachineRef = { id: 'm-roast', roasterKey: 'virtual' };
const otherMachine: DisconnectMachineRef = { id: 'm-other', roasterKey: 'probat' };

const roastingSession = (): RoastDisconnectSession => ({
    phase: 'roasting',
    machineSnapshot: { machine_id: roastingMachine.id, machine_roaster_key: roastingMachine.roasterKey },
});

describe('disconnectMachineWithRoastGuard', () => {
    beforeAll(async () => {
        await i18n.init({ lng: 'ko', resources: { ko: { translation: ko } } });
    });

    beforeEach(() => {
        ask.mockReset();
    });

    it('roasting + cancel keeps the connection', async () => {
        ask.mockResolvedValue(false);
        const disconnect = vi.fn();

        await expect(
            disconnectMachineWithRoastGuard({
                session: roastingSession(),
                machine: roastingMachine,
                disconnect,
            }),
        ).resolves.toBe(false);

        expect(disconnect).not.toHaveBeenCalled();
        expect(ask).toHaveBeenCalledWith({
            title: '연결 해제',
            message: '로스팅 중입니다. 정말로 연결을 해제하시겠습니까?',
            confirmLabel: '연결 해제',
            cancelLabel: '취소',
            tone: 'danger',
        });
    });

    it('roasting + confirm disconnects', async () => {
        ask.mockResolvedValue(true);
        const disconnect = vi.fn().mockResolvedValue(undefined);

        await expect(
            disconnectMachineWithRoastGuard({
                session: roastingSession(),
                machine: roastingMachine,
                disconnect,
            }),
        ).resolves.toBe(true);

        expect(disconnect).toHaveBeenCalledOnce();
    });

    it('treats closing the dialog as cancel', async () => {
        ask.mockResolvedValue(false);
        const disconnect = vi.fn();

        await expect(
            disconnectMachineWithRoastGuard({
                session: roastingSession(),
                machine: roastingMachine,
                disconnect,
            }),
        ).resolves.toBe(false);

        expect(disconnect).not.toHaveBeenCalled();
    });

    it('not roasting disconnects without a dialog', async () => {
        const disconnect = vi.fn().mockResolvedValue(undefined);

        for (const phase of ['idle', 'preheating', 'standby', 'ended'] as const) {
            disconnect.mockClear();
            ask.mockClear();
            await disconnectMachineWithRoastGuard({
                session: { phase, machineSnapshot: roastingSession().machineSnapshot },
                machine: roastingMachine,
                disconnect,
            });
            expect(ask).not.toHaveBeenCalled();
            expect(disconnect).toHaveBeenCalledOnce();
        }
    });

    it('matches the roast machine by roaster key when the snapshot has no id', async () => {
        ask.mockResolvedValue(false);
        const disconnect = vi.fn();
        const session: RoastDisconnectSession = {
            phase: 'roasting',
            machineSnapshot: { machine_id: null, machine_roaster_key: 'virtual' },
        };

        await disconnectMachineWithRoastGuard({
            session,
            machine: { id: 'local-only', roasterKey: 'virtual' },
            disconnect,
        });
        expect(ask).toHaveBeenCalledOnce();
        expect(disconnect).not.toHaveBeenCalled();

        ask.mockClear();
        await disconnectMachineWithRoastGuard({
            session,
            machine: { id: 'local-only', roasterKey: 'other' },
            disconnect,
        });
        expect(ask).not.toHaveBeenCalled();
        expect(disconnect).toHaveBeenCalledOnce();
    });

    it('confirms when a roast is in progress and no machine snapshot exists yet', async () => {
        ask.mockResolvedValue(false);
        const disconnect = vi.fn();

        await disconnectMachineWithRoastGuard({
            session: { phase: 'roasting', machineSnapshot: null },
            machine: roastingMachine,
            disconnect,
        });

        expect(ask).toHaveBeenCalledOnce();
        expect(disconnect).not.toHaveBeenCalled();
    });

    it('disconnecting a different machine skips the dialog during a roast', async () => {
        const disconnect = vi.fn().mockResolvedValue(undefined);

        await disconnectMachineWithRoastGuard({
            session: roastingSession(),
            machine: otherMachine,
            disconnect,
        });

        expect(ask).not.toHaveBeenCalled();
        expect(disconnect).toHaveBeenCalledOnce();
    });
});

describe('removeMachineWithDisconnect', () => {
    beforeEach(() => ask.mockReset());
    const copy = { title: 't', message: 'm', confirmLabel: 'ok', cancelLabel: 'no' };
    const run = (connected: boolean, disconnect = vi.fn().mockResolvedValue(true)) => {
        const remove = vi.fn();
        const done = removeMachineWithDisconnect({
            session: { phase: 'idle', machineSnapshot: null },
            machine: otherMachine,
            connected,
            copy,
            disconnect,
            remove,
        });
        return { done, remove, disconnect };
    };

    it('cancel keeps the machine and the connection', async () => {
        ask.mockResolvedValue(false);
        const { done, remove, disconnect } = run(true);
        expect(await done).toBe(false);
        expect(disconnect).not.toHaveBeenCalled();
        expect(remove).not.toHaveBeenCalled();
    });

    it('disconnects a connected machine before removing it', async () => {
        ask.mockResolvedValue(true);
        const order: string[] = [];
        const remove = vi.fn(() => order.push('remove'));
        await removeMachineWithDisconnect({
            session: { phase: 'idle', machineSnapshot: null },
            machine: otherMachine,
            connected: true,
            copy,
            disconnect: async () => {
                order.push('disconnect');
                return true;
            },
            remove,
        });
        expect(order).toEqual(['disconnect', 'remove']);
        expect(remove).toHaveBeenCalledWith(otherMachine.id);
    });

    it('keeps the machine when the sidecar stays connected', async () => {
        ask.mockResolvedValue(true);
        const { done, remove } = run(true, vi.fn().mockResolvedValue(false));
        expect(await done).toBe(false);
        expect(remove).not.toHaveBeenCalled();
    });

    it('removes a machine that is not connected without disconnecting', async () => {
        ask.mockResolvedValue(true);
        const { done, remove, disconnect } = run(false);
        expect(await done).toBe(true);
        expect(disconnect).not.toHaveBeenCalled();
        expect(remove).toHaveBeenCalledWith(otherMachine.id);
    });
});

describe('connectMachineWithRoastGuard', () => {
    beforeAll(async () => {
        await i18n.init({ lng: 'ko', resources: { ko: { translation: ko } } });
    });
    beforeEach(() => ask.mockReset());

    const run = (args: {
        session?: RoastDisconnectSession;
        held: DisconnectMachineRef | null;
        target: DisconnectMachineRef;
    }) => {
        const connect = vi.fn().mockResolvedValue('status');
        const done = connectMachineWithRoastGuard({
            session: args.session ?? roastingSession(),
            held: args.held,
            machine: args.target,
            connect,
        });
        return { done, connect };
    };

    it('roasting on A + connect B asks with the disconnect dialog; cancel sends nothing', async () => {
        ask.mockResolvedValue(false);
        const { done, connect } = run({ held: roastingMachine, target: otherMachine });
        expect(await done).toBeNull();
        expect(connect).not.toHaveBeenCalled();
        expect(ask).toHaveBeenCalledWith({
            title: '연결 해제',
            message: '로스팅 중입니다. 정말로 연결을 해제하시겠습니까?',
            confirmLabel: '연결 해제',
            cancelLabel: '취소',
            tone: 'danger',
        });
    });

    it('roasting on A + connect B connects after confirm', async () => {
        ask.mockResolvedValue(true);
        const { done, connect } = run({ held: roastingMachine, target: otherMachine });
        expect(await done).toBe('status');
        expect(ask).toHaveBeenCalledOnce();
        expect(connect).toHaveBeenCalledOnce();
    });

    it('reconnecting the roast machine itself does not ask', async () => {
        const { done, connect } = run({ held: roastingMachine, target: roastingMachine });
        expect(await done).toBe('status');
        expect(ask).not.toHaveBeenCalled();
        expect(connect).toHaveBeenCalledOnce();
    });

    it('sidecar holding nothing does not ask', async () => {
        const { done, connect } = run({ held: null, target: roastingMachine });
        expect(await done).toBe('status');
        expect(ask).not.toHaveBeenCalled();
        expect(connect).toHaveBeenCalledOnce();
    });

    it('not roasting switches without a dialog', async () => {
        for (const phase of ['idle', 'preheating', 'standby', 'ended'] as const) {
            ask.mockClear();
            const { done, connect } = run({
                session: { phase, machineSnapshot: roastingSession().machineSnapshot },
                held: roastingMachine,
                target: otherMachine,
            });
            expect(await done).toBe('status');
            expect(ask).not.toHaveBeenCalled();
            expect(connect).toHaveBeenCalledOnce();
        }
    });

    it('dropping a machine that is not the roast machine does not ask', async () => {
        const { done, connect } = run({
            held: { id: 'm-third', roasterKey: 'giesen' },
            target: otherMachine,
        });
        expect(await done).toBe('status');
        expect(ask).not.toHaveBeenCalled();
        expect(connect).toHaveBeenCalledOnce();
    });
});
