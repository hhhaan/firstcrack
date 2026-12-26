import { logEntryTimeSec } from '@shared/lib/time-edit';
import type { LogEntry } from '@shared/types/roast';

/**
 * 이벤트 로그 기반으로 현재 로스팅 단계 이름을 결정한다.
 */
export const getRoastPhaseName = (
    charged: boolean,
    phase: string,
    elapsed: number,
    logEntries: LogEntry[],
    bbpActive = false,
): string => {
    // Unsaved ended is not the next-batch wait. Post-drop standby uses the same READY label.
    if (phase === 'ended') return 'ENDED';
    if (bbpActive) return 'READY';
    if (!charged) {
        switch (phase) {
            case 'standby':
                return 'READY';
            case 'preheating':
                return 'PREHEATING';
            case 'idle':
                return 'IDLE';
            default:
                return phase;
        }
    }
    const fcStartEntry = logEntries.find((e) => e.event === 'FC Start');
    const yellowEntry = logEntries.find((e) => e.event === 'Yellow');
    const fcStartSec = fcStartEntry ? logEntryTimeSec(fcStartEntry) : null;
    const yellowSec = yellowEntry ? logEntryTimeSec(yellowEntry) : null;
    if (fcStartSec != null && elapsed >= fcStartSec) return 'Development';
    if (yellowSec != null && elapsed >= yellowSec) return 'Maillard';
    return 'Drying';
};
