import type { ControlCapability, ControlLimit } from '@entities/machine';
import { cn } from '@shared/lib/cn';
import { memo, useState } from 'react';
import { MACHINE_CONTROL_CHANNEL_ROLES } from '../lib/controlPanelShown';
import type { ControlCommand, ControlRole } from '../lib/controlSender';
import { isPercentUnit } from '../lib/snapPercent';
import { ChannelChip, type ChannelKey } from './ChannelChip';
import { HeaterScale } from './HeaterScale';
import { SetpointControl } from './SetpointControl';

const HEATER_ONLY: readonly ControlRole[] = ['heater'];

/** Replay locks the heater, and a fan or drum only when the reference replays it. */
function replayHold(
    role: ControlRole,
    replayActive: boolean,
    lockedRoles: readonly ControlRole[],
): 'Replay' | undefined {
    return replayActive && lockedRoles.includes(role) ? 'Replay' : undefined;
}

/** The machine's own SV readback and send, shown as one more chip. Replay and the heater sender leave it alone. */
export interface SetpointChannel {
    label: string;
    limit: ControlLimit;
    value: number | undefined;
    feedback: number | null;
    disabled: boolean;
    onChange: (value: number) => void;
    onCommit: () => void;
}

/**
 * Manual setpoint layout. Percent heaters use the scale plus optional fan/drum/SV chips.
 * Choosing a chip swaps that channel into the scale and leaves heater in the chip slot it left.
 * 0–10 faders keep the three-column row, with unsupported channels disabled and the SV chip below.
 */
export const MachineControlChannels = memo(function MachineControlChannels({
    limits,
    desired,
    liveData,
    writable,
    sending,
    replayActive,
    replayLockedRoles = HEATER_ONLY,
    setpoint,
    onChange,
    onCommit,
}: {
    limits: ControlCapability['limits'];
    desired: ControlCommand;
    liveData: { heater: number | null; fan: number | null; drum: number | null } | null;
    writable: boolean;
    sending: boolean;
    replayActive: boolean;
    /** Roles Replay writes while it runs. Defaults to the heater. */
    replayLockedRoles?: readonly ControlRole[];
    setpoint?: SetpointChannel;
    onChange: (role: ControlRole, value: number) => void;
    onCommit: () => void;
}) {
    const [picked, setPicked] = useState<ChannelKey>('heater');
    const available = (key: ChannelKey) => (key === 'temperature_setpoint' ? setpoint != null : limits[key] != null);
    const channel = (key: ChannelKey) => {
        if (key === 'temperature_setpoint') {
            return {
                role: key,
                label: setpoint?.label,
                limit: setpoint?.limit ?? {},
                value: setpoint?.value,
                feedback: setpoint?.feedback ?? null,
                disabled: setpoint?.disabled ?? true,
                lockedNote: undefined,
                onChange: (_: ChannelKey, value: number) => setpoint?.onChange(value),
                onCommit: () => setpoint?.onCommit(),
            };
        }
        const hold = replayHold(key, replayActive, replayLockedRoles);
        return {
            role: key,
            label: undefined,
            limit: limits[key] ?? {},
            value: desired[key],
            feedback: liveData ? liveData[key] : null,
            disabled: !writable || hold != null,
            lockedNote: hold,
            onChange: (role: ChannelKey, value: number) => {
                if (role !== 'temperature_setpoint') onChange(role, value);
            },
            onCommit,
        };
    };
    if (isPercentUnit(limits.heater?.unit)) {
        const lowerSlots = (['fan', 'drum', 'temperature_setpoint'] as const).filter(available);
        const scaleRole = picked !== 'heater' && available(picked) ? picked : 'heater';
        const chipRoles = lowerSlots.map((role) => (role === scaleRole ? 'heater' : role));
        const scale = channel(scaleRole);
        const scaleSupported = available(scaleRole);
        return (
            <>
                <HeaterScale
                    key={scaleRole}
                    {...scale}
                    value={scaleSupported ? scale.value : undefined}
                    feedback={scaleSupported ? scale.feedback : null}
                    disabled={!scaleSupported || scale.disabled}
                    unsupported={!scaleSupported}
                    sending={scaleRole !== 'temperature_setpoint' && sending}
                    lockedNote={scaleSupported ? scale.lockedNote : 'N/A'}
                />
                {chipRoles.length > 0 && (
                    <div className="flex shrink-0 flex-col gap-1.5">
                        {chipRoles.map((role) => (
                            <ChannelChip key={role} {...channel(role)} onSelect={() => setPicked(role)} />
                        ))}
                    </div>
                )}
            </>
        );
    }
    return (
        <>
            <div className={cn('flex min-h-24 flex-1 justify-around gap-1', sending && 'opacity-40')}>
                {MACHINE_CONTROL_CHANNEL_ROLES.map((role) => {
                    const supported = limits[role] != null;
                    const hold = replayHold(role, replayActive, replayLockedRoles);
                    return (
                        <SetpointControl
                            key={role}
                            role={role}
                            limit={limits[role] ?? {}}
                            value={supported ? desired[role] : undefined}
                            feedback={supported && liveData ? liveData[role] : null}
                            disabled={!writable || !supported || hold != null}
                            unsupported={!supported}
                            lockedNote={supported ? hold : 'N/A'}
                            onChange={onChange}
                            onCommit={onCommit}
                        />
                    );
                })}
            </div>
            {setpoint && <ChannelChip {...channel('temperature_setpoint')} />}
        </>
    );
});
