import { type BbpCapture, batchBbpPoints, splitBatchBbp } from '@features/active-roast/lib/batch-timeline';
import { BBP_MAX_SECONDS, type BbpPoint } from '@features/active-roast/model/bbp';
import type { TsvPoint } from '@shared/lib/tsv';
import type { LiveRoastPoint } from '../model/useSidecarPolling';
import { livePointsFromBbp } from './bbp-live-points';

export type LiveChartView = {
    livePoints: LiveRoastPoint[];
    targetPoints: TsvPoint[];
    xMin: number;
    xMaxFloor: number | undefined;
    /** Fixed upper bound during BBP; roasting uses the growing extent. */
    xMaxFixed?: number;
    bbpRange?: { start: number; end: number };
    /** Subtract from End-relative BBP event times to match the drawn axis. */
    eventTimeOrigin: number;
    /** Absolute wait time subtracted from displayed coordinates, including zoom. */
    axisOrigin: number;
};

const sampleExtent = (points: { t: number }[]) => {
    let min = points[0]?.t ?? 0;
    let max = min;
    for (const p of points) {
        if (p.t < min) min = p.t;
        if (p.t > max) max = p.t;
    }
    return { min, max, span: Math.max(0, max - min) };
};

/** Preserve the measured wait. After Charge, continue that wait only when `joinBbp` is on. */
export const resolveLiveChartView = (input: {
    bbpActive: boolean;
    charged: boolean;
    livePoints: LiveRoastPoint[];
    bbpPoints: BbpPoint[];
    roastTarget: TsvPoint[];
    bbpTarget: TsvPoint[];
    bbpTargetError: boolean;
    bbpCapture?: BbpCapture | null;
    /** Default on. Off starts the charged chart at Charge and leaves the wait chart unchanged. */
    joinBbp?: boolean;
    /** The operator's BBP window. The wait chart and the reference BBP never exceed it. */
    windowSec?: number;
}): LiveChartView => {
    const maxWindow = input.windowSec ?? BBP_MAX_SECONDS;
    if (input.charged || !input.bbpActive) {
        const capture = input.bbpCapture;
        const showJoinedBbp = !(input.charged && input.joinBbp === false);
        const before = capture && showJoinedBbp ? batchBbpPoints(capture) : [];
        const targetSource = input.bbpTargetError ? [] : input.bbpTarget;
        const targetEnd = targetSource[0]?.bbpChargeOffsetSec ?? sampleExtent(targetSource).max;
        const beforeTarget = targetSource.flatMap((point) =>
            point.t >= targetEnd - maxWindow && point.t < targetEnd
                ? [{ ...point, t: point.t - targetEnd, ror: null }]
                : [],
        );
        const start = before[0]?.time ?? 0;
        const origin = capture && showJoinedBbp ? (capture.chargeMs - capture.startMs) / 1000 : 0;
        let livePoints = input.livePoints;
        if (before.length) {
            if (!livePoints.length && capture) livePoints = splitBatchBbp(capture).roastPoints;
            livePoints = [...before, ...livePoints];
        }
        return {
            livePoints,
            targetPoints: before.length ? [...beforeTarget, ...input.roastTarget] : input.roastTarget,
            xMin: Math.min(0, start),
            xMaxFloor: undefined,
            bbpRange: start < 0 ? { start, end: 0 } : undefined,
            eventTimeOrigin: origin,
            axisOrigin: origin,
        };
    }

    const source = input.bbpTargetError ? [] : input.bbpTarget;
    const lastT = input.bbpPoints.reduce(
        (latest, point) => (Number.isFinite(point.t) ? Math.max(latest, point.t) : latest),
        0,
    );
    const sourceExtent = sampleExtent(source);
    const explicitCharge = source[0]?.bbpChargeOffsetSec;
    const targetEnd =
        explicitCharge != null && Number.isFinite(explicitCharge) && explicitCharge >= sourceExtent.min
            ? explicitCharge
            : sourceExtent.max;
    const targetOrigin = Math.max(0, targetEnd - maxWindow);
    const referenceBbp = source.filter((point) => point.t >= targetOrigin && point.t <= targetEnd);
    const referenceDuration = targetEnd - targetOrigin;
    const hasReferenceBbp = referenceBbp.length > 0 && referenceDuration > 0;
    const windowSeconds = hasReferenceBbp ? Math.min(maxWindow, Math.max(referenceDuration, lastT)) : maxWindow;
    // Roll measured samples only after the BBP window; saved data stays untouched.
    const origin = Math.max(0, lastT - windowSeconds);
    const seam = lastT - origin;
    const livePoints = livePointsFromBbp(
        input.bbpPoints.flatMap((point) =>
            point.t >= origin && point.t <= lastT ? [{ ...point, t: point.t - origin }] : [],
        ),
    );
    const liveStart = livePoints[0]?.time ?? 0;
    const liveEnd = livePoints[livePoints.length - 1]?.time ?? liveStart;
    const referenceCharge = hasReferenceBbp ? windowSeconds : seam;
    const referenceShift = hasReferenceBbp ? referenceCharge - referenceDuration : 0;
    const referenceRoast = input.roastTarget.flatMap((point) =>
        point.t >= 0 ? [{ ...point, t: referenceCharge + point.t }] : [],
    );
    const targetPoints = [
        ...referenceBbp.map((point) => ({ ...point, t: point.t - targetOrigin + referenceShift, ror: null })),
        ...referenceRoast,
    ].sort((a, b) => a.t - b.t);
    // The axis spans at least the operator's BBP window, however short the reference is.
    const right = Math.max(maxWindow, sampleExtent(targetPoints).max);
    let bbpRange: LiveChartView['bbpRange'];
    if (hasReferenceBbp) bbpRange = { start: 0, end: windowSeconds };
    else if (liveEnd > liveStart) bbpRange = { start: liveStart, end: liveEnd };
    return {
        livePoints,
        targetPoints,
        xMin: 0,
        xMaxFloor: right,
        xMaxFixed: right,
        bbpRange,
        eventTimeOrigin: origin,
        axisOrigin: origin,
    };
};
