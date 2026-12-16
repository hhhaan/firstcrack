import { formatElapsed } from '@shared/lib/format';
import { toDisplayTemp } from '@shared/lib/temperature';
import type { ReplayEvent, ReplayTrigger } from './replay';

/** 표시만. 발화 분류는 eventTrigger. */
export const formatReplayCondition = (
    event: Pick<ReplayEvent, 't' | 'bt'> & Partial<ReplayEvent>,
    trigger: ReplayTrigger,
    tempUnit: 'C' | 'F',
): string => {
    if (trigger === 'time') return `TIME ${formatElapsed(event.t)}`;
    const temp = Math.round(toDisplayTemp(event.bt, tempUnit));
    return `BT ${temp}°${tempUnit}`;
};

export const formatReplayHeater = (heater: number, unit?: string): string => `${Math.round(heater)}${unit || '%'}`;
