import { type BeanStockEvent, runningBalances } from '@entities/bean-stock-event';
import { formatKg } from '@shared/lib/format';
import { LedgerHistory } from '@shared/ui/LedgerHistory';
import { useTranslation } from 'react-i18next';

const TYPE_KEY: Partial<Record<string, string>> = {
    purchase: 'beanDetail.stockHistory.purchase',
    roast: 'beanDetail.stockHistory.roast',
    write_off: 'beanDetail.stockHistory.writeOff',
};

/** The bean's ledger rows with the stock left after each. */
export const StockHistory = ({ events, currentGrams }: { events: BeanStockEvent[]; currentGrams: number }) => {
    const { t } = useTranslation();
    const balances = runningBalances(events, currentGrams);
    return (
        <LedgerHistory
            format={formatKg}
            rows={events.map((event, i) => ({
                id: event.id,
                createdAt: event.created_at,
                label: t(TYPE_KEY[event.event_type] ?? 'beanDetail.stockHistory.adjustment'),
                delta: event.delta_grams,
                balance: balances[i],
                note: event.note,
            }))}
        />
    );
};
