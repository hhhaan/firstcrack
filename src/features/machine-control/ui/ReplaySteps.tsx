import { cn } from '@shared/lib/cn';
import { formatElapsed } from '@shared/lib/format';
import { toDisplayTempDelta } from '@shared/lib/temperature';
import type { ControlLimit } from '@shared/types/sidecar';
import { useTranslation } from 'react-i18next';
import type { ControlRole } from '../lib/controlTypes';
import { HEATER_DELIVERY_LIMIT } from '../lib/heaterDelivery';
import { actualTurningPoint } from '../lib/replay';
import { formatStepCondition, formatStepValue } from '../lib/replayDisplay';
import { type ReplayQueueInput, type ReplayQueueStep, replayApproach, replayQueue } from '../lib/replayQueue';
import type { useControlReplay } from '../model/useControlReplay';
import type { useReplayControl } from '../model/useReplayControl';
import { channelScaleLabel } from './ChannelChip';

const LATER_STEPS = 6;
const HOLD_CLS = 'text-[11px] leading-snug text-amber-600 dark:text-amber-500';

const ROLE_TONE: Record<ControlRole, string> = {
    heater: 'bg-(--color-control-heat)',
    fan: 'bg-(--color-control-fan)',
    drum: 'bg-(--color-control-drum)',
};

const Dot = ({ role }: { role: ControlRole }) => (
    <span aria-hidden="true" className={cn('size-1.5 shrink-0 rounded-full', ROLE_TONE[role])} />
);

export interface ReplayStepsProps {
    replay: Pick<ReturnType<typeof useReplayControl>, 'plan' | 'firedCount' | 'observationHold' | 'deliveryAttempt'>;
    controlReplay: Pick<ReturnType<typeof useControlReplay>, 'plan' | 'index'>;
    /** Roles Replay writes. Others keep their own control below. */
    roles: readonly ControlRole[];
    limits: Partial<Record<ControlRole, ControlLimit>>;
    /** Value each role holds now: the acknowledged command until the machine reports it. */
    values: Partial<Record<ControlRole, number | null>>;
    /** What Replay judges this batch by. */
    sample: {
        roasting: boolean;
        elapsed: number;
        bt: number | null;
        turningPoint: { temp?: number; fallback?: boolean } | null;
    };
    unit: 'C' | 'F';
}

/** What Replay holds now, what it writes next and what follows. Stands in for the locked sliders. */
export const ReplaySteps = ({ replay, controlReplay, roles, limits, values, sample, unit }: ReplayStepsProps) => {
    'use memo';
    const { t } = useTranslation();
    const afterTurningPoint = actualTurningPoint(sample.turningPoint);
    const input: ReplayQueueInput = {
        heat: replay.plan,
        heatIndex: replay.firedCount,
        control: controlReplay.plan,
        controlIndex: controlReplay.index,
        afterTurningPoint,
    };
    const queue = replayQueue(input);
    const next: ReplayQueueStep | undefined = queue[0];
    const later = queue.slice(1, 1 + LATER_STEPS);
    const more = queue.length - 1 - later.length;
    const unitOf = (role: ControlRole) => limits[role]?.unit || (role === 'heater' ? '%' : '');
    const labelOf = (role: ControlRole) => channelScaleLabel(t, role, limits[role]?.unit);

    const approach =
        next && sample.roasting && !replay.observationHold
            ? replayApproach(next, input, {
                  elapsed: sample.elapsed,
                  bt: sample.bt,
                  turningPointBt: afterTurningPoint ? (sample.turningPoint?.temp ?? null) : null,
              })
            : null;
    const left = (() => {
        if (!next || !approach) return null;
        if (next.trigger === 'bt') {
            const degrees = toDisplayTempDelta(approach.left, unit).toFixed(1);
            return t('activeRoast.replay.steps.tempLeft', { degrees });
        }
        const seconds = Math.ceil(approach.left);
        return seconds < 60
            ? t('activeRoast.replay.steps.secondsLeft', { seconds })
            : t('activeRoast.replay.steps.timeLeft', { time: formatElapsed(seconds) });
    })();
    const hold = (() => {
        if (replay.observationHold) return t('activeRoast.replay.observationHold');
        if (replay.deliveryAttempt > 1)
            return t('activeRoast.replay.deliveryRetry', {
                attempt: replay.deliveryAttempt,
                limit: HEATER_DELIVERY_LIMIT,
            });
        if (sample.roasting && next?.trigger === 'bt' && !afterTurningPoint)
            return t(`activeRoast.replay.tp.${sample.turningPoint?.fallback ? 'fallback' : 'waiting'}`);
        return null;
    })();

    return (
        <div data-testid="replay-steps" className="flex shrink-0 flex-col gap-3">
            <dl className="m-0 flex flex-col gap-1">
                {roles.map((role) => {
                    const value = values[role];
                    return (
                        <div key={role} className="flex items-baseline justify-between gap-1">
                            <dt className="flex items-center gap-1.5 text-xs font-medium text-secondary">
                                <Dot role={role} />
                                {labelOf(role)}
                            </dt>
                            <dd className="m-0 font-inconsolata text-2xl font-semibold leading-tight tracking-[-0.5px] text-primary tabular-nums">
                                {value == null ? '—' : Math.round(value)}
                                <span className="ml-0.5 text-[11px] font-normal tracking-normal text-muted">
                                    {unitOf(role)}
                                </span>
                            </dd>
                        </div>
                    );
                })}
            </dl>

            <div className="flex flex-col gap-2 rounded-lg bg-surface p-2.5 dark:bg-surface-elevated">
                {next ? (
                    <>
                        <div className="flex items-baseline justify-between gap-1 text-[11px] text-muted">
                            <span className="font-semibold">{t('activeRoast.replay.steps.next')}</span>
                            <span className="tabular-nums">
                                {left ?? (sample.roasting ? null : t('activeRoast.replay.standby'))}
                            </span>
                        </div>
                        <div className="flex flex-wrap items-baseline justify-between gap-x-1">
                            <span className="text-xs font-medium text-secondary">{labelOf(next.role)}</span>
                            <span className="ml-auto font-inconsolata text-base font-semibold text-primary tabular-nums">
                                {next.from != null && (
                                    <span className="font-normal text-muted">{formatStepValue(next.from)} → </span>
                                )}
                                {formatStepValue(next.value, unitOf(next.role))}
                            </span>
                        </div>
                        {approach?.progress != null && (
                            <div aria-hidden="true" className="h-1 overflow-hidden rounded-full bg-border-subtle">
                                <div
                                    className={cn('h-full rounded-full', ROLE_TONE[next.role])}
                                    style={{ width: `${approach.progress * 100}%` }}
                                />
                            </div>
                        )}
                        <span className="text-right font-inconsolata text-xs text-muted tabular-nums">
                            {formatStepCondition(next, unit)}
                        </span>
                    </>
                ) : (
                    <p className="m-0 text-[11px] text-muted">{t('activeRoast.replay.done')}</p>
                )}
                {hold && (
                    <p className={cn('m-0', HOLD_CLS)} role="status">
                        {hold}
                    </p>
                )}
            </div>

            {later.length > 0 && (
                <div className="flex flex-col gap-2 px-0.5">
                    <span className="text-[11px] font-semibold text-muted">{t('activeRoast.replay.steps.later')}</span>
                    <ol className="m-0 grid list-none grid-cols-[6px_1fr_auto_auto] gap-x-1.5 gap-y-2 p-0">
                        {later.map((step, position) => (
                            <li
                                // Two edited rows can share role, time and BT, so the position is part of the key.
                                key={`${step.role}:${step.t}:${step.bt}:${position}`}
                                className="col-span-4 grid grid-cols-subgrid items-center text-secondary"
                            >
                                <Dot role={step.role} />
                                <span className="truncate text-[11px]">{labelOf(step.role)}</span>
                                <span className="font-inconsolata text-[13px] text-muted tabular-nums">
                                    {formatStepCondition(step, unit)}
                                </span>
                                <span className="text-right font-inconsolata text-[13px] tabular-nums">
                                    {formatStepValue(step.value, unitOf(step.role))}
                                </span>
                            </li>
                        ))}
                    </ol>
                    {more > 0 && (
                        <span className="text-[11px] text-muted">
                            {t('activeRoast.replay.steps.more', { steps: more })}
                        </span>
                    )}
                </div>
            )}
        </div>
    );
};
