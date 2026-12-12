import type { RoasterDef } from '@entities/machine';
import { isLoringRoasterKey, roasterLock, roasterLockMessageKey } from '@entities/machine';
import {
    beginMachineConnectAttempt,
    endMachineConnectAttempt,
    noteUserMachineDisconnect,
    settleUserMachineDisconnect,
} from '@features/machine-connection/lib/machineLinkNotice';
import { useAccountPlan } from '@shared/lib/features/useAccountPlan';
import { logger } from '@shared/lib/logger';
import { sidecar } from '@shared/lib/sidecar';
import { sidecarErrorText } from '@shared/lib/sidecarErrorText';
import { useToastStore } from '@shared/store/toast';
import { useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { assembleConnectionParams } from './assembleConnectionParams';
import type { AddMachineFormArgs, CommitAction, ConnectionTest, SuccessActions } from './types';

type Args = {
    isEdit: boolean;
    isCustom: boolean;
    selectedDef: RoasterDef | null;
    connectKey: string;
    customName: string;
    customBrand: string;
    params: Record<string, string>;
    loringModel?: string;
    showAddressMap: boolean;
    includeWriteMap: boolean;
    editing: AddMachineFormArgs['editing'];
    onEdit?: AddMachineFormArgs['onEdit'];
    onAdd: AddMachineFormArgs['onAdd'];
    onClose: AddMachineFormArgs['onClose'];
    testConnectedRef: { current: boolean };
    testRevisionRef?: { current: number };
    setSaving: (v: boolean) => void;
    setError: (v: string) => void;
    setConnectionTest: (value: ConnectionTest) => void;
};

export const useMachineFormActions = ({
    isEdit,
    isCustom,
    selectedDef,
    connectKey,
    customName,
    customBrand,
    params,
    loringModel,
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
}: Args) => {
    const { t } = useTranslation();
    const accountPlan = useAccountPlan();
    const [machineId, setMachineId] = useState(() => editing?.id ?? crypto.randomUUID());
    const fallbackRevision = useRef(0);
    const revision = testRevisionRef ?? fallbackRevision;
    const testingRef = useRef(false);
    const [testInFlight, setTestInFlight] = useState(false);

    const commit = async (action: CommitAction) => {
        if (testingRef.current) return;
        if (!selectedDef || !connectKey) return;
        if (isCustom && !isEdit && !customName.trim()) {
            setError(t('addMachine.fieldRequired', { field: t('addMachine.customName') }));
            return;
        }
        if (isCustom && !connectKey) {
            setError(t('addMachine.fieldRequired', { field: t('addMachine.protocol') }));
            return;
        }

        const assembled = assembleConnectionParams(
            selectedDef,
            params,
            showAddressMap,
            includeWriteMap,
            editing?.protocol === selectedDef.protocol ? editing.connectionParams : undefined,
        );
        if (!assembled.ok) {
            setError(
                assembled.invalid
                    ? t('addMachine.invalidAddress', { field: assembled.invalid })
                    : t('addMachine.fieldRequired', { field: assembled.missing }),
            );
            return;
        }

        const keepTest = action === 'addAndConnect' || action === 'saveAndConnect';
        const isSave = action === 'save' || action === 'saveAndConnect';
        if (isSave && (!editing || !onEdit)) return;

        setSaving(true);
        setError('');
        try {
            if (!keepTest && testConnectedRef.current) {
                noteUserMachineDisconnect();
                const status = await sidecar.disconnect().catch(() => null);
                settleUserMachineDisconnect(status?.connected === false);
                testConnectedRef.current = false;
            }
            if (isSave) {
                // biome-ignore lint/style/noNonNullAssertion: error already checked above
                await onEdit!(editing!.id, assembled.typed, keepTest, loringModel || undefined);
            } else {
                onAdd(connectKey, selectedDef, assembled.typed, {
                    id: machineId,
                    ...(loringModel ? { loringModel } : {}),
                    ...(isCustom ? { name: customName.trim(), brand: customBrand.trim() || 'Custom' } : {}),
                });
                if (action === 'addAndConnect') testConnectedRef.current = false;
                setMachineId(crypto.randomUUID());
            }
            if (isLoringRoasterKey(connectKey) && keepTest) testConnectedRef.current = false;
            if (!keepTest || isLoringRoasterKey(connectKey)) onClose();
        } catch (err) {
            logger.capture(err, { scope: 'machineForm.commit' });
            useToastStore.getState().show(t(isEdit ? 'addMachine.failedToSave' : 'addMachine.failedToAdd'));
        } finally {
            setSaving(false);
        }
    };

    const handleTestConnection = async () => {
        if (testingRef.current || !connectKey || !selectedDef) return;
        if (isCustom && !connectKey) {
            setError(t('addMachine.fieldRequired', { field: t('addMachine.protocol') }));
            return;
        }

        const assembled = assembleConnectionParams(
            selectedDef,
            params,
            showAddressMap,
            includeWriteMap,
            editing?.protocol === selectedDef.protocol ? editing.connectionParams : undefined,
        );
        if (!assembled.ok) {
            setError(
                assembled.invalid
                    ? t('addMachine.invalidAddress', { field: assembled.invalid })
                    : t('addMachine.fieldRequired', { field: assembled.missing }),
            );
            return;
        }

        const lock = roasterLock(connectKey, accountPlan);
        if (lock) {
            setConnectionTest({ status: 'failed', message: t(roasterLockMessageKey(lock)) });
            return;
        }

        setConnectionTest({ status: 'testing' });
        setError('');
        const testRevision = revision.current;
        const isCurrent = () => revision.current === testRevision;
        testingRef.current = true;
        setTestInFlight(true);

        let connected = false;
        beginMachineConnectAttempt();
        try {
            if (testConnectedRef.current) {
                noteUserMachineDisconnect();
                const status = await sidecar.disconnect().catch(() => null);
                settleUserMachineDisconnect(status?.connected === false);
                testConnectedRef.current = false;
            }
            if (!isCurrent()) return;
            const status = await sidecar.connect(connectKey, assembled.typed, machineId);
            connected = status.connected;
            if (!isCurrent()) return;
            if (status.connected) {
                const temps = await sidecar.getTemperatures().catch(() => null);
                if (!isCurrent()) return;
                const isPhidget = selectedDef.protocol === 'phidget';
                const validBt =
                    typeof temps?.bt === 'number' &&
                    Number.isFinite(temps.bt) &&
                    (!isPhidget || (temps.bt > 0 && temps.bt < 400));
                const validEt =
                    !isPhidget ||
                    assembled.typed.channel_et == null ||
                    (typeof temps?.et === 'number' &&
                        Number.isFinite(temps.et) &&
                        temps.et >= 0 &&
                        (temps.et_raw === undefined ||
                            (typeof temps.et_raw === 'number' && Number.isFinite(temps.et_raw) && temps.et_raw >= 0)));
                if (!validBt || !validEt || temps.stale || temps.reconnecting || status.reconnecting) {
                    if (isPhidget) throw new Error(t('addMachine.phidgetReadingFailed'));
                    // A wrong unit ID or address connects fine and fails on the first read; the sidecar words that.
                    const after = await sidecar.getStatus().catch(() => null);
                    throw new Error(after?.error ?? t('addMachine.readingFailed'));
                }
                setConnectionTest({
                    status: 'success',
                    message: t('addMachine.connectedWithBt', { bt: temps.bt }),
                });
                testConnectedRef.current = true;
            } else {
                if (selectedDef.protocol === 'phidget')
                    throw new Error(status.error ?? t('addMachine.connectionFailed'));
                setConnectionTest({
                    status: 'failed',
                    message: sidecarErrorText(status.error, t('addMachine.connectionFailed')),
                });
            }
        } catch (e) {
            // 타임아웃 후에도 사이드카가 핸드셰이크를 쥐고 있으면 다음 시도가 락에 막힌다
            const disconnected = await sidecar.disconnect().catch(() => null);
            connected = disconnected?.connected ?? connected;
            testConnectedRef.current = connected;
            if (isCurrent()) {
                setConnectionTest({
                    status: 'failed',
                    message: sidecarErrorText(e, t('addMachine.connectionFailed')),
                });
            }
        } finally {
            if (!isCurrent() && connected) {
                noteUserMachineDisconnect();
                const status = await sidecar.disconnect().catch(() => null);
                settleUserMachineDisconnect(status?.connected === false);
                connected = status?.connected ?? connected;
                testConnectedRef.current = connected;
            }
            testingRef.current = false;
            setTestInFlight(false);
            endMachineConnectAttempt(connected);
        }
    };

    const successActions: SuccessActions = useMemo(
        () =>
            isEdit
                ? {
                      secondary: { action: 'save', label: t('addMachine.saveOnly') },
                      primary: {
                          action: 'saveAndConnect',
                          label: t('addMachine.saveAndConnect'),
                          loading: t('addMachine.saving'),
                      },
                  }
                : {
                      secondary: { action: 'add', label: t('addMachine.addOnly') },
                      primary: {
                          action: 'addAndConnect',
                          label: t('addMachine.addAndConnect'),
                          loading: t('addMachine.adding'),
                      },
                  },
        [isEdit, t],
    );

    return { commit, handleTestConnection, successActions, testInFlight };
};
