import { formatElapsed } from '@shared/lib/format';
import { toDisplayTemp } from '@shared/lib/temperature';
import type { ReplayEvent, ReplayTrigger } from './replay';

/** 표시만. 발화 분류는 eventTrigger. */
export const formatReplayCondition = (event: ReplayEvent, trigger: ReplayTrigger, tempUnit: 'C' | 'F'): string => {
    if (trigger === 'time') return `TIME ${formatElapsed(event.t)}`;
    const temp = Math.round(toDisplayTemp(event.bt, tempUnit));
    return `BT ${temp}°${tempUnit}`;
};

export const formatReplayHeater = (heater: number, unit?: string): string => `${Math.round(heater)}${unit || '%'}`;

/** Same rule without the axis word. In the Replay step list a time (1:00) and a temperature (190°C) tell themselves apart. */
export const formatStepCondition = (
    step: { t: number; bt: number; trigger: ReplayTrigger },
    tempUnit: 'C' | 'F',
): string =>
    step.trigger === 'time' ? formatElapsed(step.t) : `${Math.round(toDisplayTemp(step.bt, tempUnit))}°${tempUnit}`;

export const formatStepValue = (value: number, unit = ''): string => `${Number(value.toFixed(2))}${unit}`;
