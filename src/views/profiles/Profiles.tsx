import { useMachines } from '@entities/machine';
import { useActiveWorkspace } from '@entities/organization';
import { useProfile, useUpdateProfile } from '@entities/profile';
import { useRoastSessions } from '@entities/roast';
import {
    type RoastProfileWithSource,
    resolveSourceSession,
    roastProfileCopyInsert,
    useCreateRoastProfile,
    useDeleteRoastProfile,
    useRoastProfileCurve,
    useRoastProfiles,
    useUpdateRoastProfile,
} from '@entities/roast-profile';
import { formatTemp, useRoastSettings } from '@features/active-roast';
import { generateProfileCurve } from '@shared/data/roast-profiles';
import { COMPARE_COLORS } from '@shared/lib/compare-style';
import { EMPTY_ARRAY } from '@shared/lib/empty';
import { formatDuration } from '@shared/lib/format';
import { useAuthStore } from '@shared/store/auth';
import { useCatalogVisibility } from '@shared/store/catalog-visibility';
import { useNavigationStore } from '@shared/store/navigation';
import { useToastStore } from '@shared/store/toast';
import { useWorkspaceStore } from '@shared/store/workspace';
import type { RoastProfile, RoastSessionWithRelations } from '@shared/types/database.types';
import { Badge } from '@shared/ui/Badge';
import { Card } from '@shared/ui/Card';
import { CatalogVisibilityButton, CatalogVisibilityFilter } from '@shared/ui/CatalogVisibilityControls';
import { Chip } from '@shared/ui/Chip';
import { MasterDetailLayout } from '@shared/ui/MasterDetailLayout';
import { PageHeader } from '@shared/ui/PageHeader';
import { PageLayout } from '@shared/ui/PageLayout';
import { PillButton } from '@shared/ui/PillButton';
import { SearchField } from '@shared/ui/SearchField';
import { Skeleton } from '@shared/ui/Skeleton';
import { Sparkline } from '@shared/ui/Sparkline';
import { SurfaceButton } from '@shared/ui/SurfaceButton';
import { NewProfileModal } from '@widgets/new-profile-modal';
import { ProfileDetail } from '@widgets/profile-detail/ui/ProfileDetail';
import { SessionCompareModal } from '@widgets/session-compare/ui/SessionCompareModal';
import { Check, GitCompare, Plus, Star } from 'lucide-react';
import { type ReactNode, useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ALL_MACHINES, matchesProfileMachine, profileMachineOptions } from './lib/profile-machines';

const PROFILE_SKELETON_COUNT = 5;

const ProfileCardSkeleton = () => (
    <div className="rounded-2xl border border-border bg-main-bg px-4 pt-4 pb-2">
        <Skeleton width="100%" height={44} borderRadius="6px" />
        <div className="mt-3 flex flex-col gap-1.5">
            <Skeleton width={132} height={13} borderRadius="4px" />
            <Skeleton width={96} height={12} borderRadius="4px" />
        </div>
    </div>
);

const ProfileListSkeleton = ({ label }: { label: string }) => (
    <div className="flex flex-col gap-2" role="status" aria-busy="true" aria-label={label}>
        {Array.from({ length: PROFILE_SKELETON_COUNT }, (_, i) => (
            <ProfileCardSkeleton key={i} />
        ))}
    </div>
);

const ProfileDetailSkeleton = () => (
    <Card aria-hidden data-testid="profile-detail-skeleton" padding="lg" className="min-w-0">
        <div className="mb-5 flex items-start justify-between gap-3">
            <Skeleton width={220} height={28} borderRadius="6px" />
            <div className="flex shrink-0 gap-1.5">
                <Skeleton width={72} height={32} borderRadius="9999px" />
                <Skeleton width={32} height={32} borderRadius="8px" />
                <Skeleton width={32} height={32} borderRadius="8px" />
            </div>
        </div>
        <div className="mb-5">
            <Skeleton width={96} height={12} borderRadius="4px" />
            <div className="mt-2">
                <Skeleton width="100%" height={160} borderRadius="8px" />
            </div>
        </div>
        <div className="@container mb-6">
            <div className="grid gap-6 pb-6 @[556px]:grid-cols-[minmax(140px,0.78fr)_minmax(0,2fr)] @[556px]:gap-8">
                <div className="flex items-center justify-between gap-4 self-center @[556px]:block">
                    <Skeleton width={80} height={12} borderRadius="4px" />
                    <Skeleton className="@[556px]:mt-3" width={120} height={48} borderRadius="4px" />
                </div>
                <div className="grid grid-cols-2 gap-x-6 gap-y-7 py-1">
                    {Array.from({ length: 4 }, (_, i) => (
                        <Skeleton key={i} width="100%" height={28} borderRadius="4px" />
                    ))}
                </div>
            </div>
            <div className="h-9 border-t border-border" />
        </div>
        <div className="flex gap-2.5">
            <Skeleton className="flex-1" height={40} borderRadius="9999px" />
            <Skeleton width={96} height={40} borderRadius="9999px" />
        </div>
    </Card>
);

/**
 * A profile's row in the compare report: its reference roast, titled and keyed by the profile.
 * A duplicated profile shares its reference roast, so the roast id cannot key the row.
 */
const referenceRoastRow = (
    profile: RoastProfileWithSource,
    session: RoastSessionWithRelations,
): RoastSessionWithRelations => ({ ...session, id: profile.id, batch_name: profile.name, roast_profiles: null });

export const Profiles = () => {
    const { t } = useTranslation();
    const unit = useRoastSettings().temperatureUnit;
    const user = useAuthStore((s) => s.user);
    const activeOwnerId = useWorkspaceStore((s) => s.activeOwnerId);
    const { workspaceOwnerId } = useActiveWorkspace();
    const { data: profiles = EMPTY_ARRAY, batchCounters, isLoading, isError } = useRoastProfiles(workspaceOwnerId);
    const listFailed = isError && !isLoading && profiles.length === 0;
    const { mutateAsync: createProfile } = useCreateRoastProfile(workspaceOwnerId);
    const { mutate: deleteProfile } = useDeleteRoastProfile(workspaceOwnerId);
    const { mutateAsync: updateRoastProfile } = useUpdateRoastProfile(workspaceOwnerId);
    const { data: userProfile } = useProfile(user?.id ?? '');
    const { mutate: updateProfile } = useUpdateProfile(user?.id ?? '');

    const selectedId = useNavigationStore((state) => state.selectedProfileId);
    const setSelectedId = useNavigationStore((state) => state.selectProfile);
    const defaultId = userProfile?.default_roast_profile_id ?? null;
    const [comparison, setComparison] = useState<string[] | null>(null);
    const compareMode = comparison !== null;
    const compareIds = comparison ?? [];
    const [showCompare, setShowCompare] = useState(false);
    const { data: sessions } = useRoastSessions(workspaceOwnerId, 'completed', { enabled: compareMode });
    const compareSessions = useMemo(
        () =>
            (comparison ?? []).flatMap((id) => {
                const profile = profiles.find((p) => p.id === id);
                const session = sessions?.find((s) => s.id === profile?.source_session_id);
                return profile && session ? [referenceRoastRow(profile, session)] : [];
            }),
        [comparison, profiles, sessions],
    );
    const [profileModal, setProfileModal] = useState<'new' | 'edit' | null>(null);
    const [search, setSearch] = useState('');
    const [showHidden, setShowHidden] = useState(false);
    const machines = useMachines((s) => s.machines);
    const [machineFilter, setMachineFilter] = useState(ALL_MACHINES);
    const { hidden, setHidden } = useCatalogVisibility(user?.id ?? '', workspaceOwnerId, 'profiles');
    // Counts follow the hidden toggle so each chip matches the list it opens.
    const listedProfiles = useMemo(
        () => (showHidden ? profiles : profiles.filter((profile) => !hidden.has(profile.id))),
        [profiles, hidden, showHidden],
    );
    const machineOptions = useMemo(() => profileMachineOptions(listedProfiles, machines), [listedProfiles, machines]);
    // A machine whose last profile is gone drops out of the options; its filter would hide everything.
    const activeMachineFilter = machineOptions.has(machineFilter) ? machineFilter : ALL_MACHINES;

    useEffect(() => {
        if (!isLoading && !isError && !profiles.some((profile) => profile.id === selectedId)) {
            setSelectedId(profiles[0]?.id ?? null);
        }
    }, [profiles, isLoading, isError, selectedId, setSelectedId]);

    const sortedProfiles = useMemo(() => {
        const q = search.trim().toLowerCase();
        const filtered = q
            ? profiles.filter((p) => {
                  const haystack = [p.name, p.target_level, p.default_bean?.name, p.default_blend?.name]
                      .filter(Boolean)
                      .join(' ')
                      .toLowerCase();
                  return haystack.includes(q);
              })
            : profiles;
        return filtered
            .filter((profile) => matchesProfileMachine(profile, activeMachineFilter))
            .filter((profile) => showHidden || !hidden.has(profile.id))
            .sort((a, b) => {
                if (!defaultId) return 0;
                if (a.id === defaultId) return -1;
                if (b.id === defaultId) return 1;
                return 0;
            });
    }, [profiles, search, defaultId, hidden, showHidden, activeMachineFilter]);

    const selected = sortedProfiles.find((p) => p.id === selectedId) ?? sortedProfiles[0] ?? null;
    const selectedVisibleId = selected?.id ?? null;

    const syntheticCurve = (p: RoastProfileWithSource) =>
        generateProfileCurve(p.drop_temp_celsius ?? 200, p.duration_sec ?? 720);

    const selectedTsvPath = selected ? (resolveSourceSession(selected.source_session)?.tsv_path ?? null) : null;
    const { data: selectedRealCurve = EMPTY_ARRAY } = useRoastProfileCurve(selectedTsvPath);
    const selectedHasReal = selectedRealCurve.length > 0;

    const setDefault = (id: string | null) => {
        updateProfile({ default_roast_profile_id: id });
    };

    const enterCompareMode = () => {
        setComparison(selectedVisibleId ? [selectedVisibleId] : []);
    };

    const exitCompareMode = () => {
        setComparison(null);
        setShowCompare(false);
    };

    const toggleCompareId = (id: string) => {
        setComparison((prev) => {
            if (prev === null) return null;
            return prev.includes(id) ? prev.filter((x) => x !== id) : prev.length >= 4 ? prev : [...prev, id];
        });
    };

    const handleProfileClick = (id: string, shiftKey: boolean) => {
        if (compareMode) {
            toggleCompareId(id);
            return;
        }
        if (shiftKey && id !== selectedVisibleId) {
            setComparison([selectedVisibleId ?? id, id]);
            return;
        }
        setSelectedId(id);
    };

    const selectCreatedProfile = (id: string) => {
        if (
            useAuthStore.getState().user?.id !== user?.id ||
            useWorkspaceStore.getState().activeOwnerId !== activeOwnerId
        )
            return;
        setSelectedId(id);
    };

    const handleCreated = async (profileData: RoastProfile) => {
        const { id: _id, created_at: _createdAt, updated_at: _updatedAt, ...insert } = profileData;
        void _id;
        void _createdAt;
        void _updatedAt;
        const created = await createProfile(insert);
        selectCreatedProfile(created.id);
    };

    const handleDuplicate = async (profile: RoastProfileWithSource) => {
        try {
            const created = await createProfile(
                roastProfileCopyInsert(profile, `${profile.name} (${t('profiles.detail.duplicate')})`),
            );
            selectCreatedProfile(created.id);
        } catch {
            // MutationCache reports the failure.
            useToastStore.getState().show(t('profiles.detail.duplicateFailed'));
        }
    };

    const handleDelete = (id: string) => {
        deleteProfile(id);
        if (id === defaultId) {
            updateProfile({ default_roast_profile_id: null });
        }
        if (selectedVisibleId === id) setSelectedId(sortedProfiles.find((p) => p.id !== id)?.id ?? null);
    };

    const renderDetail = (): ReactNode => {
        if (isLoading) return <ProfileDetailSkeleton />;
        if (compareMode) {
            return (
                <Card padding="lg" className="flex min-h-[320px] flex-col items-center justify-center gap-3">
                    <GitCompare size={32} strokeWidth={1.5} color="var(--color-muted)" />
                    <p className="text-sm tracking-[0.14px] text-muted">{t('profiles.detail.selectToCompare')}</p>
                </Card>
            );
        }
        if (!selected) return null;
        return (
            <ProfileDetail
                key={selected.id}
                selected={selected}
                batchNumber={batchCounters ? (batchCounters[selected.id] ?? 0) : undefined}
                selectedRealCurve={selectedRealCurve}
                selectedHasReal={selectedHasReal}
                defaultId={defaultId}
                onSetDefault={setDefault}
                onEdit={() => setProfileModal('edit')}
                onDuplicate={(profile) => void handleDuplicate(profile)}
                onDelete={handleDelete}
            />
        );
    };

    const profileList = (
        <div className="flex h-full min-h-0 flex-col">
            <SearchField
                type="search"
                aria-label={t('profiles.searchPlaceholder')}
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder={t('profiles.searchPlaceholder')}
                className="mb-3"
            />
            {machineOptions.size > 1 && (
                <div role="group" aria-label={t('profiles.machineFilter')} className="mb-3 flex flex-wrap gap-1.5">
                    {[
                        [ALL_MACHINES, { name: t('profiles.allMachines'), count: listedProfiles.length }] as const,
                        ...machineOptions,
                    ].map(([id, option]) => {
                        const selected = activeMachineFilter === id;
                        return (
                            <Chip key={id} selected={selected} onClick={() => setMachineFilter(id)}>
                                {option.name}
                                <span className={selected ? 'opacity-70' : 'text-muted'}>{option.count}</span>
                            </Chip>
                        );
                    })}
                </div>
            )}
            <div className="mb-6">
                <CatalogVisibilityFilter checked={showHidden} onChange={setShowHidden} />
            </div>
            {isLoading ? (
                <ProfileListSkeleton label={t('common.loading')} />
            ) : (
                <div className="-mx-1 flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto px-1 pb-1">
                    {compareMode && (
                        <p className="text-[11px] font-medium text-muted tracking-[0.4px] px-1 mb-0.5">
                            {compareIds.length === 0
                                ? t('profiles.compare.selectPrompt')
                                : compareIds.length >= 4
                                  ? t('profiles.compare.maxSelected')
                                  : t('profiles.compare.selected', { count: compareIds.length })}
                        </p>
                    )}
                    {sortedProfiles.map((profile) => {
                        const isSelected = !compareMode && selectedVisibleId === profile.id;
                        const compareIdx = compareMode ? compareIds.indexOf(profile.id) : -1;
                        const isCompareSelected = compareIdx !== -1;
                        const atCapacity = compareMode && compareIds.length >= 4 && !isCompareSelected;
                        const sparkColor = isCompareSelected
                            ? COMPARE_COLORS[compareIdx]
                            : isSelected
                              ? 'var(--color-primary)'
                              : '#b3b0aa';

                        return (
                            <div
                                key={profile.id}
                                className={`relative shrink-0 bg-main-bg rounded-2xl px-4 pb-2 pt-4 transition-all duration-150 border focus-within:ring-2 focus-within:ring-strong-border ${atCapacity ? 'opacity-40 cursor-not-allowed' : 'cursor-pointer'} ${isSelected || isCompareSelected ? 'border-strong-border shadow-xs' : 'border-border hover:border-strong-border'}`}
                            >
                                {/* ponytail: stretched button = whole card is the hit target; nested hide button sits above it */}
                                <button
                                    type="button"
                                    aria-labelledby={`profile-${profile.id}-name profile-${profile.id}-meta`}
                                    aria-pressed={compareMode ? isCompareSelected : undefined}
                                    aria-current={isSelected ? 'true' : undefined}
                                    disabled={atCapacity}
                                    onClick={(e) => handleProfileClick(profile.id, e.shiftKey)}
                                    className="absolute inset-0 cursor-[inherit] rounded-2xl border-none bg-transparent outline-none"
                                />
                                {compareMode && (
                                    <div className="pointer-events-none flex justify-end -mt-1 mb-1" aria-hidden="true">
                                        <div
                                            className={`w-4 h-4 rounded flex items-center justify-center transition-colors ${isCompareSelected ? 'text-white' : 'bg-surface '}`}
                                            style={
                                                isCompareSelected
                                                    ? { backgroundColor: COMPARE_COLORS[compareIdx] }
                                                    : undefined
                                            }
                                        >
                                            {isCompareSelected && <Check size={9} strokeWidth={3} />}
                                        </div>
                                    </div>
                                )}

                                <div className="pointer-events-none relative mb-1 flex justify-end [&>button]:pointer-events-auto">
                                    <CatalogVisibilityButton
                                        hidden={hidden.has(profile.id)}
                                        name={profile.name}
                                        onToggle={() => setHidden(profile.id, !hidden.has(profile.id))}
                                    />
                                </div>
                                <div aria-hidden="true" className="pointer-events-none">
                                    <Sparkline data={syntheticCurve(profile)} color={sparkColor} />
                                </div>

                                <div className="pointer-events-none flex items-start justify-between mt-3">
                                    <div>
                                        <div
                                            id={`profile-${profile.id}-name`}
                                            className="flex items-center gap-1.25 mb-px"
                                        >
                                            <span className="text-sm font-medium leading-5 text-primary tracking-[0.14px]">
                                                {profile.name}
                                            </span>
                                            {batchCounters && (
                                                <Badge
                                                    size="sm"
                                                    className="tabular-nums"
                                                    title={t('history.batchNumbers.label')}
                                                    data-testid="profile-batch-number"
                                                >
                                                    #{batchCounters[profile.id] ?? 0}
                                                </Badge>
                                            )}
                                            {defaultId === profile.id && (
                                                <Star
                                                    size={11}
                                                    strokeWidth={2}
                                                    fill="currentColor"
                                                    className="text-warning-solid"
                                                    role="img"
                                                    aria-label={t('profiles.detail.default')}
                                                />
                                            )}
                                        </div>
                                        <div
                                            id={`profile-${profile.id}-meta`}
                                            className="text-[12px] text-muted tracking-[0.14px]"
                                        >
                                            {profile.drop_temp_celsius != null
                                                ? `${t('profiles.drop')} ${formatTemp(profile.drop_temp_celsius, unit)}`
                                                : profile.target_level}
                                            {profile.duration_sec != null &&
                                                ` · ${formatDuration(profile.duration_sec)}`}
                                        </div>
                                    </div>
                                </div>
                            </div>
                        );
                    })}
                </div>
            )}
        </div>
    );

    if (showCompare && compareSessions.length >= 2) {
        return (
            <PageLayout>
                <SessionCompareModal
                    sessions={compareSessions}
                    title={t('profiles.compare.title', { count: compareSessions.length })}
                    backLabel={t('profiles.title')}
                    onClose={() => setShowCompare(false)}
                />
            </PageLayout>
        );
    }

    return (
        <PageLayout fill>
            <PageHeader
                title={t('profiles.title')}
                subtitle={isLoading || listFailed ? undefined : t('profiles.subtitle', { count: profiles.length })}
                actions={
                    <div className="flex gap-2 items-center">
                        {profiles.length > 1 && (
                            <SurfaceButton
                                size="md"
                                onClick={compareMode ? exitCompareMode : enterCompareMode}
                                className={
                                    compareMode
                                        ? 'border-transparent bg-action text-on-action hover:bg-action hover:opacity-85'
                                        : undefined
                                }
                            >
                                <GitCompare size={14} strokeWidth={2} />
                                {compareMode ? t('profiles.compare.exit') : t('profiles.compare.enter')}
                            </SurfaceButton>
                        )}
                        {compareMode && (
                            <PillButton onClick={() => setShowCompare(true)} disabled={compareSessions.length < 2}>
                                {t('history.compare.open', { count: compareSessions.length })}
                            </PillButton>
                        )}
                        <PillButton onClick={() => setProfileModal('new')}>
                            <Plus size={15} strokeWidth={2.5} />
                            {t('profiles.newProfile')}
                        </PillButton>
                    </div>
                }
            />

            {listFailed ? (
                <Card role="alert" padding="lg" className="text-center text-sm text-muted">
                    {t('profiles.loadError')}
                </Card>
            ) : !isLoading && profiles.length === 0 ? (
                <Card padding="xl" className="flex flex-col items-center justify-center gap-4">
                    <p className="text-sm text-muted tracking-[0.14px]">{t('profiles.empty')}</p>
                    <PillButton onClick={() => setProfileModal('new')}>
                        <Plus size={14} strokeWidth={2.5} />
                        {t('profiles.createFirst')}
                    </PillButton>
                </Card>
            ) : (
                <MasterDetailLayout fill left={profileList} detail={renderDetail()} />
            )}

            {profileModal === 'new' && (
                <NewProfileModal open onClose={() => setProfileModal(null)} onCreated={handleCreated} />
            )}
            {profileModal === 'edit' && selected && (
                <NewProfileModal
                    open
                    onClose={() => setProfileModal(null)}
                    onCreated={() => {}}
                    editingProfile={selected}
                    onUpdated={async (updated) => {
                        await updateRoastProfile(updated);
                        setProfileModal(null);
                    }}
                />
            )}
        </PageLayout>
    );
};
