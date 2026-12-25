import type { MachineSnapshot } from '@entities/machine';
import type { RoastPhase } from '@features/active-roast/model/status';
import { i18n } from '@shared/i18n';
import { confirmDialog } from '@shared/ui/confirm-dialog/confirmDialog';

const roastDisconnectCopy = () => ({
    title: i18n.t('machines.disconnect'),
    message: i18n.t('machines.disconnectRoastingConfirm'),
    confirmLabel: i18n.t('machines.disconnect'),
    cancelLabel: i18n.t('common.cancel'),
});

export type RoastDisconnectSession = {
    phase: RoastPhase;
    machineSnapshot: Pick<MachineSnapshot, 'machine_id' | 'machine_roaster_key'> | null;
};

export type DisconnectMachineRef = {
    id: string;
    roasterKey: string;
};

/**
 * A roast is in progress only after Charge and before Drop (`phase === 'roasting'`).
 * Charge-wait is `preheating` / `standby`. `ended` is after Drop. Those disconnect immediately.
 */
const isActiveRoastPhase = (phase: RoastPhase): boolean => phase === 'roasting';

/**
 * Confirm when this disconnect would drop the machine the live roast is using.
 * Another machine (snapshot id, else roaster key) keeps the existing immediate disconnect.
 * No snapshot yet: the live sidecar connection is the roast.
 */
const isDisconnectingRoastingMachine = (session: RoastDisconnectSession, machine: DisconnectMachineRef): boolean => {
    if (!isActiveRoastPhase(session.phase)) return false;
    const snap = session.machineSnapshot;
    if (snap?.machine_id) return snap.machine_id === machine.id;
    if (snap?.machine_roaster_key) return snap.machine_roaster_key === machine.roasterKey;
    return true;
};

const confirmRoastDisconnect = (): Promise<boolean> => confirmDialog({ ...roastDisconnectCopy(), tone: 'danger' });

/**
 * @returns whether the connection was released. Cancel / dialog close returns false
 * and does not call `disconnect`. A `disconnect` that resolves false (sidecar still connected) returns false.
 */
export const disconnectMachineWithRoastGuard = async (args: {
    session: RoastDisconnectSession;
    machine: DisconnectMachineRef;
    disconnect: () => Promise<boolean | undefined>;
}): Promise<boolean> => {
    if (isDisconnectingRoastingMachine(args.session, args.machine)) {
        const ok = await confirmRoastDisconnect();
        if (!ok) return false;
    }
    return (await args.disconnect()) !== false;
};

/**
 * Connecting another machine makes the sidecar drop `held` first (connected, or still auto-reconnecting).
 * Asks the same as Disconnect when that drop would end the live roast's machine. Reconnecting the
 * held machine itself (recovery) and a sidecar holding nothing connect without asking.
 * @returns `connect`'s result, or null when cancelled (`connect` is not called).
 */
export const connectMachineWithRoastGuard = async <T>(args: {
    session: RoastDisconnectSession;
    held: DisconnectMachineRef | null;
    machine: DisconnectMachineRef;
    connect: () => Promise<T>;
}): Promise<T | null> => {
    const { held, machine } = args;
    const switching = held !== null && (held.id !== machine.id || held.roasterKey !== machine.roasterKey);
    if (switching && isDisconnectingRoastingMachine(args.session, held)) {
        const ok = await confirmRoastDisconnect();
        if (!ok) return null;
    }
    return args.connect();
};

/** False only when a live roast's machine would be dropped and the user cancels. */
export const confirmRoastMachineDrop = async (
    session: RoastDisconnectSession,
    machine: DisconnectMachineRef,
): Promise<boolean> => !isDisconnectingRoastingMachine(session, machine) || confirmRoastDisconnect();

/**
 * Removing asks once. A connected machine is disconnected first: once the row is gone the
 * page has no Disconnect button for it. A cancelled or failed disconnect keeps the machine.
 */
export const removeMachineWithDisconnect = async (args: {
    session: RoastDisconnectSession;
    machine: DisconnectMachineRef;
    connected: boolean;
    copy: { title: string; message: string; confirmLabel: string; cancelLabel: string };
    disconnect: () => Promise<boolean | undefined>;
    remove: (id: string) => void;
}): Promise<boolean> => {
    if (!(await confirmDialog({ ...args.copy, tone: 'danger' }))) return false;
    if (args.connected && !(await disconnectMachineWithRoastGuard(args))) return false;
    args.remove(args.machine.id);
    return true;
};
