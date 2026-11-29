import { createDevicePreference } from '@shared/lib/device-preference';

/** Default History table column order. Each id maps to one label key. */
export const HISTORY_COLUMN_LABEL_KEYS = {
    date: 'history.table.date',
    roastTitle: 'history.recordText.title',
    bean: 'activeRoast.summary.bean',
    batchNumbers: 'history.batchNumbers.label',
    profile: 'history.table.profile',
    weight: 'history.table.weight',
    charge: 'history.table.chargeTemp',
    drop: 'history.table.dropTemp',
    duration: 'history.table.duration',
    loss: 'history.table.loss',
    dtr: 'history.table.dtr',
    level: 'history.table.level',
    colorWhole: 'history.expanded.colorWhole',
    colorGround: 'history.expanded.colorGround',
} as const;

export type HistoryColumnId = keyof typeof HISTORY_COLUMN_LABEL_KEYS;

const DEFAULT_ORDER = Object.keys(HISTORY_COLUMN_LABEL_KEYS) as HistoryColumnId[];

/** Bean is the one column without a fixed width. It absorbs leftover table width, so it cannot be hidden. */
export const LOCKED_COLUMN: HistoryColumnId = 'bean';

type HistoryColumnPreferences = { order: HistoryColumnId[]; hidden: HistoryColumnId[] };

const isColumnId = (id: unknown): id is HistoryColumnId =>
    typeof id === 'string' && (DEFAULT_ORDER as string[]).includes(id);

const readIds = (value: unknown): HistoryColumnId[] =>
    Array.isArray(value) ? [...new Set(value.filter(isColumnId))] : [];

/** Drop unknown ids and duplicates. Columns added in a later release are appended at the end. */
export const normalizeHistoryColumns = (raw: unknown): HistoryColumnPreferences => {
    const data = raw !== null && typeof raw === 'object' ? (raw as { order?: unknown; hidden?: unknown }) : {};
    const saved = readIds(data.order);
    const order = [...saved, ...DEFAULT_ORDER.filter((id) => !saved.includes(id))];
    const hidden = new Set(readIds(data.hidden));
    return { order, hidden: order.filter((id) => hidden.has(id) && id !== LOCKED_COLUMN) };
};

const preference = createDevicePreference(
    'history.columns',
    { order: DEFAULT_ORDER, hidden: [] },
    normalizeHistoryColumns,
);

export const useHistoryColumns = preference.useValue;

export const setHistoryColumnOrder = (order: HistoryColumnId[]) => {
    preference.update({ ...preference.get(), order });
};

export const setHistoryColumnHidden = (id: HistoryColumnId, hidden: boolean) => {
    const current = preference.get();
    const next = new Set(current.hidden);
    if (hidden) next.add(id);
    else next.delete(id);
    preference.update({ ...current, hidden: [...next] });
};

export const resetHistoryColumns = () => {
    preference.update({ order: [...DEFAULT_ORDER], hidden: [] });
};
