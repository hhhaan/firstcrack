import { useActiveWorkspace } from '@entities/organization';
import type { PlanBatchHandoff } from '@shared/types/database.types';
import { Button } from '@shared/ui/Button';
import { IconButton } from '@shared/ui/IconButton';
import { PageHeader } from '@shared/ui/PageHeader';
import { SegmentedControl } from '@shared/ui/SegmentedControl';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useScheduleNav } from './hooks/useScheduleNav';
import type { ViewMode } from './lib';
import { MonthView } from './MonthView';
import { ScheduleDayView } from './ScheduleDayView';
import { WeekView } from './WeekView';

const ViewToggle = ({ view, onChange }: { view: ViewMode; onChange: (v: ViewMode) => void }) => {
    const { t } = useTranslation();
    return (
        <SegmentedControl
            value={view}
            onValueChange={onChange}
            options={(['day', 'week', 'month'] as ViewMode[]).map((v) => ({
                value: v,
                label: t(`schedule.viewToggle.${v}`),
            }))}
        />
    );
};

interface ScheduleProps {
    onStartBatch: (handoff: PlanBatchHandoff) => void;
}

export const Schedule = ({ onStartBatch }: ScheduleProps) => {
    const { workspaceOwnerId: userId } = useActiveWorkspace();
    const { view, setView, selectedDate, handleSelectDay, handleNav, navLabel, isTodaySelected, goToday } =
        useScheduleNav();
    const { t } = useTranslation();

    return (
        <div className="mx-auto flex min-h-0 w-full max-w-[1280px] flex-1 flex-col overflow-hidden px-6 py-8 sm:px-8">
            <PageHeader title={t('schedule.title')} actions={<ViewToggle view={view} onChange={setView} />} />
            <div
                className={`flex min-h-0 flex-col overflow-hidden rounded-2xl border border-border bg-main-bg ${view === 'day' ? '' : 'flex-1'}`}
            >
                <div className="flex shrink-0 flex-wrap items-center gap-4 border-b border-divider px-6 py-4">
                    <div className="flex items-center gap-2">
                        <IconButton onClick={() => handleNav(-1)} variant="surface" size="sm">
                            <ChevronLeft size={14} strokeWidth={2} />
                        </IconButton>
                        <span className="text-[13px] font-semibold text-primary min-w-[160px] text-center">
                            {navLabel}
                        </span>
                        <IconButton onClick={() => handleNav(1)} variant="surface" size="sm">
                            <ChevronRight size={14} strokeWidth={2} />
                        </IconButton>
                        {!isTodaySelected && (
                            <Button onClick={goToday} variant="secondary" size="sm">
                                {t('schedule.today')}
                            </Button>
                        )}
                    </div>
                </div>

                {view === 'day' && (
                    <ScheduleDayView selectedDate={selectedDate} userId={userId} onStartBatch={onStartBatch} />
                )}
                {view === 'week' && (
                    <WeekView selectedDate={selectedDate} userId={userId} onSelectDay={handleSelectDay} />
                )}
                {view === 'month' && (
                    <MonthView selectedDate={selectedDate} userId={userId} onSelectDay={handleSelectDay} />
                )}
            </div>
        </div>
    );
};
