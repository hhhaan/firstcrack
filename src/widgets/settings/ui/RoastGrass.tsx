import type { GrassDay, RoastTimeStats } from '@features/roast-time-stats';
import { cn } from '@shared/lib/cn';
import { parseISO } from 'date-fns';
import { memo, type PointerEvent, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { roastTimeText, statsDayText } from './roastStatsText';
import { StatTip } from './StatTip';

export type GrassHighlight = 'month' | 'best' | 'goal' | null;

const levelClass = ['bg-surface', 'bg-grass-1', 'bg-grass-2', 'bg-grass-3', 'bg-success'] as const;
const GROW_STEP_MS = 160;

const isLit = (day: GrassDay, highlight: GrassHighlight, bestDay: string | null) =>
    highlight === null ||
    (highlight === 'month' && day.inMonth) ||
    (highlight === 'goal' && day.inGoal) ||
    (highlight === 'best' && day.day === bestDay);

/** Label for the week holding the 1st. The last two columns have no room for one. */
const monthLabels = (weeks: GrassDay[][], language: string) => {
    const monthName = new Intl.DateTimeFormat(language, { month: 'short' });
    const labels = weeks.map((week, index) => {
        const first = week.find((day) => day.day.endsWith('-01'));
        return first && index < weeks.length - 2 ? monthName.format(parseISO(first.day)) : null;
    });
    if (!labels[1] && !labels[2]) labels[0] ??= monthName.format(parseISO(weeks[0][0].day));
    return labels;
};

type WeeksProps = {
    weeks: GrassDay[][];
    bestDay: string | null;
    highlight: GrassHighlight;
    hovered: string | null;
    /** New days stay empty until the count is done. */
    settled: boolean;
};

const Weeks = memo(({ weeks, bestDay, highlight, hovered, settled }: WeeksProps) => {
    const { i18n } = useTranslation();
    const labels = useMemo(() => monthLabels(weeks, i18n.language), [weeks, i18n.language]);
    const freshDays = weeks.flat().filter((day) => day.fresh);
    // The 2px padding keeps the hover outline of the edge cells. Newest first in a reversed row, so weeks that do not fit wrap out of sight from the oldest side.
    return (
        <div className="-mx-0.5 -mb-0.5 flex h-26.25 flex-row-reverse flex-wrap content-start gap-x-0.75 gap-y-1 overflow-hidden px-0.5 pb-0.5">
            {weeks
                .map((week, index) => (
                    <div key={week[0].day} className="flex h-25.75 w-2.25 flex-col gap-0.75">
                        <span className="mb-1.25 h-3.5 w-0 whitespace-nowrap text-[11px] leading-3.5 text-muted">
                            {labels[index]}
                        </span>
                        {week.map((day) => (
                            <span
                                key={day.day}
                                data-day={day.day}
                                className={cn(
                                    'block size-2.25 shrink-0 rounded-xs transition-opacity duration-150',
                                    levelClass[day.fresh ? 0 : day.level],
                                    !isLit(day, highlight, bestDay) && 'opacity-20',
                                    hovered === day.day && 'outline-[1.5px] outline-offset-[0.5px] outline-primary',
                                )}
                            >
                                {day.fresh && settled ? (
                                    <span
                                        className={cn('grass-grow block size-full rounded-xs', levelClass[day.level])}
                                        style={{ animationDelay: `${freshDays.indexOf(day) * GROW_STEP_MS}ms` }}
                                    />
                                ) : null}
                            </span>
                        ))}
                    </div>
                ))
                .reverse()}
        </div>
    );
});
Weeks.displayName = 'Weeks';

type Tip = { day: GrassDay; x: number; y: number; align: 'left' | 'center' | 'right' };

const alignClass = { left: '-translate-x-2', center: '-translate-x-1/2', right: '-translate-x-full' } as const;

/** One year of roasting days, Monday first. */
export const RoastGrass = ({
    stats,
    highlight,
    settled,
}: {
    stats: RoastTimeStats;
    highlight: GrassHighlight;
    settled: boolean;
}) => {
    const { t, i18n } = useTranslation();
    const language = i18n.language;
    const [tip, setTip] = useState<Tip | null>(null);
    const days = useMemo(() => new Map(stats.weeks.flat().map((day) => [day.day, day])), [stats.weeks]);
    const roastedDays = useMemo(() => stats.weeks.flat().filter((day) => day.seconds > 0).length, [stats.weeks]);

    const showTip = (event: PointerEvent<HTMLDivElement>) => {
        const cell = (event.target as HTMLElement).closest<HTMLElement>('[data-day]');
        const day = cell && days.get(cell.dataset.day ?? '');
        if (!cell || !day) {
            setTip(null);
            return;
        }
        if (day === tip?.day) return;
        const frame = event.currentTarget.getBoundingClientRect();
        const box = cell.getBoundingClientRect();
        const x = box.left + box.width / 2 - frame.left;
        const align = x < frame.width / 4 ? 'left' : x > (frame.width * 3) / 4 ? 'right' : 'center';
        setTip({ day, x: align === 'right' ? x + 8 : x, y: box.top - frame.top, align });
    };

    const tipText = (day: GrassDay) =>
        [
            statsDayText(day.day, language, { weekday: true }),
            ...(day.seconds > 0 || day.batches > 0
                ? [roastTimeText(t, day.seconds, language), t('settings.tabs.stats.batchCount', { count: day.batches })]
                : [t('settings.tabs.stats.noRoast')]),
            ...(day.goalHours === null ? [] : [t('settings.tabs.stats.goalReached', { hours: day.goalHours })]),
        ].join(' · ');

    return (
        <div>
            <div
                role="img"
                aria-label={t('settings.tabs.stats.grassLabel', { count: roastedDays })}
                className="relative"
                onPointerOver={showTip}
                onPointerLeave={() => setTip(null)}
            >
                <Weeks
                    weeks={stats.weeks}
                    bestDay={stats.best?.day ?? null}
                    highlight={highlight}
                    hovered={tip?.day.day ?? null}
                    settled={settled}
                />
                {tip ? (
                    <StatTip
                        className={cn('-mt-2 -translate-y-full', alignClass[tip.align])}
                        style={{ left: tip.x, top: tip.y }}
                    >
                        {tipText(tip.day)}
                    </StatTip>
                ) : null}
            </div>
            <div className="mt-3 flex flex-wrap items-center justify-between gap-x-4 gap-y-1 text-xs leading-4 text-muted">
                {stats.totalBatches > 0 ? (
                    <span>
                        {[
                            t('settings.tabs.stats.yearDays', { count: roastedDays }),
                            ...(stats.streakWeeks > 1
                                ? [t('settings.tabs.stats.streak', { count: stats.streakWeeks })]
                                : []),
                        ].join(' · ')}
                    </span>
                ) : null}
                <span className="ml-auto flex items-center gap-1.5">
                    {t('settings.tabs.stats.less')}
                    <span className="flex gap-0.75">
                        {levelClass.map((level) => (
                            <span key={level} className={cn('size-2.25 rounded-xs', level)} />
                        ))}
                    </span>
                    {t('settings.tabs.stats.more')}
                </span>
            </div>
        </div>
    );
};
