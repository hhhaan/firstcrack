// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { ask } = vi.hoisted(() => ({ ask: vi.fn() }));

vi.mock('@shared/ui/confirm-dialog/confirmDialog', () => ({ confirmDialog: ask }));

import {
    type DisconnectMachineRef,
    disconnectMachineWithRoastGuard,
    ROAST_DISCONNECT_CANCEL,
    ROAST_DISCONNECT_MESSAGE,
    ROAST_DISCONNECT_OK,
    ROAST_DISCONNECT_TITLE,
    type RoastDisconnectSession,
} from './roastDisconnectConfirm';

const roastingMachine: DisconnectMachineRef = { id: 'm-roast', roasterKey: 'virtual' };
const otherMachine: DisconnectMachineRef = { id: 'm-other', roasterKey: 'probat' };

const roastingSession = (): RoastDisconnectSession => ({
    phase: 'roasting',
    machineSnapshot: { machine_id: roastingMachine.id, machine_roaster_key: roastingMachine.roasterKey },
});

describe('disconnectMachineWithRoastGuard', () => {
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
            title: ROAST_DISCONNECT_TITLE,
            message: ROAST_DISCONNECT_MESSAGE,
            confirmLabel: ROAST_DISCONNECT_OK,
            cancelLabel: ROAST_DISCONNECT_CANCEL,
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
