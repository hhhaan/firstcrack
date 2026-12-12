import type { Machine } from '@entities/machine';
import { isSimulatorMachine, useMachines, useVisibleMachines } from '@entities/machine';
import { useRoastSettings } from '@features/active-roast/model/settings';
import { useRoastingStore } from '@features/active-roast/model/status';
import { useMachineSidecarConnection } from '@features/machine-connection';
import { cn } from '@shared/lib/cn';
import { sidecarErrorText } from '@shared/lib/sidecarErrorText';
import { formatCompactTemp, rorUnitLabel, toDisplayRoR } from '@shared/lib/temperature';
import { useNavigationStore } from '@shared/store/navigation';
import { Badge } from '@shared/ui/Badge';
import { Button } from '@shared/ui/Button';
import { Card } from '@shared/ui/Card';
import { capsLabelCls, formErrorBoxCls } from '@shared/ui/form-styles';
import { IconButton } from '@shared/ui/IconButton';
import { MasterDetailLayout } from '@shared/ui/MasterDetailLayout';
import { ModalShell } from '@shared/ui/modal-shell/ModalShell';
import { PageHeader } from '@shared/ui/PageHeader';
import { PageLayout } from '@shared/ui/PageLayout';
import { PillButton } from '@shared/ui/PillButton';
import { useMachinesPageState } from '@widgets/add-machine-modal/model/useMachinesPageState';
import { AddMachineModal } from '@widgets/add-machine-modal/ui/AddMachineModal';
import { Activity, AlertCircle, Cpu, Flame, Pencil, Plus, Trash2, Wifi, WifiOff } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { disconnectMachineWithRoastGuard, removeMachineWithDisconnect } from './lib/roastDisconnectConfirm';
import { MachineConnectionDetails } from './ui/MachineConnectionDetails';

export const Machines = ({ isActive = false }: { isActive?: boolean }) => {
    const { temperatureUnit } = useRoastSettings();
    const { t } = useTranslation();
    const removeMachine = useMachines((state) => state.removeMachine);
    const machines = useVisibleMachines();
    const [selectedId, setSelectedId] = useState<string | null>(null);
    const [modalOpen, setModalOpen] = useState(false);

    const {
        sidecarStatus,
        setSidecarStatus,
        temps,
        setTemps,
        connecting,
        sidecarReady,
        handleConnect: connectMachine,
        handleDisconnect,
    } = useMachineSidecarConnection({
        isActive,
        modalOpen,
        machines,
        onConnectedMachineId: setSelectedId,
    });

    const {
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
    } = useMachinesPageState({ sidecarStatus, setSidecarStatus, setTemps, modalOpen, setModalOpen });

    const selected = machines.find((m) => m.id === selectedId) ?? null;

    const handleConnect = async (machine: Machine) => {
        const status = await connectMachine(machine);
        if (status?.connected) {
            const { phase, enterPreheating, setConnected } = useRoastingStore.getState();
            if (phase === 'idle' || phase === 'ended') {
                enterPreheating(status.capabilities);
            } else {
                setConnected(true, status.capabilities);
            }
        }
    };

    const connectedMachine = machines.find(isThisMachineConnected);

    const handleRemove = (machine: Machine) => {
        const connected = isThisMachineConnected(machine);
        const { phase, machineSnapshot } = useRoastingStore.getState();
        void removeMachineWithDisconnect({
            session: { phase, machineSnapshot },
            machine: { id: machine.id, roasterKey: machine.roasterKey },
            connected,
            copy: {
                title: t('machines.removeConfirmTitle'),
                message: t(connected ? 'machines.removeConfirmConnected' : 'machines.removeConfirm'),
                confirmLabel: t('common.delete'),
                cancelLabel: t('common.cancel'),
            },
            disconnect: handleDisconnect,
            remove: removeMachine,
        });
    };

    const isSelectedConnected = selected ? isThisMachineConnected(selected) : false;

    return (
        <PageLayout>
            <AddMachineModal
                key={editingMachine?.id ?? 'new'}
                open={modalOpen}
                onClose={closeModal}
                onAdd={handleAdd}
                editing={editingMachine}
                onEdit={handleEdit}
            />

            <PageHeader
                title={t('machines.title')}
                subtitle={`${t('machines.registered', { count: machines.length })}${
                    sidecarStatus?.connected && connectedMachine
                        ? ` · ${t('machines.connectedSuffix', { name: connectedMachine.name })}`
                        : ` · ${t('machines.noActiveConnection')}`
                }`}
                actions={
                    <PillButton onClick={openAddModal}>
                        <Plus size={15} strokeWidth={2.5} />
                        {t('machines.addMachine')}
                    </PillButton>
                }
            />

            {!allowAddMachine && maxMachines != null ? (
                <div className="mb-3 rounded-lg border border-border-subtle bg-surface/60 px-4 py-2.5 text-xs text-secondary">
                    {t('machines.limit.banner', { max: maxMachines, used: realMachineCount })}
                </div>
            ) : null}

            {limitBlocked ? (
                <ModalShell onClose={dismissLimitBlocked} labelledBy="machine-limit-title">
                    <div className="w-full max-w-md rounded-xl bg-main-bg p-6 shadow-lg">
                        <h2 id="machine-limit-title" className="mb-2 text-base font-semibold text-primary">
                            {t('machines.limit.title')}
                        </h2>
                        <p className="mb-4 text-[13px] leading-relaxed text-muted">
                            {t('machines.limit.description', { max: maxMachines ?? 1 })}
                        </p>
                        <div className="flex justify-end gap-2">
                            <Button onClick={dismissLimitBlocked} variant="outline" size="sm">
                                {t('common.close', { defaultValue: 'Close' })}
                            </Button>
                        </div>
                    </div>
                </ModalShell>
            ) : null}

            {machines.length === 0 ? (
                <Card padding="xl" className="text-center">
                    <Cpu size={32} strokeWidth={1.2} color="var(--color-muted)" className="mb-4 mx-auto" />
                    <p className="text-sm text-muted mb-5">{t('machines.empty')}</p>
                    <PillButton onClick={openAddModal} className="mx-auto">
                        {t('machines.addFirst')}
                    </PillButton>
                </Card>
            ) : (
                <MasterDetailLayout
                    left={
                        <div className="flex flex-col gap-2">
                            {machines.map((machine) => {
                                const isConnected = isThisMachineConnected(machine);
                                return (
                                    <div
                                        key={machine.id}
                                        data-selected={selected?.id === machine.id}
                                        onClick={() => setSelectedId(machine.id)}
                                        className="cursor-pointer rounded-2xl border border-border bg-main-bg px-4 py-4 transition-colors duration-150 hover:border-strong-border data-[selected=true]:border-strong-border data-[selected=true]:shadow-xs"
                                    >
                                        <div className="flex items-start justify-between mb-2">
                                            <div>
                                                <div className="text-[13px] font-medium text-primary mb-0.5">
                                                    {machine.name}
                                                </div>
                                                <div className="text-xs text-muted">{machine.displayName}</div>
                                            </div>
                                            <Badge
                                                size="sm"
                                                uppercase
                                                tone={isConnected ? 'good' : 'bad'}
                                                className={isConnected ? undefined : 'px-1.75'}
                                            >
                                                {isConnected ? t('common.live') : t('common.offline')}
                                            </Badge>
                                        </div>
                                        <div className="flex gap-2.5">
                                            <span className="text-[11px] text-muted flex items-center gap-0.75">
                                                <Activity size={11} /> {machine.protocol.toUpperCase()}
                                            </span>
                                            <span className="text-[11px] text-muted">{machine.brand}</span>
                                        </div>
                                    </div>
                                );
                            })}
                        </div>
                    }
                    detail={
                        selected ? (
                            <Card padding="lg" className="h-fit">
                                <div className="flex items-start justify-between mb-6">
                                    <div>
                                        <h2 className="font-heading text-3xl font-normal leading-9 text-primary tracking-[0.24px] mb-2">
                                            {selected.name}
                                        </h2>
                                        <div className="flex gap-2.5 flex-wrap">
                                            {[
                                                selected.brand,
                                                selected.protocol.toUpperCase(),
                                                ...selected.capabilities,
                                            ].map((tag) => (
                                                <Badge key={tag} tone="neutral" className="px-2.25 font-semibold">
                                                    {tag}
                                                </Badge>
                                            ))}
                                        </div>
                                    </div>
                                    <div className="flex gap-2">
                                        {!isSimulatorMachine(selected.id) && (
                                            <>
                                                <IconButton
                                                    onClick={() => openEditModal(selected)}
                                                    variant="surface"
                                                    size="lg"
                                                    title={t('machines.editMachine')}
                                                >
                                                    <Pencil size={15} strokeWidth={2} />
                                                </IconButton>
                                                <IconButton
                                                    onClick={() => handleRemove(selected)}
                                                    variant="surface"
                                                    size="lg"
                                                    title={t('machines.removeMachine')}
                                                >
                                                    <Trash2 size={15} strokeWidth={2} />
                                                </IconButton>
                                            </>
                                        )}
                                    </div>
                                </div>

                                {/* Temperature cards — 항상 표시, 선택된 머신이 연결된 머신일 때만 실제 값 표시 */}
                                <div className="mb-6">
                                    <div className="grid grid-cols-2 gap-3.5">
                                        {[
                                            {
                                                key: 'bt',
                                                label: t('machines.temperature.bean'),
                                                value:
                                                    isSelectedConnected && temps?.bt != null
                                                        ? formatCompactTemp(temps.bt, temperatureUnit)
                                                        : '—',
                                                sub: 'BT',
                                            },
                                            {
                                                key: 'et',
                                                label: t('machines.temperature.environment'),
                                                value:
                                                    isSelectedConnected && temps?.et != null
                                                        ? formatCompactTemp(temps.et, temperatureUnit)
                                                        : '—',
                                                sub: 'ET',
                                            },
                                        ].map((s) => (
                                            <div key={s.key} className="bg-surface px-4 py-3.5 rounded-lg">
                                                <div className={cn(capsLabelCls, 'mb-1.5')}>{s.label}</div>
                                                <div className="text-xl font-light text-primary tracking-[0.24px] whitespace-nowrap tabular-nums">
                                                    {s.value}
                                                </div>
                                                {s.sub ? (
                                                    <div className="text-[11px] text-muted mt-0.5">{s.sub}</div>
                                                ) : null}
                                            </div>
                                        ))}
                                    </div>
                                    {isSelectedConnected && temps?.extra_readings?.length ? (
                                        <dl className="m-0 mt-3.5 grid grid-cols-2 gap-x-8 rounded-lg bg-surface px-4 py-2">
                                            {temps.extra_readings.map((reading) => (
                                                <div
                                                    key={reading.id}
                                                    className="flex items-baseline justify-between gap-3 py-1.5"
                                                >
                                                    <dt className="truncate text-sm text-muted">
                                                        {reading.id === 'auto_status'
                                                            ? t('machines.loringAuto.label')
                                                            : reading.label}
                                                    </dt>
                                                    <dd className="m-0 whitespace-nowrap text-sm font-medium text-primary tabular-nums">
                                                        {reading.value == null
                                                            ? '—'
                                                            : reading.id === 'auto_status'
                                                              ? t(
                                                                    reading.value > 0
                                                                        ? 'machines.loringAuto.on'
                                                                        : 'machines.loringAuto.off',
                                                                )
                                                              : /^°?C$/i.test(reading.unit?.trim() ?? '')
                                                                ? formatCompactTemp(reading.value, temperatureUnit)
                                                                : /^°?C\/min$/i.test(reading.unit?.trim() ?? '')
                                                                  ? Number(
                                                                        toDisplayRoR(
                                                                            reading.value,
                                                                            temperatureUnit,
                                                                        ).toFixed(2),
                                                                    ) +
                                                                    ' ' +
                                                                    rorUnitLabel(temperatureUnit)
                                                                  : `${reading.value}${reading.unit ? ` ${reading.unit}` : ''}`}
                                                    </dd>
                                                </div>
                                            ))}
                                        </dl>
                                    ) : null}
                                    {isSelectedConnected &&
                                    temps?.extra_readings?.some((reading) => reading.id === 'auto_status') ? (
                                        <p className="mt-3 mb-0 text-xs leading-5 text-muted">
                                            {t('machines.loringAuto.hint')}
                                        </p>
                                    ) : null}
                                </div>

                                {/* Connection params */}
                                {Object.keys(selected.connectionParams).length > 0 && (
                                    <MachineConnectionDetails machine={selected} />
                                )}

                                {sidecarStatus?.error && sidecarStatus.roaster === selected.roasterKey && (
                                    // TODO: 에러 메시지 하단에 "문의하기" 링크 추가 (예: 이메일 or 카카오 채널)
                                    <div className={cn(formErrorBoxCls, 'mb-4 flex items-center gap-2 px-3.5 py-2.5')}>
                                        <AlertCircle size={14} />
                                        {sidecarErrorText(sidecarStatus.error, t('machines.connectErrorBody'))}
                                    </div>
                                )}

                                {/* Connect / Disconnect */}
                                <div className="flex gap-2.5">
                                    {isSelectedConnected ? (
                                        <Button
                                            onClick={() => {
                                                const { phase, machineSnapshot } = useRoastingStore.getState();
                                                void disconnectMachineWithRoastGuard({
                                                    session: { phase, machineSnapshot },
                                                    machine: { id: selected.id, roasterKey: selected.roasterKey },
                                                    disconnect: handleDisconnect,
                                                });
                                            }}
                                            variant="secondary"
                                            shape="rect"
                                        >
                                            <WifiOff size={15} strokeWidth={2} />
                                            {t('machines.disconnect')}
                                        </Button>
                                    ) : (
                                        <Button
                                            onClick={() => handleConnect(selected)}
                                            disabled={connecting || !sidecarReady}
                                            shape="rect"
                                            className="flex-1"
                                        >
                                            {!sidecarReady ? (
                                                <>
                                                    <Activity size={15} /> {t('machines.sidecarStarting')}
                                                </>
                                            ) : connecting ? (
                                                <>
                                                    <Activity size={15} /> {t('common.connecting')}
                                                </>
                                            ) : (
                                                <>
                                                    <Wifi size={15} strokeWidth={2} /> {t('machines.connect')}
                                                </>
                                            )}
                                        </Button>
                                    )}
                                    {isSelectedConnected && (
                                        <Button
                                            onClick={() => useNavigationStore.getState().showView('roast')}
                                            shape="rect"
                                            className="flex-1"
                                        >
                                            <Flame size={15} strokeWidth={2} />
                                            {t('machines.startRoasting')}
                                        </Button>
                                    )}
                                </div>
                            </Card>
                        ) : null
                    }
                    placeholder={t('machines.selectMachine')}
                />
            )}
        </PageLayout>
    );
};
