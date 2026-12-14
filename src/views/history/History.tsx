import { useActiveWorkspace } from '@entities/organization';
import { ROAST_LEVELS } from '@entities/profile';
import {
    useDeleteRoastSession,
    useRefreshRoastSessions,
    useRoastSession,
    useRoastSessionFilterMeta,
    useRoastSessions,
    useRoastSessionsPaginated,
} from '@entities/roast';
import {
    profileReferenceSelection,
    useCreateRoastProfile,
    useRoastProfiles,
    useSetProfileReference,
} from '@entities/roast-profile';
import { useExportXlsx } from '@features/export-xlsx';
import { COMPARE_COLORS } from '@shared/lib/compare-style';
import { EMPTY_ARRAY } from '@shared/lib/empty';
import { formatDateTimeShort } from '@shared/lib/format';
import {
    filterSessions,
    filterSessionsByDateRange,
    isServerSortKey,
    localYearMonth,
    paginateSessions,
    sortSessions,
} from '@shared/lib/sessionFilter';
import { sessionRoastTitle } from '@shared/lib/sessionRoastTitle';
import { useNavigationStore } from '@shared/store/navigation';
import { useToastStore } from '@shared/store/toast';
import type { RoastProfile } from '@shared/types/database.types';
import { DangerDeleteConfirmModal } from '@shared/ui/DangerDeleteConfirmModal';
import { FilterDropdown } from '@shared/ui/FilterDropdown';
import { LinkButton } from '@shared/ui/LinkButton';
import { PageHeader } from '@shared/ui/PageHeader';
import { PageLayout } from '@shared/ui/PageLayout';
import { PillButton } from '@shared/ui/PillButton';
import { SurfaceButton } from '@shared/ui/SurfaceButton';
import { DateRangeFilter } from '@widgets/date-range-filter';
import { NewProfileModal } from '@widgets/new-profile-modal';
import { SessionCompareModal } from '@widgets/session-compare/ui/SessionCompareModal';
import { throttle } from 'es-toolkit';
import { Download, FileUp, GitCompare, RefreshCw, Search, Trash2 } from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useHistoryFilters } from './hooks/useHistoryFilters';
import { type ExportDateRange, ExportXlsxModal } from './ui/ExportXlsxModal';
import { HistoryColumnsMenu } from './ui/HistoryColumnsMenu';
import { HistoryImportModal } from './ui/HistoryImportModal';
import { HistorySessionDetail } from './ui/HistorySessionDetail';
import { HistorySkeleton } from './ui/HistorySkeleton';
import { HistoryTable } from './ui/HistoryTable';

const REFRESH_THROTTLE_MS = 3000;

const findById = <T extends { id: string }>(id: string | null, ...lists: T[][]): T | null => {
    if (!id) return null;
    for (const list of lists) {
        const found = list.find((item) => item.id === id);
        if (found) return found;
    }
    return null;
};

export const History = () => {
    const { t } = useTranslation();
    // Set when this detail was opened from a profile. Back returns there.
    const focus = useNavigationStore((state) => state.historyFocus);
    const storedSelectedId = useNavigationStore((state) => state.historySessionId);
    const setSelectedId = useNavigationStore((state) => state.selectHistorySession);
    const [checkedIds, setCheckedIds] = useState<string[]>([]);
    const [deletingIds, setDeletingIds] = useState<string[]>([]);
    const [deletePending, setDeletePending] = useState(false);
    const [compareMode, setCompareMode] = useState(false);
    const [compareIds, setCompareIds] = useState<string[]>([]);
    const [showCompare, setShowCompare] = useState(false);
    const [promoteSessionId, setPromoteSessionId] = useState<string | null>(null);
    const [importOwnerId, setImportOwnerId] = useState<string | null>(null);
    // Detail prev/next stepped past the loaded server page: open that page's edge row once it arrives.
    const [pendingEdge, setPendingEdge] = useState<'first' | 'last' | null>(null);
    const { workspaceOwnerId, isWorkspaceReady } = useActiveWorkspace();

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
        filterCriteria,
        setSearch,
        setLevelFilter,
        setOriginFilter,
        setProfileFilter,
        setDatePreset,
        setFromYM,
        setToYM,
        setSort,
        setPage,
        setPageSize,
        isFiltered,
        resetFilters,
    } = useHistoryFilters(workspaceOwnerId);

    if (importOwnerId && (importOwnerId !== workspaceOwnerId || !isWorkspaceReady)) {
        setImportOwnerId(null);
    }

    const useClientPagination =
        search.length > 0 || originFilter !== 'all' || profileFilter !== 'all' || !isServerSortKey(sortKey);
    const [exportOpen, setExportOpen] = useState(false);
    // 전체 목록이 아직 없을 때의 export 요청 — 목록이 도착하면 effect가 집어간다
    const [pendingExportRange, setPendingExportRange] = useState<ExportDateRange | null>(null);
    // Full list when client search/filter, a sort the server cannot order by (Drop-first duration,
    // bean and profile names from joins), compare, or export.
    const needFullList = useClientPagination || compareMode || pendingExportRange !== null;

    const {
        data: paginatedResult,
        isLoading: isPaginatedLoading,
        isError: isPaginatedError,
        isPlaceholderData: isPagePlaceholder,
    } = useRoastSessionsPaginated({
        userId: workspaceOwnerId,
        status: 'completed',
        page: Math.max(1, page),
        pageSize,
        sortKey,
        sortAsc,
        level: levelFilter === 'all' ? null : levelFilter,
        fromYM: fromYM || null,
        toYM: toYM || null,
        enabled: !useClientPagination,
    });

    const {
        data: rawSessions = EMPTY_ARRAY,
        isLoading: isRawLoading,
        isError: isRawError,
    } = useRoastSessions(workspaceOwnerId, 'completed', { enabled: needFullList });

    const { data: filterMeta = EMPTY_ARRAY } = useRoastSessionFilterMeta(workspaceOwnerId);

    const totalSessions = filterMeta.length;

    const uniqueOrigins = useMemo(
        () =>
            [...new Set(filterMeta.map((s) => s.beans?.origin).filter(Boolean) as string[])].sort((a, b) =>
                a.localeCompare(b),
            ),
        [filterMeta],
    );

    const profileOptions = useMemo(() => {
        const profiles = new Map<string, string>();
        for (const session of filterMeta) {
            if (session.profile_id && session.roast_profiles) {
                profiles.set(session.profile_id, session.roast_profiles.name);
            }
        }
        return new Map([...profiles].sort((a, b) => a[1].localeCompare(b[1])));
    }, [filterMeta]);

    const monthOptions = useMemo(() => {
        const set = new Set<string>();
        set.add(localYearMonth(new Date()));
        for (const s of filterMeta) {
            if (s.roasted_at) set.add(localYearMonth(new Date(s.roasted_at)));
        }
        return [...set].sort((a, b) => a.localeCompare(b));
    }, [filterMeta]);

    const clientFiltered = useMemo(
        () => (useClientPagination ? filterSessions(rawSessions, filterCriteria) : []),
        [useClientPagination, rawSessions, filterCriteria],
    );

    const clientSorted = useMemo(
        () => (useClientPagination ? sortSessions(clientFiltered, sortKey, sortAsc) : []),
        [useClientPagination, clientFiltered, sortKey, sortAsc],
    );

    const displayTotal = useClientPagination ? clientFiltered.length : (paginatedResult?.total ?? 0);

    const totalPages = Math.max(1, Math.ceil(displayTotal / pageSize));
    const safePage = Math.min(page, totalPages);

    const displaySessions = useMemo(() => {
        if (useClientPagination) {
            return paginateSessions(clientSorted, safePage, pageSize);
        }
        return paginatedResult?.data ?? [];
    }, [useClientPagination, clientSorted, safePage, pageSize, paginatedResult]);

    const isLoading = useClientPagination ? isRawLoading : isPaginatedLoading;
    const isError = useClientPagination ? isRawError : isPaginatedError;

    const edgeReady = pendingEdge !== null && !isPaginatedLoading && !isPagePlaceholder;
    const edgeSession = edgeReady
        ? pendingEdge === 'first'
            ? displaySessions[0]
            : displaySessions[displaySessions.length - 1]
        : undefined;
    // The edge row counts as selected in the same render the page arrives, so the detail never blanks.
    const selectedId = edgeSession?.id ?? storedSelectedId;
    useEffect(() => {
        if (!edgeReady) return;
        setPendingEdge(null);
        if (edgeSession) setSelectedId(edgeSession.id);
    }, [edgeReady, edgeSession, setSelectedId]);

    const listedSession = useMemo(() => {
        const session = selectedId && !compareMode ? findById(selectedId, displaySessions, rawSessions) : null;
        return session?.user_id === workspaceOwnerId && session.status === 'completed' ? session : null;
    }, [selectedId, compareMode, displaySessions, rawSessions, workspaceOwnerId]);
    const {
        data: restoredSession,
        isLoading: isDetailLoading,
        isSuccess: detailReady,
        isError: isDetailError,
        error: detailError,
    } = useRoastSession(workspaceOwnerId, !listedSession && !compareMode ? (selectedId ?? '') : '');
    const selectedSession =
        listedSession ??
        (selectedId &&
        !compareMode &&
        restoredSession?.id === selectedId &&
        restoredSession.user_id === workspaceOwnerId &&
        restoredSession.status === 'completed'
            ? restoredSession
            : null);
    const missingDetail =
        (detailError as { code?: string } | null)?.code === 'PGRST116' ||
        (detailError as { status?: number } | null)?.status === 404;

    useEffect(() => {
        if (selectedId && !compareMode && !listedSession && ((detailReady && !selectedSession) || missingDetail)) {
            setSelectedId(null);
        }
    }, [selectedId, compareMode, listedSession, detailReady, selectedSession, missingDetail, setSelectedId]);

    // Prev/next walks the list as filtered and sorted. A batch opened from a profile has no list position.
    const navList = useClientPagination ? clientSorted : displaySessions;
    const navIndex = selectedSession && !focus ? navList.findIndex((s) => s.id === selectedSession.id) : -1;
    const navPosition = useClientPagination ? navIndex + 1 : (safePage - 1) * pageSize + navIndex + 1;
    const stepDetail = (dir: -1 | 1): void => {
        const target = navList[navIndex + dir];
        if (target) {
            setSelectedId(target.id);
            // Keep the list page on the open record so Back lands where the user is.
            if (useClientPagination) setPage(Math.floor((navIndex + dir) / pageSize) + 1);
            return;
        }
        setPage(safePage + dir);
        setPendingEdge(dir > 0 ? 'first' : 'last');
    };
    const detailNav = pendingEdge
        ? // Buttons stay in place, disabled, showing where the step lands.
          {
              position: pendingEdge === 'first' ? (safePage - 1) * pageSize + 1 : safePage * pageSize,
              total: displayTotal,
          }
        : navIndex < 0
          ? undefined
          : {
                position: navPosition,
                total: displayTotal,
                onPrev: navPosition > 1 ? () => stepDetail(-1) : undefined,
                onNext: navPosition < displayTotal ? () => stepDetail(1) : undefined,
            };

    const { exportSessions, exporting } = useExportXlsx();
    const refreshSessions = useRefreshRoastSessions(workspaceOwnerId);
    const [refreshing, setRefreshing] = useState(false);
    // Leading-edge throttle: one server round per REFRESH_THROTTLE_MS however fast the button is clicked.
    const handleRefresh = useMemo(
        () =>
            throttle(
                () => {
                    setRefreshing(true);
                    void refreshSessions().finally(() => setRefreshing(false));
                },
                REFRESH_THROTTLE_MS,
                { edges: ['leading'] },
            ),
        [refreshSessions],
    );
    useEffect(() => () => handleRefresh.cancel(), [handleRefresh]);
    const { mutateAsync: deleteSessionAsync } = useDeleteRoastSession(workspaceOwnerId);
    const { mutateAsync: createProfile } = useCreateRoastProfile(workspaceOwnerId);
    const { mutateAsync: setReference, isPending: settingReference } = useSetProfileReference(workspaceOwnerId);
    const { data: profiles = EMPTY_ARRAY, isSuccess: profilesReady } = useRoastProfiles(workspaceOwnerId);
    const focusProfile = focus ? profiles.find((profile) => profile.id === focus.profileId) : undefined;
    const isCurrentReference = Boolean(
        focus && selectedSession && focusProfile?.source_session_id === selectedSession.id,
    );
    const referenceProfileId = focus?.profileId ?? null;
    const canSetReference = Boolean(focusProfile && profilesReady && !isCurrentReference);

    const handleProfileCreated = useCallback(
        async (profileData: RoastProfile) => {
            const { id: _id, created_at: _createdAt, updated_at: _updatedAt, ...insert } = profileData;
            void _id;
            void _createdAt;
            void _updatedAt;
            await createProfile(insert);
        },
        [createProfile],
    );

    const deletingSession =
        deletingIds.length === 1 ? findById(deletingIds[0] ?? null, displaySessions, rawSessions) : null;

    // ── Handlers ──

    const handleRowClick = (id: string): void => {
        if (compareMode) {
            setCompareIds((prev) =>
                prev.includes(id)
                    ? prev.filter((x) => x !== id)
                    : prev.length >= COMPARE_COLORS.length
                      ? prev
                      : [...prev, id],
            );
            return;
        }
        setSelectedId(id);
    };

    const handleToggleCompareMode = useCallback(() => {
        if (compareMode) {
            setCompareMode(false);
            setCompareIds([]);
            return;
        }
        setCompareMode(true);
        setCompareIds(
            checkedIds.length > 0 ? checkedIds.slice(0, COMPARE_COLORS.length) : selectedId ? [selectedId] : [],
        );
        setSelectedId(null);
    }, [compareMode, selectedId, checkedIds, setSelectedId]);

    const compareSessions = useMemo(
        () => compareIds.map((id) => findById(id, rawSessions, displaySessions)).filter((session) => session != null),
        [compareIds, rawSessions, displaySessions],
    );

    const runExport = useCallback(
        (range: ExportDateRange) => {
            // Option B: export range is independent of list search/level/origin/date filters.
            const filtered = filterSessionsByDateRange(rawSessions, range.fromYM, range.toYM);
            void exportSessions(filtered);
        },
        [rawSessions, exportSessions],
    );

    const handleExportConfirm = useCallback(
        (range: ExportDateRange) => {
            setExportOpen(false);
            if (rawSessions.length === 0) {
                setPendingExportRange(range);
                return;
            }
            runExport(range);
        },
        [rawSessions.length, runExport],
    );

    useEffect(() => {
        if (isRawLoading || !pendingExportRange) return;
        runExport(pendingExportRange);
        setPendingExportRange(null);
    }, [isRawLoading, pendingExportRange, runExport]);

    const handleToggleChecked = useCallback((id: string) => {
        setCheckedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
    }, []);
    const handleToggleCheckAll = useCallback(() => {
        const pageIds = displaySessions.map((s) => s.id);
        setCheckedIds((prev) =>
            pageIds.every((id) => prev.includes(id))
                ? prev.filter((id) => !pageIds.includes(id))
                : [...new Set([...prev, ...pageIds])],
        );
    }, [displaySessions]);
    const handleCloseDelete = useCallback(() => {
        if (deletePending) return;
        setDeletingIds([]);
    }, [deletePending]);
    const handleConfirmDelete = useCallback(async () => {
        if (deletingIds.length === 0) return;
        setDeletePending(true);
        const results = await Promise.allSettled(deletingIds.map((id) => deleteSessionAsync(id)));
        setDeletePending(false);
        const failed = deletingIds.filter((_, i) => results[i]?.status === 'rejected');
        const deleted = new Set(deletingIds.filter((id) => !failed.includes(id)));
        setCheckedIds((prev) => prev.filter((id) => !deleted.has(id)));
        const selected = useNavigationStore.getState().historySessionId;
        if (selected && deleted.has(selected)) setSelectedId(null);
        setDeletingIds(failed);
        if (failed.length === 0) return;
        // 23503 = FK violation: a profile still points at this session (RESTRICT, #352)
        const blocked = results.some(
            (r) => r.status === 'rejected' && (r.reason as { code?: string } | null)?.code === '23503',
        );
        useToastStore.getState().show(blocked ? t('history.delete.blockedByProfile') : t('history.delete.failed'));
    }, [deletingIds, deleteSessionAsync, setSelectedId, t]);

    const renderContent = (): React.ReactNode => {
        if (isError || (selectedId && isDetailError && !missingDetail)) {
            return (
                <div className="rounded-2xl border border-border bg-main-bg p-8 text-center text-sm text-muted">
                    {t('history.error')}
                </div>
            );
        }
        if (isLoading) {
            return <HistorySkeleton />;
        }
        return (
            <HistoryTable
                sessions={displaySessions}
                total={totalSessions}
                filteredTotal={displayTotal}
                compareMode={compareMode}
                compareIds={compareIds}
                selectedIds={checkedIds}
                onRowClick={handleRowClick}
                onToggleSelect={handleToggleChecked}
                onToggleSelectAll={handleToggleCheckAll}
                sortKey={sortKey}
                sortAsc={sortAsc}
                onSort={setSort}
                page={safePage}
                totalPages={totalPages}
                pageSize={pageSize}
                onPageSizeChange={setPageSize}
                onPageChange={setPage}
            />
        );
    };

    return (
        <PageLayout maxWidth="none" fill={!selectedSession && !showCompare}>
            <div data-testid="history-page" className="contents">
                {showCompare && compareSessions.length >= 2 ? (
                    <SessionCompareModal
                        sessions={compareSessions}
                        title={t('history.compare.title', { count: compareSessions.length })}
                        backLabel={t('history.title')}
                        onClose={() => setShowCompare(false)}
                    />
                ) : selectedSession ? (
                    <HistorySessionDetail
                        session={selectedSession}
                        nav={detailNav}
                        onBack={() => {
                            setPendingEdge(null);
                            if (focus) useNavigationStore.getState().returnToProfile();
                            else setSelectedId(null);
                        }}
                        backLabel={focus ? (focusProfile?.name ?? t('sidebar.nav.profiles')) : undefined}
                        onSaveAsProfile={setPromoteSessionId}
                        isCurrentReference={isCurrentReference}
                        onSetReference={
                            canSetReference && referenceProfileId
                                ? () => {
                                      const profileId = referenceProfileId;
                                      if (settingReference || !profileId) return;
                                      void setReference(
                                          profileReferenceSelection(profileId, {
                                              kind: 'history',
                                              record: selectedSession,
                                          }),
                                      ).catch(() => {
                                          useToastStore.getState().show(t('profiles.detail.referenceFailed'));
                                      });
                                  }
                                : undefined
                        }
                    />
                ) : selectedId && isDetailLoading ? (
                    <HistorySkeleton />
                ) : (
                    <>
                        <PageHeader
                            title={t('history.title')}
                            subtitle={
                                isLoading
                                    ? t('history.subtitleLoading')
                                    : t('history.subtitle', { count: totalSessions })
                            }
                            className="shrink-0 flex-col gap-4 md:flex-row"
                            actions={
                                <div className="flex items-center gap-2">
                                    {!compareMode && checkedIds.length > 0 && (
                                        <SurfaceButton
                                            size="md"
                                            onClick={() => setDeletingIds(checkedIds)}
                                            className="text-(--color-phase-danger) hover:bg-(--color-phase-danger-bg)"
                                        >
                                            <Trash2 size={14} strokeWidth={2} />
                                            {t('history.delete.selected', { count: checkedIds.length })}
                                        </SurfaceButton>
                                    )}
                                    {compareMode ? (
                                        <>
                                            <span className="px-1 text-sm font-[450] leading-5 text-muted">
                                                {t('history.compare.sidebarTitle', { count: compareSessions.length })}
                                            </span>
                                            <SurfaceButton size="md" onClick={handleToggleCompareMode}>
                                                {t('common.cancel')}
                                            </SurfaceButton>
                                            <PillButton
                                                onClick={() => setShowCompare(true)}
                                                disabled={compareSessions.length < 2}
                                            >
                                                <GitCompare size={14} strokeWidth={2} />
                                                {compareSessions.length > 0
                                                    ? t('history.compare.open', { count: compareSessions.length })
                                                    : t('history.compare.button')}
                                            </PillButton>
                                        </>
                                    ) : (
                                        <>
                                            {totalSessions > 1 && (
                                                <SurfaceButton size="md" onClick={handleToggleCompareMode}>
                                                    <GitCompare size={14} strokeWidth={2} />
                                                    {t('history.compare.button')}
                                                </SurfaceButton>
                                            )}
                                            <SurfaceButton
                                                size="md"
                                                onClick={() => setExportOpen(true)}
                                                disabled={exporting}
                                            >
                                                <Download size={14} strokeWidth={2} />
                                                {t('history.exportXlsx')}
                                            </SurfaceButton>
                                            <SurfaceButton
                                                size="md"
                                                onClick={() => setImportOwnerId(workspaceOwnerId)}
                                                disabled={!isWorkspaceReady || !workspaceOwnerId}
                                            >
                                                <FileUp size={14} strokeWidth={2} />
                                                {t('history.import.title')}
                                            </SurfaceButton>
                                        </>
                                    )}
                                </div>
                            }
                        />

                        <div className="mb-6 flex shrink-0 flex-col gap-3 lg:flex-row lg:items-center">
                            <div className="flex min-w-0 flex-1 items-center gap-2 sm:max-w-64 h-10 rounded-xl border border-border bg-input-bg px-3 py-2 shadow-xs focus-within:border-secondary">
                                <Search size={14} strokeWidth={2} className="text-muted" />
                                <input
                                    className="w-full border-none bg-transparent text-[13px] tracking-[0.14px] text-primary outline-none placeholder:text-muted font-body"
                                    value={search}
                                    onChange={(e) => setSearch(e.target.value)}
                                    placeholder={t('history.searchPlaceholder')}
                                />
                            </div>
                            <div className="flex flex-wrap items-center gap-2">
                                <FilterDropdown
                                    label={t('history.allLevels')}
                                    value={levelFilter}
                                    options={ROAST_LEVELS.filter((l) => rawSessions.some((s) => s.roast_level === l))}
                                    onSelect={setLevelFilter}
                                />
                                <FilterDropdown
                                    label={t('history.allOrigins')}
                                    value={originFilter}
                                    options={uniqueOrigins}
                                    onSelect={setOriginFilter}
                                />
                                <FilterDropdown
                                    label={t('history.table.profile')}
                                    value={profileFilter}
                                    options={[...profileOptions.keys()]}
                                    optionLabel={(id) => profileOptions.get(id) ?? id}
                                    onSelect={setProfileFilter}
                                />
                                <DateRangeFilter
                                    preset={datePreset}
                                    fromYM={fromYM}
                                    toYM={toYM}
                                    monthOptions={monthOptions}
                                    onPresetChange={setDatePreset}
                                    onFromYM={setFromYM}
                                    onToYM={setToYM}
                                />
                                <button
                                    type="button"
                                    onClick={handleRefresh}
                                    disabled={refreshing}
                                    aria-label={t('history.refresh')}
                                    title={t('history.refresh')}
                                    className="flex h-10 w-10 shrink-0 cursor-pointer items-center justify-center rounded-xl border border-border bg-input-bg text-muted shadow-xs transition hover:text-primary disabled:cursor-default"
                                >
                                    <RefreshCw
                                        size={14}
                                        strokeWidth={2}
                                        className={refreshing ? 'animate-spin' : undefined}
                                    />
                                </button>
                                <HistoryColumnsMenu />
                                {isFiltered && (
                                    <LinkButton size="sm" onClick={resetFilters}>
                                        {t('history.resetFilters')}
                                    </LinkButton>
                                )}
                            </div>
                        </div>

                        {renderContent()}
                    </>
                )}
                {promoteSessionId != null && (
                    <NewProfileModal
                        open
                        initialSessionId={promoteSessionId}
                        onClose={() => setPromoteSessionId(null)}
                        onCreated={handleProfileCreated}
                    />
                )}
                <DangerDeleteConfirmModal
                    open={deletingIds.length > 0}
                    titleId="delete-session-modal-title"
                    showIcon={false}
                    title={t('history.delete.title')}
                    description={
                        deletingIds.length > 1
                            ? t('history.delete.descriptionMany', { count: deletingIds.length })
                            : t('history.delete.description', {
                                  name: deletingSession
                                      ? `${sessionRoastTitle(deletingSession) ?? ''} (${formatDateTimeShort(deletingSession.roasted_at)})`.trim()
                                      : '',
                              })
                    }
                    cancelLabel={t('history.delete.cancel')}
                    confirmLabel={t('history.delete.confirm')}
                    pendingLabel={`${t('history.delete.confirm')}…`}
                    isLoading={deletePending}
                    onClose={handleCloseDelete}
                    onConfirm={() => void handleConfirmDelete()}
                />
                <ExportXlsxModal
                    open={exportOpen}
                    onClose={() => setExportOpen(false)}
                    monthOptions={monthOptions}
                    sessionsMeta={filterMeta}
                    onConfirm={handleExportConfirm}
                />
                {isWorkspaceReady && importOwnerId === workspaceOwnerId && importOwnerId && (
                    <HistoryImportModal onClose={() => setImportOwnerId(null)} />
                )}
            </div>
        </PageLayout>
    );
};
