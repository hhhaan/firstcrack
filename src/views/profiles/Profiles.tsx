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
import { COMPARE_COLORS } from '@shared/lib/compare-style';
import { EMPTY_ARRAY } from '@shared/lib/empty';
import { formatDuration } from '@shared/lib/format';
import { useAuthStore } from '@shared/store/auth';
import { useCatalogVisibility } from '@shared/store/catalog-visibility';
import { useNavigationStore } from '@shared/store/navigation';
import { useToastStore } from '@shared/store/toast';
import type { RoastProfile, RoastSessionWithRelations } from '@shared/types/database.types';
import { Badge } from '@shared/ui/Badge';
import { Button } from '@shared/ui/Button';
import { Card } from '@shared/ui/Card';
import { CatalogVisibilityButton, CatalogVisibilityFilter } from '@shared/ui/CatalogVisibilityControls';
import { MasterDetailLayout } from '@shared/ui/MasterDetailLayout';
import { PageHeader } from '@shared/ui/PageHeader';
import { PageLayout } from '@shared/ui/PageLayout';
import { PillButton } from '@shared/ui/PillButton';
import { SearchField } from '@shared/ui/SearchField';
import { Skeleton } from '@shared/ui/Skeleton';
import { NewProfileModal } from '@widgets/new-profile-modal';
import { ProfileDetail } from '@widgets/profile-detail/ui/ProfileDetail';
import { SessionCompareModal } from '@widgets/session-compare/ui/SessionCompareModal';
import { Check, GitCompare, Plus, Star } from 'lucide-react';
import { type ReactNode, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';

const PROFILE_SKELETON_COUNT = 5;

const ProfileCardSkeleton = () => (
    <div
        data-testid="profile-row-skeleton"
        className="flex min-h-22 items-center justify-between gap-3 rounded-2xl border border-border bg-main-bg p-3"
    >
        <div className="flex min-w-0 flex-1 flex-col gap-2">
            <Skeleton width="75%" height={16} borderRadius="4px" />
            <Skeleton width="60%" height={12} borderRadius="4px" />
            <Skeleton width="35%" height={12} borderRadius="4px" />
        </div>
        <Skeleton width={28} height={28} borderRadius="8px" />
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
    <Card aria-hidden data-testid="profile-detail-skeleton" padding="md" className="min-w-0">
        <div className="flex items-start justify-between gap-3">
            <div className="min-w-0 flex-1">
                <Skeleton width="60%" height={28} borderRadius="6px" />
                <Skeleton className="mt-2" width="40%" height={16} borderRadius="4px" />
            </div>
            <div className="flex shrink-0 gap-1.5">
                <Skeleton width={72} height={32} borderRadius="9999px" />
                <Skeleton width={32} height={32} borderRadius="8px" />
            </div>
        </div>
        <div className="my-5 grid grid-cols-5 gap-3 border-y border-border py-5">
            {Array.from({ length: 5 }, (_, i) => (
                <div key={i} className="min-w-0">
                    <Skeleton width="75%" height={12} borderRadius="4px" />
                    <Skeleton className="mt-3" width="90%" height={24} borderRadius="4px" />
                </div>
            ))}
        </div>
        <Skeleton width={120} height={16} borderRadius="4px" />
        <Skeleton className="mt-4" width="100%" height={280} borderRadius="8px" />
        <div className="mt-5 flex items-center justify-between gap-3 border-t border-border pt-4">
            <Skeleton width={144} height={16} borderRadius="4px" />
            <Skeleton width={160} height={40} borderRadius="9999px" />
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
    const { workspaceOwnerId } = useActiveWorkspace();
    const { data: profiles = EMPTY_ARRAY, batchCounters, isLoading, isError } = useRoastProfiles(workspaceOwnerId);
    const listFailed = isError && !isLoading && profiles.length === 0;
    const { mutateAsync: createProfile } = useCreateRoastProfile(workspaceOwnerId);
    const { mutate: deleteProfile } = useDeleteRoastProfile(workspaceOwnerId);
    const { mutateAsync: updateRoastProfile } = useUpdateRoastProfile(workspaceOwnerId);
    const { data: userProfile } = useProfile(user?.id ?? '');
    const { mutate: updateProfile } = useUpdateProfile(user?.id ?? '');

    // The profile a batch detail was opened from is selected again on return.
    const [selectedId, setSelectedId] = useState(() => useNavigationStore.getState().profileReturnId);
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
    const { hidden, setHidden } = useCatalogVisibility(user?.id ?? '', workspaceOwnerId, 'profiles');

    const sortedProfiles = useMemo(() => {
        const q = search.trim().toLowerCase();
        const filtered = q
            ? profiles.filter((p) => {
                  const haystack = [
                      p.name,
                      p.target_level,
                      p.default_bean?.name,
                      p.default_blend?.name,
                      batchCounters ? `#${batchCounters[p.id] ?? 0}` : null,
                  ]
                      .filter(Boolean)
                      .join(' ')
                      .toLowerCase();
                  return haystack.includes(q);
              })
            : profiles;
        return filtered
            .filter((profile) => showHidden || !hidden.has(profile.id))
            .sort((a, b) => {
                if (!defaultId) return 0;
                if (a.id === defaultId) return -1;
                if (b.id === defaultId) return 1;
                return 0;
            });
    }, [profiles, search, defaultId, hidden, showHidden, batchCounters]);

    const selected = sortedProfiles.find((p) => p.id === selectedId) ?? sortedProfiles[0] ?? null;
    const selectedVisibleId = selected?.id ?? null;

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

    const handleCreated = async (profileData: RoastProfile) => {
        const { id: _id, created_at: _createdAt, updated_at: _updatedAt, ...insert } = profileData;
        void _id;
        void _createdAt;
        void _updatedAt;
        const created = await createProfile(insert);
        setSelectedId(created.id);
    };

    const handleDuplicate = async (profile: RoastProfileWithSource) => {
        try {
            const created = await createProfile(
                roastProfileCopyInsert(profile, `${profile.name} (${t('profiles.detail.duplicate')})`),
            );
            setSelectedId(created.id);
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
            <CatalogVisibilityFilter checked={showHidden} onChange={setShowHidden} />
            {isLoading ? (
                <ProfileListSkeleton label={t('common.loading')} />
            ) : (
                <div className="-mx-1 flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto visible-scrollbar px-1 pb-1">
                    {compareMode && (
                        <p className="px-1 text-xs font-medium text-muted">
                            {compareIds.length === 0
                                ? t('profiles.compare.selectPrompt')
                                : compareIds.length >= 4
                                  ? t('profiles.compare.maxSelected')
                                  : t('profiles.compare.selected', { count: compareIds.length })}
                        </p>
                    )}
                    {sortedProfiles.length === 0 && (
                        <p className="px-3 py-8 text-center text-sm text-muted">{t('profiles.noResults')}</p>
                    )}
                    {sortedProfiles.map((profile) => {
                        const isSelected = !compareMode && selectedVisibleId === profile.id;
                        const compareIdx = compareMode ? compareIds.indexOf(profile.id) : -1;
                        const isCompareSelected = compareIdx !== -1;
                        const atCapacity = compareMode && compareIds.length >= 4 && !isCompareSelected;
                        return (
                            <div
                                key={profile.id}
                                data-testid={`profile-list-item-${profile.id}`}
                                className={`relative flex min-h-22 shrink-0 items-center gap-3 rounded-2xl border p-3 transition-colors focus-within:ring-2 focus-within:ring-strong-border ${atCapacity ? 'opacity-40' : ''} ${isSelected || isCompareSelected ? 'border-primary bg-surface-elevated shadow-xs' : 'border-border bg-main-bg hover:border-strong-border'}`}
                            >
                                <button
                                    type="button"
                                    aria-labelledby={`profile-${profile.id}-name profile-${profile.id}-meta${profile.target_level ? ` profile-${profile.id}-level` : ''}`}
                                    aria-pressed={compareMode ? isCompareSelected : undefined}
                                    aria-current={isSelected ? 'true' : undefined}
                                    title={profile.name}
                                    disabled={atCapacity}
                                    onClick={(e) => handleProfileClick(profile.id, e.shiftKey)}
                                    className="absolute inset-0 rounded-2xl border-none bg-transparent outline-none enabled:cursor-pointer disabled:cursor-not-allowed"
                                />
                                {compareMode && (
                                    <div
                                        aria-hidden="true"
                                        className={`pointer-events-none flex size-5 shrink-0 items-center justify-center rounded border ${isCompareSelected ? 'border-transparent text-on-action' : 'border-strong-border'}`}
                                        style={
                                            isCompareSelected
                                                ? { backgroundColor: COMPARE_COLORS[compareIdx] }
                                                : undefined
                                        }
                                    >
                                        {isCompareSelected && <Check size={12} strokeWidth={2.5} />}
                                    </div>
                                )}
                                <div className="pointer-events-none min-w-0 flex-1">
                                    <div
                                        id={`profile-${profile.id}-name`}
                                        className="flex min-w-0 items-center gap-1.5"
                                    >
                                        <span className="truncate text-sm font-medium leading-5 text-primary">
                                            {profile.name}
                                        </span>
                                        {batchCounters && (
                                            <Badge
                                                size="sm"
                                                className="shrink-0"
                                                title={t('history.batchNumbers.label')}
                                                data-testid="profile-batch-number"
                                            >
                                                #{batchCounters[profile.id] ?? 0}
                                            </Badge>
                                        )}
                                        {defaultId === profile.id && (
                                            <Star
                                                size={12}
                                                fill="currentColor"
                                                className="shrink-0 text-warning"
                                                role="img"
                                                aria-label={t('profiles.detail.default')}
                                            />
                                        )}
                                    </div>
                                    <div
                                        id={`profile-${profile.id}-meta`}
                                        className="mt-1 truncate text-xs text-secondary"
                                    >
                                        {profile.drop_temp_celsius != null &&
                                            `${t('profiles.drop')} ${formatTemp(profile.drop_temp_celsius, unit)}`}
                                        {profile.drop_temp_celsius != null && profile.duration_sec != null && ' · '}
                                        {profile.duration_sec != null && formatDuration(profile.duration_sec)}
                                    </div>
                                    {profile.target_level && (
                                        <div
                                            id={`profile-${profile.id}-level`}
                                            className="mt-0.5 truncate text-xs text-muted"
                                        >
                                            {profile.target_level}
                                        </div>
                                    )}
                                </div>
                                <div className="relative flex shrink-0 items-center gap-0.5">
                                    <CatalogVisibilityButton
                                        hidden={hidden.has(profile.id)}
                                        name={profile.name}
                                        onToggle={() => {
                                            const nextHidden = !hidden.has(profile.id);
                                            setHidden(profile.id, nextHidden);
                                            if (nextHidden)
                                                setComparison(
                                                    (previous) => previous?.filter((id) => id !== profile.id) ?? null,
                                                );
                                        }}
                                    />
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
                            <Button
                                size="md"
                                variant={compareMode ? 'primary' : 'secondary'}
                                aria-pressed={compareMode}
                                onClick={compareMode ? exitCompareMode : enterCompareMode}
                            >
                                <GitCompare size={14} strokeWidth={2} />
                                {compareMode ? t('profiles.compare.exit') : t('profiles.compare.enter')}
                            </Button>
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
