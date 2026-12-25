import { summarizeSessionEvents } from '@entities/roast-profile';
import { formatTemp, type TemperatureUnit, useRoastSettings } from '@features/active-roast';
import { parseStoredRoastEvents } from '@features/active-roast/lib/serialize-roast-events';
import { COMPARE_COLORS } from '@shared/lib/compare-style';
import { formatDateShort, formatDateTimeShort, formatDuration } from '@shared/lib/format';
import { sessionRoastMetrics } from '@shared/lib/roast-delta';
import { levelBg, levelColor } from '@shared/lib/roast-level-styles';
import { computeRoastWeights } from '@shared/lib/roastWeight';
import {
    type BatchPrefixes,
    batchPrefixes,
    sessionBatchNumberLabel,
    sessionRoastTitle,
} from '@shared/lib/sessionRoastTitle';
import type { RoastSessionWithRelations } from '@shared/types/database.types';
import type { BatchTitleDaily } from '@shared/types/roast';
import { Card } from '@shared/ui/Card';
import { FormSelect } from '@shared/ui/FormSelect';
import { TablePagination } from '@shared/ui/TablePagination';
import { Check, ChevronDown, ChevronUp } from 'lucide-react';
import { type ReactNode, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { HISTORY_COLUMN_LABEL_KEYS, type HistoryColumnId, useHistoryColumns } from '../model/history-columns';
import { ColorCell, LevelCell, TitleCell } from './HistoryInlineCells';

// ── Constants ──

const SELECT_COL_PX = 36;
const checkboxCls = 'h-3.5 w-3.5 cursor-pointer';

// ── Types ──

export type SortKey = 'date' | 'bean' | 'duration' | 'drop' | 'level' | 'profile' | 'weight';

type Column = {
    id: HistoryColumnId;
    key: SortKey | null;
    /** Omitted column takes the leftover table width (table-layout: fixed). */
    width?: string;
    /** Keeps uppercase header text from compressing into the next column. */
    minWidth?: string;
    sortable: boolean;
    hideOnMd?: boolean;
    render: (s: RoastSessionWithRelations) => ReactNode;
};

const columnsFor = (unit: TemperatureUnit, prefixes: BatchPrefixes, daily: BatchTitleDaily): Column[] => [
    { key: 'date', id: 'date', width: '112px', sortable: true, render: (s) => formatDateShort(s.roasted_at) },
    {
        key: null,
        id: 'roastTitle',
        width: '180px',
        sortable: false,
        render: (s) => <TitleCell session={s} />,
    },
    {
        key: 'bean',
        id: 'bean',
        sortable: true,
        render: (s) => s.beans?.name?.trim() || '—',
    },
    {
        key: null,
        id: 'batchNumbers',
        width: '140px',
        sortable: false,
        render: (s) => sessionBatchNumberLabel(s, prefixes, daily) ?? '—',
    },
    {
        key: 'profile',
        id: 'profile',
        width: '150px',
        sortable: false,
        hideOnMd: true,
        render: (s) => s.roast_profiles?.name ?? '—',
    },
    {
        key: 'weight',
        id: 'weight',
        width: '90px',
        sortable: false,
        render: (s) => `${s.weight_grams}g`,
    },
    {
        key: null,
        id: 'charge',
        width: '112px',
        minWidth: '112px',
        sortable: false,
        render: (s) => {
            const events = parseStoredRoastEvents(s.events);
            // The summary rounds to whole °C for the DB column; show the recorded Charge reading when there is one.
            const recorded = events.find((e) => e.type === 'Charge')?.temp_c;
            return formatTemp(
                recorded != null && Number.isFinite(recorded)
                    ? recorded
                    : summarizeSessionEvents(events, s).charge_temp_celsius,
                unit,
            );
        },
    },
    {
        key: 'drop',
        id: 'drop',
        width: '112px',
        minWidth: '112px',
        sortable: true,
        render: (s) => formatTemp(s.drop_temp_celsius, unit),
    },
    {
        key: 'duration',
        id: 'duration',
        width: '76px',
        minWidth: '76px',
        sortable: true,
        render: (s) => formatDuration(sessionRoastMetrics(s).roastDurationSec),
    },
    {
        key: null,
        id: 'loss',
        width: '80px',
        sortable: false,
        hideOnMd: true,
        render: (s) => {
            const w = computeRoastWeights(s.weight_grams, s.output_weight_grams, s.roast_level);
            return w.inputKg > 0 ? `${w.lossRate.toFixed(1)}%` : '—';
        },
    },
    {
        key: null,
        id: 'dtr',
        width: '70px',
        sortable: false,
        hideOnMd: true,
        render: (s) => {
            const dtr = sessionRoastMetrics(s).dtrPct;
            return dtr != null ? `${dtr.toFixed(1)}%` : '—';
        },
    },
    {
        key: 'level',
        id: 'level',
        width: '110px',
        sortable: true,
        render: (s) => <LevelCell session={s} levelColor={levelColor} levelBg={levelBg} />,
    },
    {
        key: null,
        id: 'colorWhole',
        width: '160px',
        sortable: false,
        render: (s) => <ColorCell session={s} column="color_whole" />,
    },
    {
        key: null,
        id: 'colorGround',
        width: '160px',
        sortable: false,
        render: (s) => <ColorCell session={s} column="color_ground" />,
    },
];

// ── SortIcon ──

type SortIconProps = {
    col: SortKey;
    sortKey: SortKey;
    sortAsc: boolean;
};

function SortIcon({ col, sortKey, sortAsc }: SortIconProps): ReactNode {
    if (sortKey !== col) {
        return <ChevronDown size={11} strokeWidth={2} color="var(--color-muted)" style={{ opacity: 0.4 }} />;
    }
    return sortAsc ? (
        <ChevronUp size={11} strokeWidth={2.5} color="var(--color-primary)" />
    ) : (
        <ChevronDown size={11} strokeWidth={2.5} color="var(--color-primary)" />
    );
}

// ── HistoryTable ──

interface HistoryTableProps {
    sessions: RoastSessionWithRelations[];
    total: number;
    filteredTotal: number;
    compareMode: boolean;
    compareIds: string[];
    selectedIds: string[];
    onRowClick: (id: string) => void;
    onToggleSelect: (id: string) => void;
    onToggleSelectAll: () => void;
    sortKey: SortKey;
    sortAsc: boolean;
    onSort: (key: SortKey) => void;
    page: number;
    totalPages: number;
    pageSize: number;
    onPageSizeChange: (size: number) => void;
    onPageChange: (p: number) => void;
}

export const HistoryTable = ({
    sessions,
    total,
    filteredTotal,
    compareMode,
    compareIds,
    selectedIds,
    onRowClick,
    onToggleSelect,
    onToggleSelectAll,
    sortKey,
    sortAsc,
    onSort,
    page,
    totalPages,
    pageSize,
    onPageSizeChange,
    onPageChange,
}: HistoryTableProps): ReactNode => {
    const { t } = useTranslation();
    const scrollRef = useRef<HTMLDivElement>(null);
    const { temperatureUnit: unit, batchTitleDaily } = useRoastSettings();
    const prefixes = batchPrefixes(useRoastSettings());
    const { order, hidden } = useHistoryColumns();
    const byId = new Map(columnsFor(unit, prefixes, batchTitleDaily).map((col) => [col.id, col]));
    const columns = order.filter((id) => !hidden.includes(id)).flatMap((id) => byId.get(id) ?? []);
    // Bean has no width so it absorbs leftover. Other columns stay at their px width.
    const beanMinPx = 180;
    const allSelected = sessions.length > 0 && sessions.every((s) => selectedIds.includes(s.id));
    const tableMinPx =
        SELECT_COL_PX + columns.reduce((sum, col) => sum + (col.width ? Number.parseInt(col.width, 10) : beanMinPx), 0);
    const start = (page - 1) * pageSize + 1;
    const end = Math.min(page * pageSize, filteredTotal);

    const getCellTitle = (col: Column, session: RoastSessionWithRelations): string | undefined => {
        if (col.id === 'colorWhole') return session.color_whole ?? undefined;
        if (col.id === 'colorGround') return session.color_ground ?? undefined;
        if (col.key === 'level') {
            return session.roast_level ?? '—';
        }
        const rendered = col.render(session);
        return typeof rendered === 'string' ? rendered : undefined;
    };

    return (
        <Card padding="none" className="@container flex min-h-0 flex-col overflow-hidden">
            <div ref={scrollRef} className="min-h-0 overflow-auto [-webkit-overflow-scrolling:touch]">
                <table className="w-full table-fixed border-collapse" style={{ minWidth: tableMinPx }}>
                    <colgroup>
                        <col style={{ width: SELECT_COL_PX }} />
                        {columns.map((col) => (
                            <col key={col.id} style={col.width ? { width: col.width } : undefined} />
                        ))}
                    </colgroup>
                    <thead className="sticky top-0 z-10 bg-main-bg">
                        <tr className="border-b border-divider">
                            <th className="px-3 py-0">
                                {!compareMode && (
                                    <input
                                        type="checkbox"
                                        className={checkboxCls}
                                        checked={allSelected}
                                        disabled={sessions.length === 0}
                                        onChange={onToggleSelectAll}
                                        aria-label={t('history.table.select')}
                                    />
                                )}
                            </th>
                            {columns.map((col) => {
                                const responsiveClass = col.hideOnMd ? 'md:hidden lg:table-cell' : '';
                                return (
                                    <th
                                        key={col.id}
                                        onClick={() => col.sortable && col.key && onSort(col.key)}
                                        className={`h-12 px-3 py-0 text-left text-[13px] font-medium leading-5 text-muted select-none whitespace-nowrap ${responsiveClass} ${col.sortable ? 'cursor-pointer' : 'cursor-default'}`}
                                        style={{ width: col.width, minWidth: col.minWidth }}
                                    >
                                        <span className="flex items-center gap-1 whitespace-nowrap">
                                            {t(HISTORY_COLUMN_LABEL_KEYS[col.id])}
                                            {col.sortable && col.key && (
                                                <SortIcon col={col.key} sortKey={sortKey} sortAsc={sortAsc} />
                                            )}
                                        </span>
                                    </th>
                                );
                            })}
                        </tr>
                    </thead>
                    <tbody>
                        {sessions.map((session) => {
                            const compareIdx = compareIds.indexOf(session.id);
                            const compareLabel = compareMode
                                ? [
                                      t('history.compare.button'),
                                      t('history.table.select'),
                                      sessionRoastTitle(session) ?? session.id,
                                      formatDateTimeShort(session.roasted_at),
                                      sessionBatchNumberLabel(session, prefixes, batchTitleDaily),
                                  ]
                                      .filter(Boolean)
                                      .join(' · ')
                                : undefined;
                            return (
                                <tr
                                    key={session.id}
                                    data-testid="history-open-row"
                                    tabIndex={0}
                                    onClick={() => onRowClick(session.id)}
                                    onKeyDown={(event) => {
                                        if (event.target !== event.currentTarget) return;
                                        if (event.key !== 'Enter' && event.key !== ' ') return;
                                        event.preventDefault();
                                        onRowClick(session.id);
                                    }}
                                    className="group cursor-pointer border-b border-divider last:border-b-0 transition hover:bg-surface-elevated focus-visible:outline-2 focus-visible:outline-(--color-primary)"
                                >
                                    {compareMode ? (
                                        <td className="px-3 py-2.5">
                                            <label
                                                className="block h-4 w-4 cursor-pointer"
                                                onClick={(event) => event.stopPropagation()}
                                            >
                                                <input
                                                    type="checkbox"
                                                    className="peer sr-only"
                                                    checked={compareIdx >= 0}
                                                    onChange={() => onRowClick(session.id)}
                                                    aria-label={compareLabel}
                                                />
                                                <span
                                                    aria-hidden="true"
                                                    className="flex h-4 w-4 items-center justify-center rounded border transition peer-focus-visible:outline-2 peer-focus-visible:outline-(--color-primary) peer-focus-visible:-outline-offset-2"
                                                    style={
                                                        compareIdx >= 0
                                                            ? {
                                                                  backgroundColor:
                                                                      COMPARE_COLORS[
                                                                          compareIdx % COMPARE_COLORS.length
                                                                      ],
                                                                  borderColor:
                                                                      COMPARE_COLORS[
                                                                          compareIdx % COMPARE_COLORS.length
                                                                      ],
                                                              }
                                                            : { borderColor: 'var(--color-muted)' }
                                                    }
                                                >
                                                    {compareIdx >= 0 && (
                                                        <Check size={11} strokeWidth={3} className="text-white" />
                                                    )}
                                                </span>
                                            </label>
                                        </td>
                                    ) : (
                                        <td className="px-3 py-2.5" onClick={(event) => event.stopPropagation()}>
                                            <input
                                                type="checkbox"
                                                className={`${checkboxCls} block`}
                                                checked={selectedIds.includes(session.id)}
                                                onChange={() => onToggleSelect(session.id)}
                                                aria-label={t('history.table.select')}
                                            />
                                        </td>
                                    )}
                                    {columns.map((col) => {
                                        const cellClass =
                                            col.key === 'date'
                                                ? 'text-muted'
                                                : col.key === 'bean'
                                                  ? 'font-medium tracking-[0.14px] text-primary'
                                                  : 'tracking-[0.14px] text-secondary';
                                        const responsiveClass = col.hideOnMd ? 'md:hidden lg:table-cell' : '';
                                        const cellTitle = getCellTitle(col, session);
                                        return (
                                            <td
                                                key={col.id}
                                                title={cellTitle}
                                                className={`overflow-hidden px-3 py-2.5 text-[13px] whitespace-nowrap ${cellClass} ${responsiveClass}`}
                                                style={{ width: col.width, minWidth: col.minWidth }}
                                            >
                                                {col.render(session)}
                                            </td>
                                        );
                                    })}
                                </tr>
                            );
                        })}
                    </tbody>
                </table>
            </div>

            <div className="flex min-h-12 shrink-0 flex-col gap-2 border-t border-divider px-3 py-1 sm:flex-row sm:items-center sm:justify-between">
                <span className="text-xs tracking-[0.14px] text-muted">
                    {filteredTotal === 0
                        ? t('history.noSessionsFound')
                        : `${t('history.pagination', { start, end, total: filteredTotal })}${filteredTotal < total ? t('history.filteredFrom', { count: total }) : ''}`}
                </span>

                <div className="flex items-center gap-3">
                    <label className="flex items-center gap-2 whitespace-nowrap text-xs text-muted">
                        {t('history.pageSize')}
                        <FormSelect
                            aria-label={t('history.pageSize')}
                            value={pageSize}
                            onChange={(event) => {
                                if (scrollRef.current) scrollRef.current.scrollTop = 0;
                                onPageSizeChange(Number(event.target.value));
                            }}
                            wrapperClassName="w-20 shrink-0"
                            className="h-7 min-h-7 rounded-lg px-2 py-0 text-xs"
                        >
                            {[10, 25, 50, 100].map((size) => (
                                <option key={size} value={size}>
                                    {size}
                                </option>
                            ))}
                        </FormSelect>
                    </label>
                    <TablePagination
                        page={page}
                        totalPages={totalPages}
                        onPageChange={(nextPage) => {
                            if (scrollRef.current) scrollRef.current.scrollTop = 0;
                            onPageChange(nextPage);
                        }}
                    />
                </div>
            </div>
        </Card>
    );
};
