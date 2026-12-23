import { eventDayText } from '@shared/lib/day-text';
import { InspectorSection } from '@shared/ui/Inspector';
import { LinkButton } from '@shared/ui/LinkButton';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';

/** Rows shown before "show all". */
const RECENT = 4;

export type LedgerRow = {
    id: string;
    createdAt: string;
    label: string;
    delta: number;
    /** Stock left after this row. */
    balance: number | null;
    note: string | null;
};

interface LedgerHistoryProps {
    rows: LedgerRow[];
    format: (amount: number) => string;
    /** Older rows were not loaded, so no total is claimed. */
    partial?: boolean;
}

/** Ledger rows of one stock item, newest first. */
export const LedgerHistory = ({ rows, format, partial = false }: LedgerHistoryProps) => {
    const { t, i18n } = useTranslation();
    const [expanded, setExpanded] = useState(false);
    if (rows.length === 0) return null;

    return (
        <InspectorSection title={t('beanDetail.stockHistory.title')}>
            <table className="w-full border-collapse tabular-nums">
                <tbody>
                    {(expanded ? rows : rows.slice(0, RECENT)).map((row) => (
                        <tr key={row.id} title={row.note ?? undefined}>
                            <td className="py-1 text-muted">{eventDayText(row.createdAt, i18n.language)}</td>
                            <td className="py-1">{row.label}</td>
                            <td className="py-1 text-right">
                                {row.delta > 0 ? '+' : ''}
                                {format(row.delta)}
                            </td>
                            <td className="py-1 text-right text-muted" title={t('beanDetail.stockHistory.balance')}>
                                {row.balance == null ? '' : format(row.balance)}
                            </td>
                        </tr>
                    ))}
                </tbody>
            </table>
            {rows.length > RECENT && (
                <LinkButton
                    variant="underline"
                    size="sm"
                    className="mt-2 font-normal"
                    aria-expanded={expanded}
                    onClick={() => setExpanded(!expanded)}
                >
                    {expanded
                        ? t('beanDetail.stockHistory.showLess')
                        : partial
                          ? t('beanDetail.stockHistory.showMore')
                          : t('beanDetail.stockHistory.showAll', { count: rows.length })}
                </LinkButton>
            )}
        </InspectorSection>
    );
};
