import { isCustomRoastEvent } from './event-buttons';

/** Drop is a session-ending mark — undo is explicit cancel, not a toggle (#484). */
export const TOGGLEABLE_LOG_EVENTS = new Set(['Yellow', 'FC Start', 'FC End']);
export const REMOVABLE_LOG_EVENTS = new Set(['Note', 'Heater', ...TOGGLEABLE_LOG_EVENTS]);

export const isToggleableLogEvent = (event: string): boolean =>
    TOGGLEABLE_LOG_EVENTS.has(event) || isCustomRoastEvent(event);

/** Drop `event`. Removing FC Start also drops FC End. */
export const withoutLogEvent = <T extends { event: string }>(prev: T[], event: string): T[] => {
    const next = prev.filter((e) => e.event !== event);
    return event === 'FC Start' ? next.filter((e) => e.event !== 'FC End') : next;
};

const FC_START_MARK = { event: 'FC Start', note: 'First crack started', pressKey: 'Mark FC Start' } as const;
const FC_END_MARK = { event: 'FC End', note: 'First crack ended', pressKey: 'Mark FC End' } as const;

/** One first-crack button: FC Start → FC End → clear. The toggle on FC Start removes both marks. */
export const nextFcMark = (entries: readonly { event: string }[]): typeof FC_START_MARK | typeof FC_END_MARK => {
    const has = (event: string) => entries.some((entry) => entry.event === event);
    return has('FC Start') === has('FC End') ? FC_START_MARK : FC_END_MARK;
};

/** First-crack button look: 0 nothing, 1 FC Start only (half), 2 FC Start + FC End (done). An orphan FC End reads as 0. */
export const fcButtonStage = (entries: readonly { event: string }[]): 0 | 1 | 2 => {
    if (!entries.some((entry) => entry.event === 'FC Start')) return 0;
    return entries.some((entry) => entry.event === 'FC End') ? 2 : 1;
};

export const isRemovableLogEvent = (event: string): boolean =>
    REMOVABLE_LOG_EVENTS.has(event) || isCustomRoastEvent(event);

/** Chart hit target for the turning-point mark, which is not a log-backed event marker. */
export const TP_MARKER_ID = 'tp';

/** localStorage key for last-selected green bean on active roast (device-local preference). */
export const DEFAULT_BEAN_KEY = 'fc_default_bean_id';
