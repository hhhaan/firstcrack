import { ChartNoAxesCombined } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { formatEditTime, toDisplayBt } from '../lib/heater-events';
import {
    eventTrigger,
    isHeaterReplayEvent,
    type ReplayEvent,
    type ReplayPoint,
    referenceTimeAtBt,
} from '../lib/replay';
import { formatReplayCondition } from '../lib/replayDisplay';

const CHART_PAD = { l: 48, r: 50, t: 20, b: 28 };
const CHART_WIDTH = 480;
const CHART_HEIGHT = 260;

export const HeatStepChart = ({
    events,
    tpTime,
    btPoints,
    unit,
    heaterUnit,
    heaterMax,
    selected,
    onSelect,
}: {
    events: ReplayEvent[];
    tpTime: number;
    btPoints: ReplayPoint[];
    unit: 'C' | 'F';
    heaterUnit: string;
    heaterMax: number;
    selected: number;
    onSelect: (index: number) => void;
}) => {
    const { t } = useTranslation();
    if (events.length === 0 && btPoints.length === 0) {
        return (
            <div className="flex h-full flex-col items-center justify-center rounded-xl border border-dashed border-border bg-main-bg px-6 text-center">
                <ChartNoAxesCombined size={28} strokeWidth={1.5} className="mb-3 text-muted" aria-hidden="true" />
                <p className="m-0 text-sm font-medium text-primary">{t('heaterEventsEditor.chartEmpty')}</p>
                <p className="mt-2 mb-0 max-w-64 text-xs leading-5 text-muted">
                    {t('heaterEventsEditor.chartEmptyHint')}
                </p>
            </div>
        );
    }
    // A BT step's stored t can be stale (a new door step is 0); draw it where the reference curve reaches its BT.
    const placed = events.map((e) =>
        e.kind === 'fill_open'
            ? { ...e, t: 0 }
            : eventTrigger(e, tpTime) === 'bt'
              ? { ...e, t: referenceTimeAtBt(btPoints, e.bt, tpTime) ?? e.t }
              : e,
    );
    const heatEvents = placed.filter(isHeaterReplayEvent);
    const width = CHART_WIDTH;
    const height = CHART_HEIGHT;
    const pad = CHART_PAD;
    const maxT = Math.max(60, ...btPoints.map((p) => p.t), ...placed.map((e) => e.t), 1);
    const bts: number[] = [];
    for (const p of btPoints) {
        if (Number.isFinite(p.bt)) bts.push(p.bt);
    }
    for (const event of placed) {
        if (!isHeaterReplayEvent(event) && Number.isFinite(event.bt)) bts.push(event.bt);
    }
    const minBt = (bts.length ? Math.min(...bts) : 80) - 10;
    const maxBt = (bts.length ? Math.max(...bts) : 220) + 10;
    const heatMax = Math.max(heaterMax, ...heatEvents.map((e) => e.heater), 1);
    const innerW = width - pad.l - pad.r;
    const innerH = height - pad.t - pad.b;
    const x = (t: number) => pad.l + (t / maxT) * innerW;
    const yBt = (bt: number) => pad.t + (1 - (bt - minBt) / (maxBt - minBt || 1)) * innerH;
    const yHeat = (h: number) => pad.t + (1 - h / heatMax) * innerH;
    // ponytail: display-only centered moving average (±5 samples); step placement above still uses raw BT.
    const BT_SMOOTH_HALF = 5;
    const btPath = btPoints
        .map((p, i) => {
            const win = btPoints
                .slice(Math.max(0, i - BT_SMOOTH_HALF), i + BT_SMOOTH_HALF + 1)
                .filter((q) => Number.isFinite(q.bt));
            const bt = win.length ? win.reduce((s, q) => s + q.bt, 0) / win.length : p.bt;
            return `${i === 0 ? 'M' : 'L'}${x(p.t)} ${yBt(bt)}`;
        })
        .join(' ');
    const heatPath =
        heatEvents.length === 0
            ? ''
            : `M${x(heatEvents[0].t)} ${yHeat(heatEvents[0].heater)}${heatEvents
                  .slice(1)
                  .map((e) => ` H${x(e.t)} V${yHeat(e.heater)}`)
                  .join('')} H${x(maxT)}`;

    return (
        <div className="flex h-full min-h-0 flex-col">
            <div className="mb-2 flex flex-wrap gap-x-4 gap-y-1 text-[11px] font-semibold text-secondary">
                <span className="inline-flex items-center gap-1.5">
                    <span className="h-0.5 w-4 bg-(--color-sensor-bt)" />
                    {t('heaterEventsEditor.chartBt')} (°{unit})
                </span>
                <span className="inline-flex items-center gap-1.5">
                    <span className="h-0.5 w-4 bg-(--color-control-heat)" />
                    {t('heaterEventsEditor.chartHeat')} ({heaterUnit})
                </span>
            </div>
            {btPoints.length === 0 && (
                <p className="mt-0 mb-2 text-xs leading-5 text-muted">{t('heaterEventsEditor.chartNoBt')}</p>
            )}
            <svg
                viewBox={`0 0 ${width} ${height}`}
                className="min-h-0 flex-1 w-full"
                role="group"
                aria-label={t('heaterEventsEditor.chartHeat')}
            >
                {[0, 0.5, 1].map((ratio) => (
                    <g key={ratio}>
                        <line
                            x1={pad.l}
                            x2={width - pad.r}
                            y1={yHeat(ratio * heatMax)}
                            y2={yHeat(ratio * heatMax)}
                            stroke="var(--color-chart-grid)"
                        />
                        <text
                            x={pad.l - 6}
                            y={yHeat(ratio * heatMax) + 4}
                            textAnchor="end"
                            fill="var(--color-chart-axis-label)"
                            fontSize="11"
                        >
                            {Math.round(ratio * heatMax)}
                            {heaterUnit}
                        </text>
                        <text
                            x={width - pad.r + 6}
                            y={yHeat(ratio * heatMax) + 4}
                            fill="var(--color-chart-axis-label)"
                            fontSize="11"
                        >
                            {Math.round(toDisplayBt(minBt + ratio * (maxBt - minBt), unit))}°
                        </text>
                        <text
                            x={x(ratio * maxT)}
                            y={height - 6}
                            textAnchor="middle"
                            fill="var(--color-chart-axis-label)"
                            fontSize="11"
                        >
                            {formatEditTime(ratio * maxT)}
                        </text>
                    </g>
                ))}
                {btPath && <path d={btPath} fill="none" stroke="var(--color-sensor-bt)" strokeWidth="1.6" />}
                {events.length > 0 && (
                    <path
                        d={heatPath}
                        fill="none"
                        stroke="var(--color-control-heat)"
                        strokeWidth="1.2"
                        strokeDasharray="4 3"
                    />
                )}
                {placed.map(
                    (e) =>
                        !isHeaterReplayEvent(e) && (
                            <g key={`${e.kind}-guide`}>
                                <line
                                    x1={x(e.t)}
                                    x2={x(e.t)}
                                    y1={pad.t}
                                    y2={height - pad.b}
                                    stroke="var(--color-primary)"
                                    strokeDasharray="3 3"
                                />
                                <text
                                    x={x(e.t) + 5}
                                    y={pad.t + 10}
                                    textAnchor={x(e.t) > width - pad.r - 80 ? 'end' : 'start'}
                                    dx={x(e.t) > width - pad.r - 80 ? -10 : 0}
                                    fill="var(--color-primary)"
                                    fontSize="11"
                                    fontWeight="600"
                                >
                                    {t(
                                        e.kind === 'fill_open'
                                            ? 'heaterEventsEditor.fillOpen'
                                            : 'heaterEventsEditor.dischargeOpen',
                                    )}
                                </text>
                            </g>
                        ),
                )}
                {placed.map((e, i) => (
                    <g
                        key={`${e.t}-${e.heater}-${i}`}
                        className="cursor-pointer"
                        role="button"
                        tabIndex={0}
                        aria-label={`${formatReplayCondition(e, eventTrigger(e, tpTime), unit)}, ${isHeaterReplayEvent(e) ? `${e.heater}${heaterUnit}` : t(e.kind === 'fill_open' ? 'heaterEventsEditor.fillOpen' : 'heaterEventsEditor.dischargeOpen')}`}
                        onKeyDown={(event) => {
                            if (event.key === 'Enter' || event.key === ' ') {
                                event.preventDefault();
                                onSelect(i);
                            }
                        }}
                        onClick={() => onSelect(i)}
                    >
                        <circle
                            cx={x(e.t)}
                            cy={isHeaterReplayEvent(e) ? yHeat(e.heater) : yBt(e.bt)}
                            r="12"
                            fill="transparent"
                        />
                        <circle
                            cx={x(e.t)}
                            cy={isHeaterReplayEvent(e) ? yHeat(e.heater) : yBt(e.bt)}
                            r={i === selected ? 5 : 3.5}
                            fill={i === selected ? 'var(--color-control-heat)' : 'var(--color-main-bg)'}
                            stroke="var(--color-control-heat)"
                            strokeWidth="1.5"
                        />
                    </g>
                ))}
            </svg>
        </div>
    );
};
