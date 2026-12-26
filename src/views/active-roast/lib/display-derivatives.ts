import { getResolvedEventColor, isChartEventMarker } from '@features/active-roast/lib/chart-config';
import type { RoastEventMarker } from '@features/active-roast/lib/chart-option';
import { fanDrumMarkersFromLog } from '@features/active-roast/lib/fan-drum-markers';
import { noteControlFields } from '@features/active-roast/lib/manual-controls';
import { omitRepeatHeaterMarks } from '@features/active-roast/lib/repeat-heater';
import { formatTemp, toDisplayTemp } from '@features/active-roast/lib/temperature';
import type { TemperatureUnit } from '@features/active-roast/model/settings';
import { interpolateProfileBT } from '@shared/data/roast-profiles';
import { formatElapsed } from '@shared/lib/format';
import { deriveRoastMetrics } from '@shared/lib/roast-delta';
import { logEntryTimeSec } from '@shared/lib/time-edit';
import type { LogEntry } from '@shared/types/roast';

export interface DevTimeResult {
    /** "m:ss (n%)" — 요약 모달용 (DTR을 따로 안 보여주는 곳) */
    devTimeStr: string;
    /** "m:ss" — DTR을 옆에 이미 표시하는 사이드패널용 */
    devTimeOnly: string;
    dtrPct: number | null;
    roastDurationSec: number | null;
}

const formatDevParts = (
    devTimeSec: number | null,
    dtrPct: number | null,
): Pick<DevTimeResult, 'devTimeStr' | 'devTimeOnly' | 'dtrPct'> => {
    if (devTimeSec == null || dtrPct == null || devTimeSec <= 0) {
        return { devTimeStr: '—', devTimeOnly: '—', dtrPct: null };
    }
    const mmss = formatElapsed(devTimeSec);
    const pct = Number(dtrPct.toFixed(1));
    return { devTimeStr: `${mmss} (${pct}%)`, devTimeOnly: mmss, dtrPct: pct };
};

/** Live roast metrics — same Drop-first calc as History / profile. Display rounding only. */
export const calcDevTime = (logEntries: LogEntry[], elapsed: number): DevTimeResult => {
    const metrics = deriveRoastMetrics(
        logEntries
            .filter((e) => !e.current && e.event !== 'Now')
            .flatMap((e) => {
                const timeSec = logEntryTimeSec(e);
                return timeSec == null ? [] : [{ type: e.event, time_sec: timeSec }];
            }),
        { liveElapsed: elapsed },
    );
    return { ...formatDevParts(metrics.devTimeSec, metrics.dtrPct), roastDurationSec: metrics.roastDurationSec };
};

export type TargetDeltaStatus = 'within' | 'over' | 'under';

export interface TargetDeltaResult {
    deltaDisplay: number;
    status: TargetDeltaStatus;
}

// ponytail: 밴드 ±2°C 하드코드 — 설정화(RoastSettings)는 수요 생기면
const TARGET_DELTA_BAND_C = 2;

export const calcTargetDelta = (
    rawBT: number | null,
    targetCurvePoints: { t: number; bt: number }[],
    elapsedSec: number,
    unit: TemperatureUnit,
): TargetDeltaResult | null => {
    if (rawBT == null || targetCurvePoints.length === 0) return null;
    const targetBt = interpolateProfileBT(targetCurvePoints, elapsedSec);
    if (targetBt == null) return null;
    const deltaC = rawBT - targetBt;
    const status: TargetDeltaStatus =
        Math.abs(deltaC) <= TARGET_DELTA_BAND_C ? 'within' : deltaC > 0 ? 'over' : 'under';
    return { deltaDisplay: toDisplayTemp(rawBT, unit) - toDisplayTemp(targetBt, unit), status };
};

export const buildEventMarkers = (logEntries: LogEntry[]): RoastEventMarker[] => [
    ...omitRepeatHeaterMarks(
        logEntries
            .filter((e) => isChartEventMarker(e.event))
            .flatMap((e) => {
                const timeSec = logEntryTimeSec(e);
                if (timeSec == null) return [];
                return [
                    {
                        logId: e.id,
                        timeSec,
                        event: e.event,
                        color: getResolvedEventColor(e.event),
                        timeStr: e.time,
                        temp: e.temp,
                        tempC: e.tempC,
                        note: e.note,
                        ...noteControlFields(e),
                    },
                ];
            }),
    ),
    ...fanDrumMarkersFromLog(logEntries),
];

export interface RoastLogDisplayEntry extends LogEntry {
    current?: boolean;
}

export const buildRoastLogDisplayEntries = (
    logEntries: LogEntry[],
    roastEnded: boolean,
    charged: boolean,
    timeStr: string,
    rawBT: number | null,
    roastPhaseName: string,
    unit: TemperatureUnit,
): RoastLogDisplayEntry[] => {
    const sorted = logEntries
        .filter((e) => e.event !== 'Control')
        .map((entry) =>
            entry.tempC != null && entry.temp && !entry.temp.endsWith(`°${unit}`)
                ? { ...entry, temp: formatTemp(entry.tempC, unit) }
                : entry,
        )
        .sort((a, b) => (logEntryTimeSec(a) ?? 0) - (logEntryTimeSec(b) ?? 0));
    return [
        ...sorted,
        ...(!roastEnded && charged
            ? [
                  {
                      time: timeStr,
                      event: 'Now',
                      temp: formatTemp(rawBT, unit),
                      note: `${roastPhaseName} in progress`,
                      current: true,
                  },
              ]
            : []),
    ];
};
