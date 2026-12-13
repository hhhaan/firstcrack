import { getDateFnsLocale, i18n } from '@shared/i18n';
import { useNavigationStore } from '@shared/store/navigation';
import { addDays, addMonths, addWeeks, endOfWeek, format, isToday, startOfWeek } from 'date-fns';
import { useCallback, useEffect } from 'react';

export const useScheduleNav = () => {
    const view = useNavigationStore((state) => state.scheduleView);
    const setView = useNavigationStore((state) => state.setScheduleView);
    const savedDate = useNavigationStore((state) => state.scheduleDate);
    const selectedDate = savedDate ?? new Date();
    const setSelectedDate = useNavigationStore((state) => state.setScheduleDate);

    useEffect(() => {
        if (!savedDate) setSelectedDate(new Date());
    }, [savedDate, setSelectedDate]);

    const handleSelectDay = useCallback(
        (d: Date) => {
            setSelectedDate(d);
            setView('day');
        },
        [setSelectedDate, setView],
    );

    const handleNav = useCallback(
        (dir: 1 | -1) => {
            const date = useNavigationStore.getState().scheduleDate ?? new Date();
            setSelectedDate(
                view === 'day' ? addDays(date, dir) : view === 'week' ? addWeeks(date, dir) : addMonths(date, dir),
            );
        },
        [view, setSelectedDate],
    );

    const navLabel = (() => {
        if (view === 'day') return format(selectedDate, i18n.t('schedule.dateFormat'), { locale: getDateFnsLocale() });
        if (view === 'week') {
            const ws = startOfWeek(selectedDate, { weekStartsOn: 1 });
            const we = endOfWeek(selectedDate, { weekStartsOn: 1 });
            const fmt = i18n.t('schedule.weekDateFormat');
            return `${format(ws, fmt)} – ${format(we, fmt)}`;
        }
        return format(selectedDate, i18n.t('schedule.monthFormat'), { locale: getDateFnsLocale() });
    })();

    const isTodaySelected = isToday(selectedDate);

    const goToday = useCallback(() => {
        setSelectedDate(new Date());
    }, [setSelectedDate]);

    return { view, setView, selectedDate, handleSelectDay, handleNav, navLabel, isTodaySelected, goToday };
};
