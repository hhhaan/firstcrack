import type { SessionFilterCriteria } from '@shared/lib/sessionFilter';
import { type DatePreset, getPresetYMRange } from '@widgets/date-range-filter';
import { useMemo } from 'react';
import { create } from 'zustand';
import type { SortKey } from '../ui/HistoryTable';

interface HistoryFilterState {
    search: string;
    levelFilter: string;
    originFilter: string;
    profileFilter: string;
    datePreset: DatePreset;
    fromYM: string;
    toYM: string;
    page: number;
    pageSize: number;
    sortKey: SortKey;
    sortAsc: boolean;
}

const INITIAL: HistoryFilterState = {
    search: '',
    levelFilter: 'all',
    originFilter: 'all',
    profileFilter: 'all',
    datePreset: 'all',
    fromYM: '',
    toYM: '',
    page: 1,
    pageSize: 25,
    sortKey: 'date',
    sortAsc: false,
};

/**
 * Kept in memory for the app run so leaving History and coming back keeps the list as it was.
 * Scoped to one workspace: profile and bean filters hold ids that mean nothing in another one.
 */
export const useHistoryFilterStore = create<{ ownerId: string; filters: HistoryFilterState }>(() => ({
    ownerId: '',
    filters: INITIAL,
}));

export const useHistoryFilters = (ownerId: string) => {
    const state = useHistoryFilterStore((s) => (s.ownerId === ownerId ? s.filters : INITIAL));
    const setState = (update: (prev: HistoryFilterState) => HistoryFilterState) =>
        useHistoryFilterStore.setState((s) => ({
            ownerId,
            filters: update(s.ownerId === ownerId ? s.filters : INITIAL),
        }));

    const {
        search,
        levelFilter,
        originFilter,
        profileFilter,
        datePreset,
        fromYM,
        toYM,
        page,
        pageSize,
        sortKey,
        sortAsc,
    } = state;

    const filterCriteria: SessionFilterCriteria = useMemo(
        () => ({ search, levelFilter, fromYM, toYM, originFilter, profileFilter }),
        [search, levelFilter, fromYM, toYM, originFilter, profileFilter],
    );

    const patch = (partial: Partial<HistoryFilterState>) => {
        setState((prev) => ({ ...prev, ...partial, page: 1 }));
    };

    return {
        search,
        levelFilter,
        originFilter,
        profileFilter,
        datePreset,
        fromYM,
        toYM,
        page,
        pageSize,
        sortKey,
        sortAsc,
        filterCriteria,
        isFiltered:
            search !== '' ||
            levelFilter !== 'all' ||
            originFilter !== 'all' ||
            profileFilter !== 'all' ||
            datePreset !== 'all',
        /** Clears search and filters. Sort and page size are view settings, so they stay. */
        resetFilters: () =>
            patch({
                search: '',
                levelFilter: 'all',
                originFilter: 'all',
                profileFilter: 'all',
                datePreset: 'all',
                fromYM: '',
                toYM: '',
            }),
        setPageSize: (value: number) => patch({ pageSize: value }),
        setSearch: (value: string) => patch({ search: value }),
        setLevelFilter: (value: string) => patch({ levelFilter: value }),
        setOriginFilter: (value: string) => patch({ originFilter: value }),
        setProfileFilter: (value: string) => patch({ profileFilter: value }),
        setDatePreset: (value: DatePreset) => {
            if (value === 'all') {
                setState((prev) => ({ ...prev, datePreset: 'all', fromYM: '', toYM: '', page: 1 }));
            } else if (value === 'custom') {
                setState((prev) => ({ ...prev, datePreset: 'custom', page: 1 }));
            } else {
                const range = getPresetYMRange(value);
                setState((prev) => ({
                    ...prev,
                    datePreset: value,
                    fromYM: range?.fromYM ?? '',
                    toYM: range?.toYM ?? '',
                    page: 1,
                }));
            }
        },
        setFromYM: (value: string) => patch({ fromYM: value }),
        setToYM: (value: string) => patch({ toYM: value }),
        setSort: (key: SortKey) => {
            setState((prev) => ({
                ...prev,
                sortKey: key,
                sortAsc: prev.sortKey === key ? !prev.sortAsc : false,
                page: 1,
            }));
        },
        setPage: (value: number) => setState((prev) => ({ ...prev, page: value })),
    };
};
