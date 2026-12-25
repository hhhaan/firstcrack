import type { Machine, SidecarStatus, TemperatureReading } from '@entities/machine';
import { canConnectRoaster, isSimulatorMachine, useMachines } from '@entities/machine';
import { disconnectMachine } from '@features/machine-connection';
import { canAddMachine, planMaxMachines, useAccountPlan, useEffectivePlan } from '@shared/lib/features';
import { sidecar } from '@shared/lib/sidecar';
import { type Dispatch, type SetStateAction, useCallback, useMemo, useState } from 'react';
import { useShallow } from 'zustand/react/shallow';
import type { AddMachineFormArgs } from './types';

type Args = {
    sidecarStatus: SidecarStatus | null;
    setSidecarStatus: Dispatch<SetStateAction<SidecarStatus | null>>;
    setTemps: Dispatch<SetStateAction<TemperatureReading | null>>;
    modalOpen: boolean;
    setModalOpen: Dispatch<SetStateAction<boolean>>;
    /** Asked before an edit-save drops the connected machine; false keeps the connection. */
    confirmDisconnect?: (machine: Machine) => Promise<boolean>;
};

export const useMachinesPageState = ({
    sidecarStatus,
    setSidecarStatus,
    setTemps,
    modalOpen,
    setModalOpen,
    confirmDisconnect,
}: Args) => {
    const { addMachine, updateMachine, machines } = useMachines(
        useShallow((s) => ({ addMachine: s.addMachine, updateMachine: s.updateMachine, machines: s.machines })),
    );
    const plan = useEffectivePlan();
    const accountPlan = useAccountPlan();
    const [editingMachine, setEditingMachine] = useState<Machine | null>(null);
    const [limitBlocked, setLimitBlocked] = useState(false);

    const realMachineCount = useMemo(() => machines.filter((m) => !isSimulatorMachine(m.id)).length, [machines]);
    const maxMachines = planMaxMachines(plan);
    const allowAddMachine = canAddMachine(plan, realMachineCount);

    const isThisMachineConnected = useCallback(
        (m: Machine) =>
            Boolean(
                sidecarStatus?.connected && sidecarStatus.machine_id === m.id && sidecarStatus.roaster === m.roasterKey,
            ),
        [sidecarStatus?.connected, sidecarStatus?.roaster, sidecarStatus?.machine_id],
    );

    const handleAdd = useCallback<AddMachineFormArgs['onAdd']>(
        (roasterKey, def, params, meta) => {
            if (!canConnectRoaster(roasterKey, accountPlan)) return;
            if (!canAddMachine(plan, realMachineCount)) {
                setLimitBlocked(true);
                return;
            }
            const name = meta?.name?.trim() || def.display_name;
            const brand = meta?.brand?.trim() || def.brand;
            addMachine({
                id: meta?.id,
                name,
                roasterKey,
                displayName: name,
                brand,
                models: meta?.name?.trim() ? [name] : def.models,
                protocol: def.protocol,
                connectionParams: params,
                capabilities: def.capabilities,
                ...(meta?.loringModel ? { loringModel: meta.loringModel } : {}),
            });
        },
        [addMachine, accountPlan, plan, realMachineCount],
    );

    const handleEdit = useCallback(
        async (
            id: string,
            params: Record<string, unknown>,
            keepConnection = false,
            loringModel?: string,
        ): Promise<void> => {
            const machine = machines.find((m) => m.id === id);
            const wasConnected = machine ? isThisMachineConnected(machine) : false;
            updateMachine(id, { connectionParams: params, ...(loringModel ? { loringModel } : {}) });
            if (wasConnected && !keepConnection) {
                if (machine && confirmDisconnect && !(await confirmDisconnect(machine))) return;
                const { status } = await disconnectMachine();
                if (status) setSidecarStatus(status);
                setTemps(null);
            } else if (keepConnection) {
                const status = await sidecar.getStatus().catch(() => null);
                if (status) setSidecarStatus(status);
            }
        },
        [machines, isThisMachineConnected, updateMachine, setSidecarStatus, setTemps, confirmDisconnect],
    );

    const openAddModal = useCallback(() => {
        if (!canAddMachine(plan, realMachineCount)) {
            setLimitBlocked(true);
            return;
        }
        setLimitBlocked(false);
        setEditingMachine(null);
        setModalOpen(true);
    }, [plan, realMachineCount, setModalOpen]);

    const dismissLimitBlocked = useCallback(() => setLimitBlocked(false), []);

    const openEditModal = useCallback(
        (machine: Machine) => {
            setEditingMachine(machine);
            setModalOpen(true);
        },
        [setModalOpen],
    );

    const closeModal = useCallback(() => {
        setModalOpen(false);
        setEditingMachine(null);
    }, [setModalOpen]);

    return {
        modalOpen,
        editingMachine,
        openAddModal,
        openEditModal,
        closeModal,
        handleAdd,
        handleEdit,
        isThisMachineConnected,
        allowAddMachine,
        maxMachines,
        realMachineCount,
        limitBlocked,
        dismissLimitBlocked,
    };
};
