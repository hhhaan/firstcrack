import { type BeanStockEvent, runningBalances } from '@entities/bean-stock-event';
import { formatKg } from '@shared/lib/format';
import { InspectorSection } from '@shared/ui/Inspector';
import { LinkButton } from '@shared/ui/LinkButton';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { eventDayText } from '../model/day-text';

/** Rows shown before "show all". */
const RECENT = 4;

const TYPE_KEY: Partial<Record<string, string>> = {
    purchase: 'beanDetail.stockHistory.purchase',
    roast: 'beanDetail.stockHistory.roast',
    write_off: 'beanDetail.stockHistory.writeOff',
};

/** Ledger rows, newest first, each with the stock left after it. */
export const StockHistory = ({ events, currentGrams }: { events: BeanStockEvent[]; currentGrams: number }) => {
    const { t, i18n } = useTranslation();
    const [expanded, setExpanded] = useState(false);
    if (events.length === 0) return null;
    const balances = runningBalances(events, currentGrams);

    return (
        <InspectorSection title={t('beanDetail.stockHistory.title')}>
            <table className="w-full border-collapse tabular-nums">
                <tbody>
                    {(expanded ? events : events.slice(0, RECENT)).map((event, i) => (
                        <tr key={event.id} title={event.note ?? undefined}>
                            <td className="py-1 text-muted">{eventDayText(event.created_at, i18n.language)}</td>
                            <td className="py-1">
                                {t(TYPE_KEY[event.event_type] ?? 'beanDetail.stockHistory.adjustment')}
                            </td>
                            <td className="py-1 text-right">
                                {event.delta_grams > 0 ? '+' : ''}
                                {formatKg(event.delta_grams)}
                            </td>
                            <td className="py-1 text-right text-muted" title={t('beanDetail.stockHistory.balance')}>
                                {formatKg(balances[i])}
                            </td>
                        </tr>
                    ))}
                </tbody>
            </table>
            {events.length > RECENT && (
                <LinkButton
                    variant="underline"
                    size="sm"
                    className="mt-2 font-normal"
                    aria-expanded={expanded}
                    onClick={() => setExpanded(!expanded)}
                >
                    {expanded
                        ? t('beanDetail.stockHistory.showLess')
                        : t('beanDetail.stockHistory.showAll', { count: events.length })}
                </LinkButton>
            )}
        </InspectorSection>
    );
};
