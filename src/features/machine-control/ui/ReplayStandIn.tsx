import { cn } from '@shared/lib/cn';
import type { ReactNode } from 'react';
import { MACHINE_CONTROL_CHANNEL_ROLES } from '../lib/controlPanelShown';
import type { ControlRole } from '../lib/controlTypes';
import { isPercentUnit } from '../lib/snapPercent';
import type { MachineControlComposition } from '../model/useMachineControlComposition';
import { ChannelChip } from './ChannelChip';
import type { SetpointChannel } from './MachineControlChannels';
import { ReplaySteps } from './ReplaySteps';

interface Props {
    model: MachineControlComposition;
    liveData: Record<ControlRole, number | null> | null;
    writable: boolean;
    setpoint?: SetpointChannel;
    unit: 'C' | 'F';
    /** The sliders. They come back as soon as Replay is off. */
    children: ReactNode;
}

/**
 * While Replay runs its sliders are locked, so the Replay steps cover them. The sliders stay laid out but
 * hidden: the Replay switch below must not move, or a second click on it would land on a heat tick.
 * A channel this reference does not replay keeps a working chip.
 */
export const ReplayStandIn = ({ model, liveData, writable, setpoint, unit, children }: Props) => {
    const { replay, controlReplay, machine, replayLockedRoles } = model;
    const { limits, desired } = machine;
    const shown = replay.active;
    const free = MACHINE_CONTROL_CHANNEL_ROLES.filter(
        (role) => limits[role] != null && !replayLockedRoles.includes(role),
    );
    return (
        <div className={cn('relative flex flex-col', isPercentUnit(limits.heater?.unit) ? 'shrink-0' : 'flex-1')}>
            <div className={cn('flex min-h-0 flex-1 flex-col gap-4', shown && 'invisible')}>{children}</div>
            {shown && (
                <div className="absolute inset-0 flex flex-col gap-4 overflow-y-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
                    <ReplaySteps
                        replay={replay}
                        controlReplay={controlReplay}
                        roles={replayLockedRoles}
                        limits={limits}
                        values={{
                            heater: desired.heater ?? liveData?.heater,
                            fan: desired.fan ?? liveData?.fan,
                            drum: desired.drum ?? liveData?.drum,
                        }}
                        sample={model.replaySample}
                        unit={unit}
                    />
                    {(free.length > 0 || setpoint) && (
                        <div className="flex shrink-0 flex-col gap-1.5">
                            {free.map((role) => (
                                <ChannelChip
                                    key={role}
                                    role={role}
                                    limit={limits[role] ?? {}}
                                    value={desired[role]}
                                    feedback={liveData?.[role] ?? null}
                                    disabled={!writable}
                                    onChange={(_, value) => model.changeManual(role, value)}
                                    onCommit={model.commitManual}
                                />
                            ))}
                            {setpoint && (
                                <ChannelChip
                                    {...{ ...setpoint, role: 'temperature_setpoint' as const }}
                                    onChange={(_, value) => setpoint.onChange(value)}
                                />
                            )}
                        </div>
                    )}
                </div>
            )}
        </div>
    );
};
