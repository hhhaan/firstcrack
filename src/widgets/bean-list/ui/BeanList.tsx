import { cn } from '@shared/lib/cn';
import { formatKg } from '@shared/lib/format';
import type { Bean } from '@shared/types/database.types';
import { LinkButton } from '@shared/ui/LinkButton';
import { denseHeadCls, denseRowCls } from '@shared/ui/table-styles';
import { ChevronDown, ChevronUp, EyeOff } from 'lucide-react';
import { type KeyboardEvent, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
    type BeanRow,
    type BeanSort,
    type BeanSortKey,
    beanOriginText,
    nextBeanSort,
    sortBeanRows,
} from '../model/rows';
import { CostCell } from './CostCell';

/** A bean that runs out within this many days is marked. */
const SOON_DAYS = 7;

const COLUMNS: { key: BeanSortKey; numeric?: boolean }[] = [
    { key: 'name' },
    { key: 'origin' },
    { key: 'stock', numeric: true },
    { key: 'depletion', numeric: true },
    { key: 'value', numeric: true },
];

interface BeanListProps {
    rows: BeanRow[];
    hidden: ReadonlySet<string>;
    isLoading: boolean;
    emptyText: string;
    selectedId: string | null;
    /** The panel is open: less room, so the origin column goes. */
    compact: boolean;
    onSelect: (id: string | null) => void;
    onSaveCost: (bean: Bean, cost: number) => void;
}

const Outlook = ({ row }: { row: BeanRow }) => {
    const { t } = useTranslation();
    switch (row.outlook) {
        case 'negative':
            return t('beanList.outlook.negative');
        case 'empty':
            return t('beanList.outlook.empty');
        case 'new':
            return t('beanList.outlook.new');
        case 'idle':
            return t('beanList.outlook.idle');
        case 'days': {
            const days = row.daysLeft ?? 0;
            return (
                <span className={days <= SOON_DAYS ? 'font-semibold text-warning' : undefined}>
                    {t('beanList.outlook.days', { count: days })}
                </span>
            );
        }
        default:
            return '—';
    }
};

export const BeanList = ({
    rows,
    hidden,
    isLoading,
    emptyText,
    selectedId,
    compact,
    onSelect,
    onSaveCost,
}: BeanListProps) => {
    const { t } = useTranslation();
    const [sort, setSort] = useState<BeanSort>({ key: 'depletion', desc: false });
    const sorted = sortBeanRows(rows, sort);
    const columns = compact
        ? 'grid-cols-[minmax(0,1fr)_104px_88px_108px] @max-md:grid-cols-[minmax(0,1fr)_104px_88px]'
        : 'grid-cols-[minmax(0,1fr)_190px_116px_100px_120px] @max-3xl:grid-cols-[minmax(0,1fr)_116px_100px_120px]';
    // In a small window one more column gives way, so bean names stay readable.
    const originCls = '@max-3xl:hidden';
    const valueCls = compact && '@max-md:hidden';

    const moveSelection = (event: KeyboardEvent<HTMLDivElement>) => {
        if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
        if (event.target !== event.currentTarget || sorted.length === 0) return;
        event.preventDefault();
        const index = sorted.findIndex((row) => row.bean.id === selectedId);
        const step = event.key === 'ArrowDown' ? 1 : -1;
        const next = sorted[Math.max(0, Math.min(sorted.length - 1, index + step))];
        onSelect(next.bean.id);
        event.currentTarget.querySelector(`[data-bean-id="${next.bean.id}"]`)?.scrollIntoView({ block: 'nearest' });
    };

    return (
        <div
            role="grid"
            aria-label={t('beanList.column.name')}
            tabIndex={0}
            onKeyDown={moveSelection}
            className="@container flex min-h-0 flex-1 flex-col outline-none"
        >
            <div className={cn(denseHeadCls, columns)}>
                {COLUMNS.filter(({ key }) => !compact || key !== 'origin').map(({ key, numeric }) => {
                    const active = sort.key === key;
                    const Arrow = sort.desc ? ChevronDown : ChevronUp;
                    return (
                        <LinkButton
                            key={key}
                            size="sm"
                            aria-pressed={active}
                            onClick={() => setSort(nextBeanSort(sort, key))}
                            className={cn(
                                'h-7 whitespace-nowrap font-normal',
                                numeric && 'justify-end',
                                active && 'text-primary',
                                key === 'origin' && originCls,
                                key === 'value' && valueCls,
                            )}
                        >
                            {t(`beanList.column.${key}`)}
                            {active && <Arrow size={12} strokeWidth={2} />}
                        </LinkButton>
                    );
                })}
            </div>
            <div className="min-h-0 overflow-y-auto pb-2">
                {isLoading
                    ? Array.from({ length: 8 }, (_, i) => (
                          <div key={i} className={cn(denseRowCls, columns, 'cursor-default')}>
                              <div className="h-3 w-45 animate-pulse rounded bg-surface" />
                          </div>
                      ))
                    : sorted.map((row) => {
                          const { bean, currentGrams, outlook } = row;
                          const quiet = outlook === 'idle' || outlook === 'empty';
                          return (
                              <div
                                  key={bean.id}
                                  data-testid={`bean-list-item-${bean.id}`}
                                  data-bean-id={bean.id}
                                  data-stock-kg={currentGrams == null ? undefined : (currentGrams / 1000).toFixed(2)}
                                  data-selected={selectedId === bean.id}
                                  onClick={() => onSelect(selectedId === bean.id ? null : bean.id)}
                                  className={cn(denseRowCls, columns, quiet && 'text-muted')}
                              >
                                  <div className="flex min-w-0 items-center gap-1.5 font-medium" title={bean.name}>
                                      <span className="truncate">{bean.name}</span>
                                      {hidden.has(bean.id) && (
                                          <EyeOff size={13} strokeWidth={1.75} className="shrink-0 text-muted" />
                                      )}
                                  </div>
                                  {!compact && (
                                      <div className={cn('truncate text-muted', originCls)}>{beanOriginText(bean)}</div>
                                  )}
                                  <div className={cn('text-right', outlook === 'negative' && 'text-danger')}>
                                      {currentGrams == null ? '—' : formatKg(currentGrams)}
                                  </div>
                                  <div className="truncate text-right">
                                      <Outlook row={row} />
                                  </div>
                                  <div className={cn('text-right', valueCls)}>
                                      <CostCell row={row} onSaveCost={(cost) => onSaveCost(bean, cost)} />
                                  </div>
                              </div>
                          );
                      })}
                {!isLoading && sorted.length === 0 && (
                    <div className="px-5 py-10 text-center text-[13px] text-muted">{emptyText}</div>
                )}
            </div>
        </div>
    );
};
