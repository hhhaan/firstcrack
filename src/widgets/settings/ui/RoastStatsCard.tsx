import { goalProgress, type RoastTimeStats, useCountUp, wholeMinutes } from '@features/roast-time-stats';
import { cn } from '@shared/lib/cn';
import { Badge } from '@shared/ui/Badge';
import { Card } from '@shared/ui/Card';
import { CircleCheck } from 'lucide-react';
import { type ReactNode, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { type GrassHighlight, RoastGrass } from './RoastGrass';
import { roastTimeText, splitTime, statsDayText } from './roastStatsText';

const K = 'settings.tabs.stats';
const GOAL_CELLS = 10;

const Unit = ({ children }: { children: ReactNode }) => (
    <span className="ml-0.5 mr-2 text-xl font-[450] tracking-normal text-secondary last:mr-0">{children}</span>
);

/** Ten cells of the goal in progress. Dark is the last visit's total, bright is what came after. */
const GoalBar = ({ previous, current, label }: { previous: number; current: number; label: string }) => (
    <div
        role="progressbar"
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.floor(current * 100)}
        className="flex gap-1"
    >
        {Array.from({ length: GOAL_CELLS }, (_, index) => {
            const fill = (ratio: number) => `${Math.min(1, Math.max(0, ratio * GOAL_CELLS - index)) * 100}%`;
            return (
                <span key={index} className="relative h-2.5 flex-1 overflow-hidden rounded-sm bg-surface-hover">
                    <span className="absolute inset-y-0 left-0 bg-success" style={{ width: fill(current) }} />
                    <span className="absolute inset-y-0 left-0 bg-success-text" style={{ width: fill(previous) }} />
                </span>
            );
        })}
    </div>
);

const RecordCell = ({
    label,
    badge,
    value,
    note,
    onHover,
}: {
    label: string;
    badge?: ReactNode;
    value: string;
    note: string;
    onHover?: (hovering: boolean) => void;
}) => (
    <div
        className={cn('min-w-0 bg-main-bg px-4 py-4', onHover && 'transition-colors hover:bg-surface-elevated')}
        onPointerEnter={onHover && (() => onHover(true))}
        onPointerLeave={onHover && (() => onHover(false))}
    >
        <dt className="flex flex-wrap items-center gap-x-1.5 text-[13px] leading-5 text-secondary">
            {label}
            {badge}
        </dt>
        <dd className="m-0 mt-1 text-lg font-[450] leading-6.5 text-primary">{value}</dd>
        <dd className="m-0 mt-0.5 text-xs leading-4.5 text-muted">{note}</dd>
    </div>
);

export const RoastStatsCard = ({ stats }: { stats: RoastTimeStats }) => {
    const { t, i18n } = useTranslation();
    const language = i18n.language;
    const [highlight, setHighlight] = useState<GrassHighlight>(null);
    const { totalSeconds, previousSeconds, reachedGoalHours, best } = stats;
    const goalStart = goalProgress(totalSeconds).startSeconds;
    const { value, settled } = useCountUp(
        previousSeconds,
        totalSeconds,
        reachedGoalHours !== null && goalStart < totalSeconds ? goalStart : null,
    );
    const shown = splitTime(value);
    const goal = goalProgress(value, !settled);
    const gained = (wholeMinutes(totalSeconds) - wholeMinutes(previousSeconds)) * 60;
    const time = (seconds: number) => roastTimeText(t, seconds, language);
    const highlightOn = (name: GrassHighlight) => (hovering: boolean) => setHighlight(hovering ? name : null);
    const kg = stats.totalGrams / 1000;

    return (
        <Card as="section" padding="none" className="overflow-hidden">
            <div className="px-4 pt-5 pb-5">
                <div className="flex min-h-5 flex-wrap items-center justify-between gap-2">
                    <h2 className="m-0 text-sm font-[450] leading-5 text-secondary">{t(`${K}.total`)}</h2>
                    <div className="flex gap-1.5">
                        {stats.streakWeeks > 1 ? (
                            <Badge tone="good">{t(`${K}.streak`, { count: stats.streakWeeks })}</Badge>
                        ) : null}
                        {reachedGoalHours !== null && settled ? (
                            <Badge
                                tone="good"
                                className="stat-pop"
                                icon={<CircleCheck size={11} strokeWidth={1.75} aria-hidden />}
                            >
                                {t(`${K}.goalReached`, { hours: reachedGoalHours })}
                            </Badge>
                        ) : null}
                    </div>
                </div>
                <div className="mt-1 mb-4 flex flex-wrap items-center gap-x-2">
                    <p className="m-0 -ml-0.5 font-heading text-6xl font-normal leading-16 tracking-tighter text-primary">
                        {shown.hours.toLocaleString(language)}
                        <Unit>{t(`${K}.hourUnit`)}</Unit>
                        {totalSeconds > 0 ? (
                            <>
                                {shown.minutes}
                                <Unit>{t(`${K}.minuteUnit`)}</Unit>
                            </>
                        ) : null}
                    </p>
                    {stats.lastSeenDay && settled ? (
                        <p className="stat-pop m-0 mt-2 flex items-center gap-2">
                            <Badge tone="good" className="px-2.5 text-[13px] leading-5">
                                +{time(gained)}
                            </Badge>
                            <span className="text-[13px] leading-5 text-muted">
                                {t(`${K}.since`, { date: statsDayText(stats.lastSeenDay, language) })}
                            </span>
                        </p>
                    ) : null}
                </div>
                <RoastGrass stats={stats} highlight={highlight} settled={settled} />
            </div>
            <div
                className="border-t border-border px-4 py-5"
                onPointerEnter={() => setHighlight('goal')}
                onPointerLeave={() => setHighlight(null)}
            >
                <GoalBar
                    previous={goal.ratioOf(previousSeconds)}
                    current={goal.ratioOf(value)}
                    label={t(`${K}.goalLabel`, { hours: goal.goalHours })}
                />
                <div className="mt-2.5 flex justify-between gap-4 text-[13px] leading-5 text-muted">
                    <span>{t(`${K}.hours`, { hours: goal.startHours })}</span>
                    <span className="font-medium text-primary">
                        {totalSeconds === 0
                            ? t(`${K}.firstGoal`, { hours: goal.goalHours })
                            : [
                                  goal.remainingSeconds > 0
                                      ? t(`${K}.toGoal`, {
                                            hours: goal.goalHours,
                                            time: time(Math.ceil(goal.remainingSeconds / 60) * 60),
                                        })
                                      : t(`${K}.goalReached`, { hours: goal.goalHours }),
                                  ...(settled && stats.nextGoalDay
                                      ? [
                                            t(`${K}.eta`, {
                                                date: statsDayText(stats.nextGoalDay, language, { year: false }),
                                            }),
                                        ]
                                      : []),
                              ].join(' · ')}
                    </span>
                </div>
            </div>
            {stats.totalBatches === 0 ? (
                <p className="m-0 border-t border-border p-4 text-[13px] leading-5 text-muted">{t(`${K}.empty`)}</p>
            ) : (
                <dl className="m-0 grid grid-cols-2 gap-px border-t border-border bg-border @[600px]:grid-cols-4">
                    <RecordCell
                        label={t(`${K}.month`)}
                        value={time(stats.month.seconds)}
                        note={t(`${K}.batchCount`, { count: stats.month.batches })}
                        onHover={highlightOn('month')}
                    />
                    <RecordCell
                        label={t(`${K}.bestDay`)}
                        badge={
                            best?.previousSeconds && settled ? (
                                <Badge tone="good" size="sm" className="stat-pop leading-4">
                                    {t(`${K}.newRecord`)}
                                </Badge>
                            ) : null
                        }
                        value={best ? time(best.seconds) : '—'}
                        note={
                            best
                                ? best.previousSeconds
                                    ? t(`${K}.previousBest`, { time: time(best.previousSeconds) })
                                    : statsDayText(best.day, language)
                                : ''
                        }
                        onHover={highlightOn('best')}
                    />
                    <RecordCell
                        label={t(`${K}.allBatches`)}
                        value={t(`${K}.batchCount`, { count: stats.totalBatches })}
                        note={t(`${K}.average`, { time: time(totalSeconds / stats.totalBatches) })}
                    />
                    <RecordCell
                        label={t(`${K}.allWeight`)}
                        value={`${kg.toLocaleString(language, { maximumFractionDigits: kg < 100 ? 1 : 0 })}kg`}
                        note={t(`${K}.greenBasis`)}
                    />
                </dl>
            )}
        </Card>
    );
};
