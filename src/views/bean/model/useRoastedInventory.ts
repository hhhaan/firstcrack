import { useBeans } from '@entities/bean/queries';
import { useBlends } from '@entities/blend';
import { type RoastedStockSummary, useRoastedStock, useRoastedStockEvents } from '@entities/roasted-stock-event';
import { EMPTY_ARRAY } from '@shared/lib/empty';
import { useFirstEntry } from '@shared/lib/useFirstEntry';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';

const NO_STOCK: Record<string, RoastedStockSummary> = {};

/** One roasted bulk stock item, keyed `bean:<id>` or `blend:<id>`. */
export type RoastedRow = {
    key: string;
    beanId: string | null;
    blendId: string | null;
    name: string;
    /** Undefined while the balance is unknown. */
    grams: number | undefined;
    hasEstimate: boolean;
};

/** `active` is false while another tab is shown, so its history is not read yet. */
export const useRoastedInventory = (userId: string, active: boolean) => {
    const { t } = useTranslation();
    const stockQuery = useRoastedStock(userId);
    const eventsQuery = useRoastedStockEvents(userId, active);
    const stock = stockQuery.data ?? NO_STOCK;
    const { data: beans = EMPTY_ARRAY } = useBeans(userId);
    const { data: blends = EMPTY_ARRAY } = useBlends(userId);
    const [search, setSearch] = useState('');
    const [picked, setPicked] = useState<{ key: string; adjust: boolean } | null>(null);
    const [openCount, setOpenCount] = useState(0);

    // A failed read must not look like "no stock": hide numbers until the balance loads.
    const stockFailed = stockQuery.isError && !stockQuery.data;

    const rowOf = (key: string): RoastedRow => {
        const [kind, id] = key.split(':');
        const blend = kind === 'blend';
        const name = blend
            ? (blends.find((b) => b.id === id)?.name ?? t('inventory.roasted.unknownBlend'))
            : (beans.find((b) => b.id === id)?.name ?? t('inventory.roasted.unknownBean'));
        return {
            key,
            beanId: blend ? null : id,
            blendId: blend ? id : null,
            name,
            grams: stockFailed ? undefined : (stock[key]?.grams ?? 0),
            hasEstimate: stock[key]?.hasEstimate ?? false,
        };
    };

    const all = Object.keys(stock).map(rowOf);
    // An item picked for its first count shows in the panel before it has a ledger row.
    const entry = useFirstEntry(!stockQuery.isLoading && !stockFailed && all.length === 0 && !picked);
    const query = search.trim().toLowerCase();
    const rows = all
        .filter((row) => !query || row.name.toLowerCase().includes(query))
        .sort((a, b) => (b.grams ?? 0) - (a.grams ?? 0));

    return {
        rows,
        entry,
        hasStock: all.length > 0,
        totalGrams: rows.reduce((sum, row) => sum + (row.grams ?? 0), 0),
        isLoading: stockQuery.isLoading,
        stockFailed,
        retrying: stockQuery.isFetching,
        retry: () => void stockQuery.refetch(),
        events: eventsQuery.data ?? [],
        historyFailed: eventsQuery.isError && !eventsQuery.data,
        beans,
        blends,
        search,
        setSearch,
        // Built from the key, so an item picked for its first entry shows before it has a ledger row.
        selected: picked ? rowOf(picked.key) : null,
        startAdjusting: picked?.adjust ?? false,
        /** Changes on every selection, so picking the open item for stock entry opens its form too. */
        openCount,
        select: (key: string | null, adjust = false) => {
            setPicked(key ? { key, adjust } : null);
            setOpenCount(openCount + 1);
        },
    };
};

export type RoastedInventory = ReturnType<typeof useRoastedInventory>;
