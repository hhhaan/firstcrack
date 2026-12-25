import { goalProgress, type RoastTimeStats, useCountUp, wholeMinutes } from '@features/roast-time-stats';
import { cn } from '@shared/lib/cn';
import { Card } from '@shared/ui/Card';
import { CircleCheck } from 'lucide-react';
import { type ReactNode, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { type GrassHighlight, RoastGrass } from './RoastGrass';
import { roastTimeText, splitTime, statsDayText } from './roastStatsText';
import { StatTip } from './StatTip';

const K = 'settings.tabs.stats';

const Unit = ({ children }: { children: ReactNode }) => (
    <span className="ml-0.75 mr-2.5 text-lg font-[450] tracking-[0.24px] text-secondary last:mr-0">{children}</span>
);

const GoalBar = ({ ratio, label }: { ratio: number; label: string }) => (
    <div
        role="progressbar"
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.floor(ratio * 100)}
        className="h-2 overflow-hidden rounded-full bg-surface"
    >
        <div className="h-full rounded-full bg-success" style={{ width: `${ratio * 100}%` }} />
    </div>
);

const Record = ({
    label,
    fresh,
    value,
    note,
    onHover,
}: {
    label: string;
    /** Shown beside the label when the record is new. */
    fresh?: string | null;
    value: string;
    /** Shown on hover, always read by screen readers. */
    note: string;
    onHover?: (hovering: boolean) => void;
}) => (
    <div
        className="group relative min-w-0"
        onPointerEnter={onHover && (() => onHover(true))}
        onPointerLeave={onHover && (() => onHover(false))}
    >
        <dt className="text-xs leading-4 text-muted">
            {label}
            {fresh ? <span className="stat-pop ml-1.5 inline-block font-medium text-success-text">{fresh}</span> : null}
        </dt>
        <dd className="m-0 mt-1 text-base font-medium leading-6 text-primary">{value}</dd>
        <dd className="m-0">
            <StatTip className="bottom-full left-0 mb-2 opacity-0 transition-opacity duration-150 group-last:right-0 group-last:left-auto group-hover:opacity-100">
                {note}
            </StatTip>
        </dd>
    </div>
);

export const RoastStatsCard = ({ stats }: { stats: RoastTimeStats }) => {
    const { t, i18n } = useTranslation();
    const language = i18n.language;
    const [highlight, setHighlight] = useState<GrassHighlight>(null);
    const { totalSeconds, totalBatches, previousSeconds, reachedGoalHours, best } = stats;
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
    const weight = (grams: number) =>
        `${(grams / 1000).toLocaleString(language, { maximumFractionDigits: grams < 100_000 ? 1 : 0 })}kg`;
    const highlightOn = (name: GrassHighlight) => (hovering: boolean) => setHighlight(hovering ? name : null);

    return (
        // 22px padding leaves the 53 weeks exactly the width of the bar and the records.
        <Card as="section" padding="none" className="p-5.5">
            <h2 className="m-0 text-sm font-[450] leading-5 text-secondary">{t(`${K}.total`)}</h2>
            <div className="mt-1 flex flex-wrap items-end justify-between gap-x-4 gap-y-1">
                {/* The app-wide "tnum" spreads large digits too far apart. */}
                <p className="m-0 -ml-0.5 font-heading text-5xl font-normal leading-14 tracking-[-0.02em] text-primary [font-feature-settings:'tnum'_0]">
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
                    <p className="stat-pop m-0 flex flex-col items-end pb-1.75">
                        <span className="text-base font-medium leading-6 text-success-text">+{time(gained)}</span>
                        <span
                            className={cn(
                                'flex items-center gap-1 text-xs leading-4',
                                reachedGoalHours === null ? 'text-muted' : 'text-success-text',
                            )}
                        >
                            {reachedGoalHours === null ? (
                                t(`${K}.since`, { date: statsDayText(stats.lastSeenDay, language) })
                            ) : (
                                <>
                                    <CircleCheck size={13} strokeWidth={1.75} aria-hidden />
                                    {t(`${K}.goalReached`, { hours: reachedGoalHours })}
                                </>
                            )}
                        </span>
                    </p>
                ) : null}
            </div>
            <div className="mt-4" onPointerEnter={() => setHighlight('goal')} onPointerLeave={() => setHighlight(null)}>
                <GoalBar ratio={goal.ratioOf(value)} label={t(`${K}.goalLabel`, { hours: goal.goalHours })} />
                <div className="mt-2 flex justify-between gap-4 text-[13px] leading-5 text-muted">
                    <span className="text-primary">
                        {totalSeconds === 0
                            ? t(`${K}.firstGoal`, { hours: goal.goalHours })
                            : goal.remainingSeconds > 0
                              ? t(`${K}.toGoal`, {
                                    hours: goal.goalHours,
                                    time: time(Math.ceil(goal.remainingSeconds / 60) * 60),
                                })
                              : t(`${K}.goalReached`, { hours: goal.goalHours })}
                    </span>
                    {settled && stats.nextGoalDay ? (
                        <span>
                            {t(`${K}.eta`, { date: statsDayText(stats.nextGoalDay, language, { year: false }) })}
                        </span>
                    ) : null}
                </div>
            </div>
            <div className="mt-8">
                <RoastGrass stats={stats} highlight={highlight} settled={settled} />
            </div>
            {totalBatches === 0 ? (
                <p className="m-0 mt-6 border-t border-border pt-5 text-[13px] leading-5 text-muted">
                    {t(`${K}.empty`)}
                </p>
            ) : (
                <dl className="m-0 mt-6 grid grid-cols-2 gap-4 border-t border-border pt-5 @[600px]:grid-cols-4">
                    <Record
                        label={t(`${K}.month`)}
                        value={time(stats.month.seconds)}
                        note={t(`${K}.batchCount`, { count: stats.month.batches })}
                        onHover={highlightOn('month')}
                    />
                    <Record
                        label={t(`${K}.bestDay`)}
                        fresh={best?.previousSeconds && settled ? t(`${K}.newRecord`) : null}
                        value={best ? time(best.seconds) : '—'}
                        note={
                            best
                                ? [
                                      statsDayText(best.day, language),
                                      best.previousSeconds
                                          ? t(`${K}.previousBest`, { time: time(best.previousSeconds) })
                                          : t(`${K}.batchCount`, { count: best.batches }),
                                  ].join(' · ')
                                : t(`${K}.noRoast`)
                        }
                        onHover={highlightOn('best')}
                    />
                    <Record
                        label={t(`${K}.allBatches`)}
                        value={totalBatches.toLocaleString(language)}
                        note={t(`${K}.average`, { value: time(totalSeconds / totalBatches) })}
                    />
                    <Record
                        label={t(`${K}.allWeight`)}
                        value={weight(stats.totalGrams)}
                        note={t(`${K}.average`, { value: weight(stats.totalGrams / totalBatches) })}
                    />
                </dl>
            )}
        </Card>
    );
};
