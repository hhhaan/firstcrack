import type { DayPlanSummary } from '@entities/plan';
import { useWeekSummary } from '@entities/plan';
import { getDateFnsLocale } from '@shared/i18n';
import { EMPTY_ARRAY } from '@shared/lib/empty';
import { eachDayOfInterval, endOfWeek, format, isSameDay, isToday, startOfWeek } from 'date-fns';
import { useTranslation } from 'react-i18next';
import { DayBatchPreview } from './DayBatchPreview';
import { toDateKey } from './lib';

export const WeekView = ({
    selectedDate,
    userId,
    onSelectDay,
}: {
    selectedDate: Date;
    userId: string;
    onSelectDay: (d: Date) => void;
}) => {
    const weekStart = startOfWeek(selectedDate, { weekStartsOn: 1 });
    const { data: summaries = EMPTY_ARRAY } = useWeekSummary(userId, weekStart);
    const summaryByDate = new Map(summaries.map((s) => [s.date, s]));
    const days = eachDayOfInterval({ start: weekStart, end: endOfWeek(weekStart, { weekStartsOn: 1 }) });

    return (
        <div className="flex-1 overflow-hidden px-6 py-4">
            <div className="flex gap-2 h-full">
                {days.map((day) => {
                    const key = toDateKey(day);
                    const summary = summaryByDate.get(key);
                    return (
                        <WeekDayColumn
                            key={key}
                            day={day}
                            summary={summary}
                            isSelected={isSameDay(day, selectedDate)}
                            onSelect={() => onSelectDay(day)}
                        />
                    );
                })}
            </div>
        </div>
    );
};

const WeekDayColumn = ({
    day,
    summary,
    isSelected,
    onSelect,
}: {
    day: Date;
    summary: DayPlanSummary | undefined;
    isSelected: boolean;
    onSelect: () => void;
}) => {
    const { t } = useTranslation();
    const today = isToday(day);
    const batches = summary?.batches ?? [];

    return (
        <div
            role="button"
            tabIndex={0}
            aria-label={format(day, 'PPPP', { locale: getDateFnsLocale() })}
            aria-describedby={`week-day-${toDateKey(day)}-batches`}
            aria-pressed={isSelected}
            aria-current={today ? 'date' : undefined}
            onClick={onSelect}
            onKeyDown={(event) => {
                if (event.key !== 'Enter' && event.key !== ' ') return;
                event.preventDefault();
                onSelect();
            }}
            className={`
                flex-1 basis-0 min-w-0 flex flex-col rounded-xl cursor-pointer transition-colors duration-100
                focus-visible:outline-2 focus-visible:outline-(--color-primary) focus-visible:-outline-offset-2
                ${isSelected ? 'bg-primary/5' : 'bg-main-bg'}
            `}
        >
            <div className="px-3 py-2.5">
                <div className="flex items-center gap-1.5">
                    <span
                        className={`
                        text-[11px] font-medium w-5 h-5 flex items-center justify-center rounded-full shrink-0
                        ${today ? 'bg-action text-on-action' : 'text-muted'}
                    `}
                    >
                        {format(day, 'd')}
                    </span>
                    <span className="text-[11px] text-muted">{format(day, 'eee', { locale: getDateFnsLocale() })}</span>
                </div>
            </div>
            <div
                id={`week-day-${toDateKey(day)}-batches`}
                className="px-2 py-2 flex-1 flex flex-col gap-0.5 overflow-hidden"
            >
                {batches.length === 0 ? (
                    <span className="text-[11px] text-muted/40 select-none px-1">—</span>
                ) : (
                    <>
                        <div className="text-[11px] font-semibold text-secondary leading-tight px-1">
                            {t('schedule.weekDay.batchCount', { count: batches.length })}
                        </div>
                        <DayBatchPreview batches={batches} maxLines={3} compact />
                    </>
                )}
            </div>
        </div>
    );
};
