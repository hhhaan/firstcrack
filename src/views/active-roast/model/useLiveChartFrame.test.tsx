// @vitest-environment jsdom
import type { LogEntry } from '@shared/types/roast';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { describe, expect, it } from 'vitest';
import { useLiveChartFrame } from './useLiveChartFrame';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

type Params = Parameters<typeof useLiveChartFrame>[0];

// Valley 90 °C at 10 s, rising to Drop at 25 s; then a deeper valley 65 °C at 30 s, rising to 40 s.
const btAt = (t: number) => {
    if (t <= 10) return 200 - 11 * t;
    if (t <= 25) return 90 + (t - 10);
    if (t <= 30) return 105 - 8 * (t - 25);
    return 65 + (t - 30);
};
const livePoints = Array.from({ length: 41 }, (_, time) => ({
    time,
    label: '',
    bt: btAt(time),
    et: 220,
    ror: null,
    ror_et: null,
    heater: 0,
    fan: 40,
    drum: 50,
}));
const entry = (event: string, timeSec: number, tempC: number | null = null): LogEntry => ({
    time: '',
    timeSec,
    event,
    temp: '',
    tempC,
    note: '',
});
const visibleHeatSet = [40, 40, 40, 40];
const chart = {
    visibleControlXs: [0, 10, 20, 30],
    visibleHeatSet,
    visibleDrumTemp: [],
    visibleHeatPower: [],
    visibleFanSpeed: [],
    visibleTargetXs: [],
    visibleTargetDrum: [],
    visibleTargetHeater: [],
    visibleTargetFan: [],
};
const snapshot = (elapsed: number, points = livePoints) =>
    ({ sessionId: 's1', elapsed, livePoints: points, logEntries: [] }) as unknown as Params['review']['snapshot'];

const frameFor = ({
    entries,
    reviewing = true,
    heaterEvents = [{ t: 0, bt: 200, heater: 70 }],
    elapsed = 40,
    points = livePoints,
}: {
    entries: LogEntry[];
    reviewing?: boolean;
    heaterEvents?: unknown;
    elapsed?: number;
    points?: typeof livePoints;
}) => {
    const params = {
        isFullscreen: false,
        charged: false,
        bbpActive: false,
        bbpRecording: false,
        awaitingNextCharge: false,
        turningPoints: [{ timeSec: 7, temp: 111 }],
        timeline: {
            chart,
            frame: {
                bbpNowSec: 0,
                bbpRange: undefined,
                displayedElapsed: elapsed,
                bbpRecorded: false,
                targetPointCount: 0,
            },
            entries: [],
        },
        reference: {
            referenceId: null,
            referenceLog: null,
            referenceDropBtC: null,
            replayDropTime: null,
            backgroundCurvePoints: [],
            heatTarget: undefined,
        },
        // Production passes one elapsed to both: ActiveRoast curveElapsed = reviewSnapshot?.elapsed ?? elapsed.
        curve: { entries, elapsed, durationSec: null },
        review: { snapshot: reviewing ? snapshot(elapsed, points) : null, heaterEvents },
        machineRoasterKey: null,
    } as unknown as Params;
    let frame: ReturnType<typeof useLiveChartFrame> | undefined;
    const Probe = () => {
        frame = useLiveChartFrame(params);
        return null;
    };
    const root = createRoot(document.createElement('div'));
    act(() => root.render(createElement(Probe)));
    act(() => root.unmount());
    if (!frame) throw new Error('frame not rendered');
    return frame;
};

describe('useLiveChartFrame review curve', () => {
    it('takes TP from the logged TP event over detection', () => {
        const frame = frameFor({ entries: [entry('TP', 12, 95), entry('Drop', 25)] });
        expect(frame.turningPoints).toEqual([{ timeSec: 12, temp: 95 }]);
    });

    it('detects TP only up to the Drop mark when no TP is logged', () => {
        expect(frameFor({ entries: [entry('Drop', 25)] }).turningPoints).toEqual([{ timeSec: 10, temp: 90 }]);
        // A TP row without a temperature is not a logged TP.
        expect(frameFor({ entries: [entry('TP', 12), entry('Drop', 25)] }).turningPoints).toEqual([
            { timeSec: 10, temp: 90 },
        ]);
    });

    it.each([2, 3])('finds the TP of a curve polled every %i s when none is logged', (stepSec) => {
        // Gentle 0.2 °C/s slopes around the 30 s valley so it is not an isolated one-reading dip.
        const points = Array.from({ length: Math.floor(60 / stepSec) + 1 }, (_, i) => i * stepSec).map((time) => ({
            ...livePoints[0],
            time,
            bt: time <= 20 ? 160 - 4 * time : 70 + 0.2 * Math.abs(time - 30),
        }));
        expect(frameFor({ entries: [], points, elapsed: 60 }).turningPoints).toEqual([{ timeSec: 30, temp: 70 }]);
    });

    it('detects TP up to the snapshot elapsed time without a Drop mark', () => {
        expect(frameFor({ entries: [] }).turningPoints).toEqual([{ timeSec: 30, temp: 65 }]);
    });

    it('draws the live turning points outside review', () => {
        expect(frameFor({ entries: [entry('Drop', 25)], reviewing: false }).turningPoints).toEqual([
            { timeSec: 7, temp: 111 },
        ]);
    });

    it('overlays the edited Heat set up to Drop, else up to the curve elapsed time', () => {
        expect(frameFor({ entries: [entry('Drop', 25)] }).controlData?.heatSet).toEqual([70, 70, 70, 40]);
        expect(frameFor({ entries: [] }).controlData?.heatSet).toEqual([70, 70, 70, 70]);
        expect(frameFor({ entries: [], elapsed: 15 }).controlData?.heatSet).toEqual([70, 70, 40, 40]);
    });

    it('keeps the recorded Heat set without an edited heat plan or outside review', () => {
        expect(frameFor({ entries: [entry('Drop', 25)], heaterEvents: null }).controlData?.heatSet).toBe(
            visibleHeatSet,
        );
        expect(frameFor({ entries: [entry('Drop', 25)], reviewing: false }).controlData?.heatSet).toBe(visibleHeatSet);
    });
});
