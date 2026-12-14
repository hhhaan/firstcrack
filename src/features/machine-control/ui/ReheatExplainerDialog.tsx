import { formatTemp, tempUnitLabel, toDisplayTempDelta } from '@shared/lib/temperature';
import { Button } from '@shared/ui/Button';
import { ModalShell } from '@shared/ui/modal-shell/ModalShell';
import { modalPanel } from '@shared/ui/modal-shell/modalPanel';
import { type PointerEvent, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { SECOND_FALL_C } from '../lib/reheatIgnition';
import type { MachineControlComposition } from '../model/useMachineControlComposition';
import { ReheatFields } from './ReheatFields';

const WIDTH = 560;
const X0 = 40;
const X1 = 513;
/** Where the example BT confirms its rebound, falls 2°C under the peak, and reaches the reheat BT. */
const X_LOW = 108;
const X_REBOUND = 124;
const X_PEAK = 257;
const X_FALL = 323;
const X_FIRE = 400;
const TARGET_Y = 86;
const HEAT_OFF_Y = 265;
const HEAT_ON_Y = 230;
const DURATION_MS = 5200;

/** One drawn wait, as cubic segments: first fall, rebound, second fall, then the rise the heat causes. */
const SEGMENTS = [
    [40, 57, 60, 115, 85, 190, 108, 190],
    [108, 190, 150, 190, 190, 67, 257, 67],
    [257, 67, 285, 67, 305, 69, 323, 73],
    [323, 73, 350, 78, 375, 83, 400, 86],
    [400, 86, 430, 92, 455, 75, 513, 20],
] as const;

const cubic = (a: number, b: number, c: number, d: number, t: number) =>
    (1 - t) ** 3 * a + 3 * (1 - t) ** 2 * t * b + 3 * (1 - t) * t ** 2 * c + t ** 3 * d;

const CURVE = SEGMENTS.flatMap(([ax, ay, bx, by, cx, cy, dx, dy]) =>
    Array.from({ length: 41 }, (_, i) => ({ x: cubic(ax, bx, cx, dx, i / 40), y: cubic(ay, by, cy, dy, i / 40) })),
);
const CURVE_PATH = `M${CURVE.map(({ x, y }) => `${x.toFixed(1)},${y.toFixed(1)}`).join(' L')}`;

const yAt = (x: number) => {
    const next = CURVE.findIndex((point) => point.x >= x);
    if (next <= 0) return CURVE[0].y;
    const a = CURVE[next - 1];
    const b = CURVE[next];
    return b.x === a.x ? b.y : a.y + ((x - a.x) / (b.x - a.x)) * (b.y - a.y);
};

/** The drawing's BT scale, pinned so the reheat BT line reads as the reheat BT. */
const btAt = (y: number, targetC: number) => targetC + (TARGET_Y - y) * (7 / 19);

/** The picture plays by itself the first time the dialog opens. After that only the button plays it. */
let playedOnce = false;

const STAGE_KEYS = ['trough', 'peak', 'fall', 'applied'] as const;
const SEGMENT_ENDS = [X0, X_REBOUND, X_FALL, X_FIRE, X1];

/**
 * Reheat settings with the picture of when they fire: BT falls after Drop, rebounds on the drum's
 * own heat, and the heat is written on the second fall once BT is at or under the reheat BT.
 * The picture carries the reheat BT and heat that are set, and no numbers for what is not set.
 */
export const ReheatExplainerDialog = ({
    reheat,
    unit,
    disabled,
    onClose,
}: {
    reheat: MachineControlComposition['reheat'];
    unit: 'C' | 'F';
    disabled: boolean;
    onClose: () => void;
}) => {
    const { t } = useTranslation();
    const [x, setX] = useState(() => (playedOnce ? X1 : X0));
    /** Counts plays. null = stopped where the pointer left it. */
    const [run, setRun] = useState<number | null>(() => (playedOnce ? null : 0));

    useEffect(() => {
        if (run == null) return;
        playedOnce = true;
        let frame = 0;
        const started = performance.now();
        const tick = (now: number) => {
            const progress = Math.min(1, (now - started) / DURATION_MS);
            setX(X0 + progress * (X1 - X0));
            if (progress < 1) frame = requestAnimationFrame(tick);
        };
        frame = requestAnimationFrame(tick);
        return () => cancelAnimationFrame(frame);
    }, [run]);

    const scrub = (event: PointerEvent<SVGSVGElement>) => {
        const box = event.currentTarget.getBoundingClientRect();
        if (box.width === 0) return;
        setRun(null);
        setX(Math.min(X1, Math.max(X0, ((event.clientX - box.left) / box.width) * WIDTH)));
    };

    const y = yAt(x);
    const targetC = reheat.resolvedBt;
    const heat = reheat.heater == null ? null : `${reheat.heater}${reheat.bounds.unit}`;
    const on = x >= X_FIRE;
    const stage = on ? 3 : x >= X_FALL ? 2 : x >= X_REBOUND ? 1 : 0;
    const delta = `${Number(toDisplayTempDelta(SECOND_FALL_C, unit).toFixed(1))}${tempUnitLabel(unit)}`;
    const mark = (shown: boolean) => `transition-opacity duration-200 ${shown ? 'opacity-100' : 'opacity-0'}`;

    return (
        <ModalShell
            onClose={onClose}
            labelledBy="reheat-explainer-title"
            contentClassName={`${modalPanel.formMd} p-7`}
            // The focus-mode chart sits at z-9999. A lower portal would leave this behind it.
            overlayClassName="!z-[10000]"
            data-testid="reheat-explainer"
        >
            <div className="flex items-baseline justify-between gap-4">
                <h2 id="reheat-explainer-title" className="m-0 text-lg font-semibold text-primary">
                    {t('machines.reheat.explainer.title')}
                </h2>
                <div className="flex gap-3.5 whitespace-nowrap text-[13px] text-muted tabular-nums">
                    {targetC != null && (
                        <span>
                            BT{' '}
                            <b className="font-semibold text-(--color-sensor-bt)">
                                {formatTemp(btAt(y, targetC), unit)}
                            </b>
                        </span>
                    )}
                    {heat != null && (
                        <span>
                            {t('machines.reheat.explainer.heat')}{' '}
                            <b className="font-semibold text-(--color-control-heat)">
                                {on ? heat : `0${reheat.bounds.unit}`}
                            </b>
                        </span>
                    )}
                </div>
            </div>

            <svg
                viewBox={`0 0 ${WIDTH} 300`}
                aria-hidden="true"
                className="mt-3.5 block h-auto w-full cursor-ew-resize touch-none select-none text-[11px]"
                onPointerDown={(event) => {
                    event.currentTarget.setPointerCapture(event.pointerId);
                    scrub(event);
                }}
                onPointerMove={(event) => {
                    if (event.buttons) scrub(event);
                }}
            >
                <defs>
                    <clipPath id="reheat-explainer-reveal">
                        <rect x={X0 - 4} y="0" width={x - X0 + 4} height="300" />
                    </clipPath>
                </defs>
                <line x1={X0} y1="200" x2="528" y2="200" stroke="var(--color-border)" />
                <line x1={X0} y1={HEAT_OFF_Y} x2="528" y2={HEAT_OFF_Y} stroke="var(--color-border)" />

                <line
                    x1={X0}
                    y1={TARGET_Y}
                    x2="528"
                    y2={TARGET_Y}
                    stroke="var(--color-sensor-bt-target)"
                    strokeWidth="1.25"
                    strokeDasharray="5 4"
                />
                <text x="64" y={TARGET_Y - 6} fill="var(--color-sensor-bt)">
                    {targetC == null
                        ? t('machines.reheat.btCaption')
                        : t('machines.reheat.resolvedBt', { bt: formatTemp(targetC, unit) })}
                </text>

                <path
                    d={CURVE_PATH}
                    fill="none"
                    stroke="var(--color-strong-border)"
                    strokeWidth="1.5"
                    strokeDasharray="2 5"
                />
                <g clipPath="url(#reheat-explainer-reveal)">
                    <path
                        d={CURVE_PATH}
                        fill="none"
                        stroke="var(--color-sensor-bt)"
                        strokeWidth="2.5"
                        strokeLinecap="round"
                    />
                    <path
                        d={`M${X_FIRE},${HEAT_OFF_Y} L${X_FIRE},${HEAT_ON_Y} L${X1},${HEAT_ON_Y} L${X1},${HEAT_OFF_Y} Z`}
                        fill="var(--color-control-heat-area)"
                    />
                    <path
                        d={`M${X0},${HEAT_OFF_Y} L${X_FIRE},${HEAT_OFF_Y} L${X_FIRE},${HEAT_ON_Y} L${X1},${HEAT_ON_Y}`}
                        fill="none"
                        stroke="var(--color-control-heat)"
                        strokeWidth="2.5"
                        strokeLinejoin="round"
                    />
                </g>
                <text x={X0} y={HEAT_OFF_Y - 7} fill="var(--color-muted)">
                    {t('machines.reheat.explainer.heat')}
                </text>

                <g className={mark(x >= X_LOW)}>
                    <circle
                        cx={X_LOW}
                        cy="190"
                        r="4"
                        fill="var(--color-main-bg)"
                        stroke="var(--color-sensor-bt)"
                        strokeWidth="2"
                    />
                    <text x="126" y="204" fill="var(--color-secondary)">
                        {t('machines.reheat.explainer.lowest')}
                    </text>
                </g>
                <g className={mark(x >= X_PEAK)}>
                    <circle
                        cx={X_PEAK}
                        cy="67"
                        r="4"
                        fill="var(--color-main-bg)"
                        stroke="var(--color-sensor-bt)"
                        strokeWidth="2"
                    />
                    <text x={X_PEAK} y="54" textAnchor="middle" fill="var(--color-secondary)">
                        {t('machines.reheat.explainer.peak')}
                    </text>
                </g>
                <g className={mark(x >= X_FALL)}>
                    <circle
                        cx={X_FALL}
                        cy="73"
                        r="4"
                        fill="var(--color-main-bg)"
                        stroke="var(--color-sensor-bt)"
                        strokeWidth="2"
                    />
                    <text x="318" y="58" fill="var(--color-secondary)">
                        {t('machines.reheat.explainer.fellBy', { delta })}
                    </text>
                </g>
                <g className={mark(on)}>
                    <line
                        x1={X_FIRE}
                        y1="92"
                        x2={X_FIRE}
                        y2="226"
                        stroke="var(--color-control-heat)"
                        strokeWidth="1.25"
                        strokeDasharray="3 3"
                    />
                    <path
                        d={`M${X_FIRE},${TARGET_Y} L522,111`}
                        fill="none"
                        stroke="var(--color-muted)"
                        strokeWidth="1.5"
                        strokeDasharray="3 5"
                    />
                    <text x="524" y="127" textAnchor="end" fill="var(--color-muted)">
                        {t('machines.reheat.explainer.withoutHeat')}
                    </text>
                    <text x="408" y="222" fill="var(--color-control-heat)" fontWeight="600">
                        {t('machines.reheat.explainer.heat')} {heat}
                    </text>
                </g>

                <circle
                    cx={x}
                    cy={y}
                    r="5.5"
                    fill="var(--color-sensor-bt)"
                    stroke="var(--color-main-bg)"
                    strokeWidth="2.5"
                />

                {SEGMENT_ENDS.slice(0, -1).map((start, index) => (
                    <line
                        key={start}
                        x1={start + 2}
                        y1="280"
                        x2={SEGMENT_ENDS[index + 1] - 3}
                        y2="280"
                        strokeWidth="3"
                        strokeLinecap="round"
                        stroke={
                            index === stage
                                ? 'var(--color-primary)'
                                : index < stage
                                  ? 'var(--color-strong-border)'
                                  : 'var(--color-border)'
                        }
                    />
                ))}
                <text x={X0} y="298" fill="var(--color-muted)">
                    {t('machines.reheat.explainer.drop')}
                </text>
                <text x={X1} y="298" textAnchor="end" fill="var(--color-muted)">
                    {t('machines.reheat.explainer.nextCharge')}
                </text>
            </svg>

            <div className="mt-3 min-h-16.5" data-testid="reheat-explainer-stage">
                <b className="block text-base font-semibold text-primary">
                    {t(`machines.reheat.status.${STAGE_KEYS[stage]}`)}
                </b>
                <span className="text-sm text-secondary">
                    {t(`machines.reheat.explainer.stage.${STAGE_KEYS[stage]}`, { delta })}
                </span>
            </div>

            <div className="mt-2 grid grid-cols-[1.3fr_1fr_1fr] items-center gap-x-5 gap-y-2 border-border border-t pt-4">
                <ReheatFields reheat={reheat} unit={unit} disabled={disabled} />
            </div>

            <div className="mt-5 flex items-center justify-between gap-4">
                <p className="m-0 text-xs text-muted">{t('machines.reheat.explainer.scrubHint')}</p>
                <div className="flex shrink-0 gap-2">
                    <Button
                        variant="secondary"
                        size="sm"
                        shape="rect"
                        onClick={() => setRun((count) => (count ?? 0) + 1)}
                    >
                        {t('machines.reheat.explainer.playAgain')}
                    </Button>
                    <Button size="sm" shape="rect" onClick={onClose} data-autofocus>
                        {t('common.confirm')}
                    </Button>
                </div>
            </div>
        </ModalShell>
    );
};
