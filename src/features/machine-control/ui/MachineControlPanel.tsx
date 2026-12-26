import { FEATURE, useFeature } from '@shared/lib/features';
import { useBoundShortcut } from '@shared/lib/useDoubleShortcut';
import { formatShortcut, useShortcutKeys, useShortcutStore } from '@shared/store/keyboard-shortcuts';
import type { ExtraSensorReading } from '@shared/types/sidecar';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { useMemo, useState } from 'react';
import { controlFeedback } from '../lib/controlFeedback';
import { isMachineControlPanelShown, MACHINE_CONTROL_CHANNEL_ROLES } from '../lib/controlPanelShown';
import { numericHeaterStep } from '../lib/heater-events';
import type { ReplayPoint } from '../lib/replay';
import type { MachineControlComposition } from '../model/useMachineControlComposition';
import { useTemperatureSetpointChannel } from '../model/useTemperatureSetpointChannel';
import { CollapsedControlStatus } from './CollapsedControlStatus';
import { DoorCommandProbe } from './DoorCommandProbe';
import { HeaterEventsEditor } from './HeaterEventsEditor';
import { MachineControlChannels } from './MachineControlChannels';
import { ReheatControlPanel } from './ReheatControlPanel';
import { ReplayControlPanel } from './ReplayControlPanel';
import { ReplayStandIn } from './ReplayStandIn';

interface Props {
    /** Control lifetime lives in the parent. Hiding this panel must not unmount it. */
    model: MachineControlComposition;
    liveData: {
        heater: number | null;
        fan: number;
        drum: number;
        stale?: boolean;
        extra_readings?: ExtraSensorReading[];
    } | null;
    /** Curve points for the batch heat editor. Replay itself reads the same points via the model. */
    replayPoints: ReplayPoint[] | null;
    /** 표시 온도 단위 — Replay 안내 문구용 */
    temperatureUnit: 'C' | 'F';
    hotkeysEnabled?: boolean;
    /** Saved curve is on screen. Sliders, Replay, and the heat editor stay off. */
    commandsLocked?: boolean;
    hopperOpenAllowed?: boolean;
    prepareFillCharge?: () => (() => void) | null;
    fillClose?: { enabled: boolean; sec: number };
}

/**
 * 머신 제어 묶음 — 접힘·편집창과 채널·Replay 표시.
 *
 * 제어 수명은 useMachineControlComposition이다. 이 패널이 null을 반환하거나
 * 접혀도 Replay 훅은 언마운트되지 않는다. 패널을 그릴지는
 * isMachineControlPanelShown이고, 전송 허용은 model이다.
 */
export const MachineControlPanel = ({
    model,
    liveData,
    replayPoints,
    temperatureUnit,
    hotkeysEnabled = false,
    commandsLocked = false,
    hopperOpenAllowed = false,
    prepareFillCharge,
    fillClose,
}: Props) => {
    'use memo';
    const entitled = useFeature(FEATURE.machineControl);
    const replayEntitled = useFeature(FEATURE.machineReplay);
    const { machine, replay, changeManual, commitManual } = model;
    const { writable, limits, desired, sending } = machine;
    const temperatureSetpoint = machine.connectionStatus?.control?.temperature_setpoint;
    const temperatureSetpointConnected = Boolean(
        temperatureSetpoint && machine.connectionStatus?.connected && !machine.connectionStatus.reconnecting,
    );
    const svChannel = useTemperatureSetpointChannel(machine.connectionStatus?.connection_epoch ?? null);
    const svFeedback = liveData?.stale
        ? null
        : (liveData?.extra_readings?.find((reading) => reading.id === 'temperature_setpoint')?.value ?? null);
    const setpoint = temperatureSetpoint
        ? {
              label: /air/i.test(temperatureSetpoint.label ?? '') ? 'Air SV' : 'SV',
              limit: { min: temperatureSetpoint.min, max: temperatureSetpoint.max, unit: '°C' },
              value: svChannel.value,
              feedback: svFeedback,
              // Never step from an unknown base: without a readback, + from the minimum would send 1 °C.
              disabled:
                  commandsLocked ||
                  !entitled ||
                  !temperatureSetpointConnected ||
                  (svChannel.value == null && svFeedback == null),
              onChange: svChannel.onChange,
              onCommit: svChannel.onCommit,
          }
        : undefined;
    const [collapsed, setCollapsed] = useState(false);
    const [heatEditorOpen, setHeatEditorOpen] = useState(false);
    const toggleControlKeys = useShortcutKeys('toggleControl');
    const shortcutsBlocked = useShortcutStore((state) => state.recording || state.dialogOpen);

    const hasChannel = MACHINE_CONTROL_CHANNEL_ROLES.some((role) => limits[role] != null);
    // Feedback arrives as a new object on every poll. The channels keep the same one until a value changes.
    const hasFeedback = liveData != null;
    const { heater = null, fan = null, drum = null } = liveData ?? {};
    const fanControlUnit = limits.fan?.unit;
    const fanReadUnit = machine.connectionStatus?.read_units?.fan;
    const channelFeedback = useMemo(
        () => controlFeedback(hasFeedback ? { heater, fan, drum } : null, fanControlUnit, fanReadUnit),
        [hasFeedback, heater, fan, drum, fanControlUnit, fanReadUnit],
    );
    const panelVisible = isMachineControlPanelShown({
        entitled,
        writable: writable || temperatureSetpointConnected,
        hasChannel: hasChannel || temperatureSetpoint != null,
    });
    useBoundShortcut(
        toggleControlKeys,
        (e) => {
            e.preventDefault();
            setCollapsed((collapsed) => !collapsed);
        },
        { enabled: hotkeysEnabled && panelVisible && !shortcutsBlocked, preventDefault: true },
        [hotkeysEnabled, panelVisible],
    );
    if (!panelVisible) return null;
    const channelsWritable = entitled && writable && !commandsLocked;

    return (
        <div
            className={
                collapsed
                    ? 'w-7 shrink-0 self-stretch min-h-0 border-l border-border-subtle flex flex-col items-center gap-2 pt-2 pb-3 bg-(--color-roast-bg)'
                    : 'w-40 shrink-0 self-stretch min-h-0 border-l border-border-subtle overflow-y-auto px-2.5 pb-5 pt-1 flex flex-col gap-3 bg-(--color-roast-bg) [scrollbar-width:none] [-ms-overflow-style:none] [&::-webkit-scrollbar]:hidden'
            }
        >
            <div className={collapsed ? 'flex flex-col items-center gap-2' : 'flex items-center justify-between gap-1'}>
                {!collapsed && (
                    <span className="text-[11px] font-semibold uppercase tracking-wide text-muted">Control</span>
                )}
                <button
                    type="button"
                    onClick={() => setCollapsed((c) => !c)}
                    aria-label={collapsed ? 'Expand machine control' : 'Collapse machine control'}
                    aria-expanded={!collapsed}
                    aria-keyshortcuts={toggleControlKeys[0]}
                    title={`${collapsed ? 'Expand' : 'Collapse'} machine control (${formatShortcut(toggleControlKeys)})`}
                    className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-secondary hover:text-primary hover:bg-surface dark:hover:bg-surface-elevated cursor-pointer border-none bg-transparent"
                >
                    {collapsed ? <ChevronLeft size={14} strokeWidth={2} /> : <ChevronRight size={14} strokeWidth={2} />}
                </button>
                {collapsed && <CollapsedControlStatus replay={replay} />}
            </div>

            {/* 접혀도 트리 유지 — 표시 전환이 Replay 패널을 언마운트하지 않는다 */}
            <div className={collapsed ? 'hidden' : 'flex min-h-0 flex-1 flex-col gap-4'} aria-hidden={collapsed}>
                <DoorCommandProbe
                    key={`${machine.connectionStatus?.roaster}:${machine.connectionStatus?.machine_id}:${machine.connectionStatus?.connection_epoch}`}
                    hidden={collapsed}
                    roaster={machine.connectionStatus?.roaster ?? null}
                    disabled={commandsLocked || !writable}
                    hopperOpenAllowed={hopperOpenAllowed}
                    prepareFillCharge={prepareFillCharge}
                    fillClose={fillClose}
                    openHopper={model.openHopper}
                    onFillClose={model.cancelHopperClose}
                    hopperCloseError={model.hopperCloseError}
                    doors={model.doors}
                    unit={temperatureUnit}
                />
                {(hasChannel || setpoint) && (
                    <ReplayStandIn
                        model={model}
                        liveData={channelFeedback}
                        writable={channelsWritable}
                        setpoint={setpoint}
                        unit={temperatureUnit}
                    >
                        <MachineControlChannels
                            limits={limits}
                            desired={desired}
                            liveData={channelFeedback}
                            writable={channelsWritable}
                            sending={sending}
                            replayActive={replay.active}
                            replayLockedRoles={model.replayLockedRoles}
                            setpoint={setpoint}
                            onChange={changeManual}
                            onCommit={commitManual}
                        />
                    </ReplayStandIn>
                )}
                {replayEntitled && limits.heater != null && (
                    <ReplayControlPanel
                        replay={replay}
                        commandsLocked={commandsLocked}
                        onEditHeat={commandsLocked ? undefined : () => setHeatEditorOpen(true)}
                    />
                )}
                {replayEntitled && heatEditorOpen && !commandsLocked && (
                    <HeaterEventsEditor
                        mode="batch"
                        events={replay.plan?.events ?? []}
                        tpTime={replay.plan?.tpTime ?? Number.POSITIVE_INFINITY}
                        btPoints={replayPoints ?? []}
                        source={replay.source}
                        unit={temperatureUnit}
                        heaterMin={limits.heater?.min}
                        heaterMax={limits.heater?.max}
                        heaterUnit={limits.heater?.unit ?? '%'}
                        heaterStep={numericHeaterStep((limits.heater as { step?: unknown } | undefined)?.step)}
                        lockedCount={replay.active ? replay.firedCount : 0}
                        onClose={() => setHeatEditorOpen(false)}
                        onApply={(events) => {
                            replay.applyBatchEvents(events);
                            setHeatEditorOpen(false);
                        }}
                    />
                )}
                {entitled && writable && limits.heater != null && (
                    <ReheatControlPanel reheat={model.reheat} unit={temperatureUnit} disabled={commandsLocked} />
                )}
            </div>
        </div>
    );
};
