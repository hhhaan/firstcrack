import type { NetworkHost, RoasterDef, SerialPort } from '@entities/machine';
import {
    addressFormFieldsForProtocol,
    buildProtocolRoasterDef,
    isCustomConnectKey,
    isLoringRoasterKey,
    LORING_MODEL_HOSTS,
    networkScanProtocol,
    PROTOCOLS_WITH_ADDRESS_MAP,
    ROASTER_REGISTRY,
    resolveCustomConnectKey,
    supportedAddressFieldsForProtocol,
    updatePhidgetParam,
    writeMapFormFlags,
} from '@entities/machine';
import {
    noteUserMachineDisconnect,
    settleUserMachineDisconnect,
} from '@features/machine-connection/lib/machineLinkNotice';
import { FEATURE, useFeature } from '@shared/lib/features';
import { sidecar } from '@shared/lib/sidecar';
import { useCallback, useMemo, useRef, useState } from 'react';
import type { AddMachineFormArgs, ConnectionTest, MachineModalTab } from './types';
import { useAddMachineFormSync } from './useAddMachineFormSync';
import { useMachineFormActions } from './useMachineFormActions';

export type { CommitAction, MachineModalTab } from './types';

export const useAddMachineForm = ({ open, onClose, onAdd, editing, onEdit }: AddMachineFormArgs) => {
    const isEdit = !!editing;
    const editingId = editing?.id;
    const [tab, setTab] = useState<MachineModalTab>('supported');
    const [selectedKey, setSelectedKey] = useState('');
    const [params, setParams] = useState<Record<string, string>>({});
    const [loringModel, setLoringModel] = useState('');
    const [loringHostEdited, setLoringHostEdited] = useState(false);
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState('');
    const [customName, setCustomName] = useState('');
    const [customBrand, setCustomBrand] = useState('');
    const [customProtocol, setCustomProtocol] = useState('');
    const [connectionTest, setConnectionTest] = useState<ConnectionTest>({ status: 'idle' });
    const testConnectedRef = useRef(false);
    const testRevisionRef = useRef(0);
    const resetConnectionTest = useCallback(() => {
        testRevisionRef.current += 1;
        setConnectionTest({ status: 'idle' });
    }, []);
    const [serialPorts, setSerialPorts] = useState<SerialPort[] | null>(null);
    const [networkHosts, setNetworkHosts] = useState<NetworkHost[] | null>(null);
    const [scanningNetwork, setScanningNetwork] = useState(false);

    /** Re-fetch serial ports on demand (USB plugged in while the modal is open). */
    const refreshSerialPorts = useCallback(() => {
        void sidecar
            .getSerialPorts()
            .catch(() => [])
            .then((ports) => setSerialPorts(ports as SerialPort[]));
    }, []);

    const scanNetworkHosts = useCallback((protocol: string) => {
        const scanKey = networkScanProtocol(protocol);
        if (!scanKey) return;
        setScanningNetwork(true);
        void sidecar
            .scanNetwork(scanKey)
            .catch(() => [])
            .then(setNetworkHosts)
            .finally(() => setScanningNetwork(false));
    }, []);

    const editingIsCustom = isEdit && !!editing && isCustomConnectKey(editing.roasterKey);
    const isCustom = (!isEdit && tab === 'custom') || editingIsCustom;

    useAddMachineFormSync({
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
    });

    const switchTab = (next: MachineModalTab) => {
        if (next === tab) return;
        setTab(next);
        setError('');
        resetConnectionTest();
        setParams({});
        if (next === 'supported') {
            setSelectedKey('');
            setCustomName('');
            setCustomBrand('');
            setCustomProtocol('');
        } else {
            setSelectedKey('');
        }
    };

    const selectedDef: RoasterDef | null = useMemo(() => {
        if (isCustom) {
            if (editingIsCustom && editing) return buildProtocolRoasterDef(editing.protocol);
            if (!customProtocol) return null;
            return buildProtocolRoasterDef(customProtocol);
        }
        return selectedKey ? (ROASTER_REGISTRY[selectedKey] ?? null) : null;
    }, [isCustom, editingIsCustom, editing, customProtocol, selectedKey]);

    const protocolForAddress = selectedDef?.protocol ?? '';
    const showAddressMap = isCustom && PROTOCOLS_WITH_ADDRESS_MAP.has(protocolForAddress);
    const addressFields = isCustom
        ? addressFormFieldsForProtocol(protocolForAddress)
        : supportedAddressFieldsForProtocol(protocolForAddress);
    const canConfigureControl = useFeature(FEATURE.customMachineControl);
    const { showWriteMap, includeWriteMap } = writeMapFormFlags({
        isCustom,
        protocol: protocolForAddress,
        canConfigureControl,
    });

    const connectKey = isCustom
        ? editingIsCustom && editing
            ? editing.roasterKey
            : (resolveCustomConnectKey(customProtocol) ?? '')
        : selectedKey;

    const handleClose = useCallback(async () => {
        resetConnectionTest();
        if (testConnectedRef.current) {
            noteUserMachineDisconnect();
            const status = await sidecar.disconnect().catch(() => null);
            settleUserMachineDisconnect(status?.connected === false);
            testConnectedRef.current = false;
        }
        onClose();
    }, [onClose, resetConnectionTest]);

    const canCommit = isCustom
        ? Boolean((isEdit || customName.trim()) && (editingIsCustom || customProtocol) && connectKey && selectedDef)
        : Boolean(selectedKey && selectedDef);

    const isLoring = !isCustom && isLoringRoasterKey(selectedKey);

    const setParam = useCallback(
        (key: string, value: string) => {
            if (isLoring && key === 'host') {
                setLoringHostEdited(Boolean(value.trim()) && value !== LORING_MODEL_HOSTS[loringModel]);
            }
            setParams((p) =>
                selectedDef?.protocol === 'phidget' ? updatePhidgetParam(p, key, value) : { ...p, [key]: value },
            );
            resetConnectionTest();
        },
        [selectedDef?.protocol, isLoring, loringModel, resetConnectionTest],
    );

    const selectLoringModel = (model: string) => {
        if (!isLoring || !Object.keys(LORING_MODEL_HOSTS).includes(model) || model === loringModel) return;
        setLoringModel(model);
        if (!loringHostEdited) setParams((previous) => ({ ...previous, host: LORING_MODEL_HOSTS[model] }));
        resetConnectionTest();
        setError('');
    };

    const selectRoaster = useCallback(
        (key: string) => {
            setSelectedKey(key);
            resetConnectionTest();
            setError('');
        },
        [resetConnectionTest],
    );

    const selectCustomProtocol = useCallback(
        (protocol: string) => {
            setCustomProtocol(protocol);
            resetConnectionTest();
            setError('');
        },
        [resetConnectionTest],
    );

    const { commit, handleTestConnection, successActions, testInFlight } = useMachineFormActions({
        isEdit,
        isCustom,
        selectedDef,
        connectKey,
        customName,
        customBrand,
        params,
        loringModel: isLoring ? loringModel : undefined,
        showAddressMap,
        includeWriteMap,
        editing,
        onEdit,
        onAdd,
        onClose,
        testConnectedRef,
        testRevisionRef,
        setSaving,
        setError,
        setConnectionTest,
    });

    return {
        isEdit,
        tab,
        switchTab,
        selectedKey,
        selectRoaster,
        params,
        setParam,
        isLoring,
        loringModel,
        loringHostEdited,
        selectLoringModel,
        saving,
        error,
        customName,
        setCustomName,
        customBrand,
        setCustomBrand,
        customProtocol,
        selectCustomProtocol,
        connectionTest,
        testInFlight,
        serialPorts,
        refreshSerialPorts,
        networkHosts: networkHosts ?? [],
        scanningNetwork,
        scannedNetworkOnce: networkHosts !== null,
        scanNetworkHosts,
        isCustom,
        selectedDef,
        showAddressMap,
        addressFields,
        showWriteMap,
        canCommit,
        handleClose,
        commit,
        handleTestConnection,
        successActions,
    };
};
