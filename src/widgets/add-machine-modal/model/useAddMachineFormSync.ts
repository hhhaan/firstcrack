import type { Machine, SerialPort } from '@entities/machine';
import {
    buildProtocolRoasterDef,
    initRoasterFormParams,
    isCustomConnectKey,
    isLoringRoasterKey,
    LORING_MODEL_HOSTS,
    ROASTER_REGISTRY,
} from '@entities/machine';
import { sidecar } from '@shared/lib/sidecar';
import type { Dispatch, SetStateAction } from 'react';
import { useEffect } from 'react';
import type { ConnectionTest, MachineModalTab } from './types';

type Args = {
    open: boolean;
    editing: Machine | null | undefined;
    editingId: string | undefined;
    selectedKey: string;
    isCustom: boolean;
    customProtocol: string;
    setError: (v: string) => void;
    setConnectionTest: (value: ConnectionTest) => void;
    testConnectedRef: { current: boolean };
    testRevisionRef: { current: number };
    setSerialPorts: Dispatch<SetStateAction<SerialPort[] | null>>;
    setTab: (v: MachineModalTab) => void;
    setSelectedKey: (v: string) => void;
    setParams: Dispatch<SetStateAction<Record<string, string>>>;
    setLoringModel: (model: string) => void;
    setLoringHostEdited: (edited: boolean) => void;
    setCustomName: (v: string) => void;
    setCustomBrand: (v: string) => void;
    setCustomProtocol: (v: string) => void;
};

/** Reset form + load serial ports when modal opens / selection changes. */
export const useAddMachineFormSync = ({
    open,
    editing,
    editingId,
    selectedKey,
    isCustom,
    customProtocol,
    setError,
    setConnectionTest,
    testConnectedRef,
    testRevisionRef,
    setSerialPorts,
    setTab,
    setSelectedKey,
    setParams,
    setLoringModel,
    setLoringHostEdited,
    setCustomName,
    setCustomBrand,
    setCustomProtocol,
}: Args) => {
    useEffect(() => {
        if (!open) return;
        setError('');
        testRevisionRef.current += 1;
        setConnectionTest({ status: 'idle' });
        testConnectedRef.current = false;
        void sidecar
            .getSerialPorts()
            .catch(() => [])
            .then((ports) => setSerialPorts(ports as SerialPort[]));
        return () => {
            testRevisionRef.current += 1;
        };
    }, [open, setError, setConnectionTest, testConnectedRef, testRevisionRef, setSerialPorts]);

    useEffect(() => {
        if (!open) return;
        if (editingId && editing) {
            const model = isLoringRoasterKey(editing.roasterKey) ? (editing.loringModel ?? '') : '';
            setLoringModel(model);
            setLoringHostEdited(
                !model || !LORING_MODEL_HOSTS[model] || editing.connectionParams.host !== LORING_MODEL_HOSTS[model],
            );
            setTab('supported');
            setSelectedKey(editing.roasterKey);
            setCustomName(editing.name);
            setCustomBrand(editing.brand === 'Custom' ? '' : editing.brand);
            setCustomProtocol(editing.protocol);
            const includeAddressMap = isCustomConnectKey(editing.roasterKey);
            const def = includeAddressMap
                ? buildProtocolRoasterDef(editing.protocol)
                : ROASTER_REGISTRY[editing.roasterKey];
            if (def) setParams(initRoasterFormParams(def, editing.connectionParams, { includeAddressMap }));
            return;
        }
        setLoringModel('');
        setLoringHostEdited(false);
        setTab('supported');
        setSelectedKey('');
        setParams({});
        setCustomName('');
        setCustomBrand('');
        setCustomProtocol('');
    }, [
        open,
        editingId,
        editing,
        setTab,
        setSelectedKey,
        setParams,
        setLoringModel,
        setLoringHostEdited,
        setCustomName,
        setCustomBrand,
        setCustomProtocol,
    ]);

    useEffect(() => {
        if (!open || editingId || !selectedKey || isCustom) return;
        const def = ROASTER_REGISTRY[selectedKey];
        if (def) {
            const loring = isLoringRoasterKey(selectedKey);
            // No preset model: a wrong guess dials an empty IP (Kaunas S7 default, 2026-12-14).
            setLoringModel('');
            setLoringHostEdited(false);
            setParams({ ...initRoasterFormParams(def), ...(loring ? { host: '' } : {}) });
        }
    }, [open, editingId, selectedKey, isCustom, setParams, setLoringModel, setLoringHostEdited]);

    useEffect(() => {
        if (!open || editingId || !isCustom || !customProtocol) return;
        const def = buildProtocolRoasterDef(customProtocol);
        setParams(initRoasterFormParams(def, undefined, { includeAddressMap: true }));
    }, [open, editingId, isCustom, customProtocol, setParams]);
};
