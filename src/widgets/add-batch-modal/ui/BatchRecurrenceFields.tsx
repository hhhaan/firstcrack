import type { RecurrenceInterval } from '@shared/lib/rrule';
import { Chip } from '@shared/ui/Chip';
import { sectionLabelCls } from '@shared/ui/form-styles';
import { AlertTriangle } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { RECURRENCE_OPTIONS } from '../lib/types';

type Props = {
    recurringInterval: RecurrenceInterval | null;
    recurringHorizonShort: { neededKg: string; availableKg: string } | null;
    onRecurringIntervalChange: (v: RecurrenceInterval | null) => void;
};

export const BatchRecurrenceFields = ({
    recurringInterval,
    recurringHorizonShort,
    onRecurringIntervalChange,
}: Props) => {
    const { t } = useTranslation();

    return (
        <div>
            <div className={sectionLabelCls}>{t('addBatchModal.recurrence')}</div>
            <div className="flex flex-wrap gap-1">
                <Chip selected={recurringInterval === null} onClick={() => onRecurringIntervalChange(null)}>
                    {t('addBatchModal.none')}
                </Chip>
                {RECURRENCE_OPTIONS.map(({ value }) => (
                    <Chip
                        key={value}
                        selected={recurringInterval === value}
                        onClick={() => onRecurringIntervalChange(value)}
                    >
                        {t(`schedule.recurrence.${value}`)}
                    </Chip>
                ))}
            </div>
            {recurringHorizonShort && (
                <div className="mt-3 flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 dark:bg-amber-950/30 dark:border-amber-800/50 px-3.5 py-2.5">
                    <AlertTriangle size={14} strokeWidth={2} className="text-amber-600 shrink-0 mt-0.5" />
                    <p className="text-[12px] text-amber-700 dark:text-amber-400 font-medium leading-relaxed">
                        {t('addBatchModal.recurringStockShort', {
                            needed: recurringHorizonShort.neededKg,
                            available: recurringHorizonShort.availableKg,
                        })}
                    </p>
                </div>
            )}
        </div>
    );
};
