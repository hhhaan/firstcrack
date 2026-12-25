import { type BeanAssetLine, depletionDays, type StockSummary, USAGE_WINDOW_DAYS } from '@entities/bean-stock-event';
import type { Bean } from '@shared/types/database.types';

export type BeanRow = {
    bean: Bean;
    /** null = not loaded yet, or the read failed. */
    currentGrams: number | null;
    /** null = unknown, or not roasted in the last 28 days. */
    daysLeft: number | null;
    outlook: 'unknown' | 'negative' | 'empty' | 'days' | 'new' | 'idle';
    asset: BeanAssetLine | null;
};

export type BeanSortKey = 'name' | 'origin' | 'stock' | 'depletion' | 'value';
export type BeanSort = { key: BeanSortKey; desc: boolean };

type Sources = {
    stock: Partial<Record<string, StockSummary>>;
    assets: Partial<Record<string, BeanAssetLine>>;
    /** undefined = usage not loaded. */
    usage: Record<string, number> | undefined;
    now?: number;
};

export const beanOriginText = (bean: Bean): string => [bean.origin, bean.process].filter(Boolean).join(' · ');

export const buildBeanRow = (bean: Bean, { stock, assets, usage, now = Date.now() }: Sources): BeanRow => {
    const currentGrams = stock[bean.id]?.currentGrams ?? null;
    const used = usage?.[bean.id] ?? 0;
    const daysLeft = currentGrams == null ? null : depletionDays(currentGrams, used, bean.created_at, now);
    const outlook = (): BeanRow['outlook'] => {
        if (currentGrams == null) return 'unknown';
        if (currentGrams < 0) return 'negative';
        if (currentGrams === 0) return 'empty';
        if (!usage) return 'unknown';
        if (daysLeft != null) return 'days';
        return now - Date.parse(bean.created_at) < USAGE_WINDOW_DAYS * 24 * 60 * 60 * 1000 ? 'new' : 'idle';
    };
    return { bean, currentGrams, daysLeft, outlook: outlook(), asset: assets[bean.id] ?? null };
};

/** Most urgent first: below zero, then the days left, then beans nobody is roasting. */
const depletionRank = ({ outlook, daysLeft }: BeanRow): number => {
    if (outlook === 'negative') return -1;
    if (daysLeft != null) return daysLeft;
    return { empty: 1e6, new: 2e6, idle: 3e6, unknown: 4e6, days: 0 }[outlook];
};

const compareText = (a: string, b: string) => {
    if (!a || !b) return a ? -1 : b ? 1 : 0;
    return a.localeCompare(b);
};

const COMPARE: Record<BeanSortKey, (a: BeanRow, b: BeanRow) => number> = {
    name: (a, b) => a.bean.name.localeCompare(b.bean.name),
    origin: (a, b) => compareText(beanOriginText(a.bean), beanOriginText(b.bean)),
    stock: (a, b) => (a.currentGrams ?? -1e12) - (b.currentGrams ?? -1e12),
    depletion: (a, b) => depletionRank(a) - depletionRank(b),
    value: (a, b) => (a.asset?.assetValue ?? -1) - (b.asset?.assetValue ?? -1),
};

export const sortBeanRows = (rows: BeanRow[], { key, desc }: BeanSort): BeanRow[] =>
    [...rows].sort((a, b) => (desc ? -1 : 1) * COMPARE[key](a, b) || a.bean.name.localeCompare(b.bean.name));

/** First press on a number column shows the largest first. */
export const nextBeanSort = (current: BeanSort, key: BeanSortKey): BeanSort =>
    current.key === key ? { key, desc: !current.desc } : { key, desc: key === 'stock' || key === 'value' };
