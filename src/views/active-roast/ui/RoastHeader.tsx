import { activeBeans } from '@entities/bean/lib';
import { useBeans } from '@entities/bean/queries';
import { useBlends } from '@entities/blend';
import { activeBlends } from '@entities/blend/lib';
import { useActiveWorkspace } from '@entities/organization';
import { useProfile } from '@entities/profile';
import type { RoastSourceCandidate } from '@entities/roast-profile';
import { useRoastDayCounters, useRoastProfiles } from '@entities/roast-profile';
import { automaticBatchTitle } from '@features/active-roast/lib/batch-title';
import { DEFAULT_BEAN_KEY } from '@features/active-roast/lib/constants';
import type { RoastAlertKind } from '@features/active-roast/lib/roastAlerts';
import { selectReviewSnapshot, selectRoastSelection } from '@features/active-roast/model/batch';
import { useRoastSettings } from '@features/active-roast/model/settings';
import { isChargedPhase, useRoastingStore } from '@features/active-roast/model/status';
import { EMPTY_ARRAY } from '@shared/lib/empty';
import { batchPrefixes } from '@shared/lib/sessionRoastTitle';
import { useAuthStore } from '@shared/store/auth';
import { useCatalogVisibility } from '@shared/store/catalog-visibility';
import { format } from 'date-fns';
import { memo, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { ScheduleSelection } from '../model/useScheduleSelection';
import { type BeanSourceGroup, BeanSourceMenu, type ScheduleSourceGroup } from './BeanSourceMenu';
import { RoastNotices } from './RoastNotices';
import { RoastTitleEditor } from './RoastTitleEditor';
import { type PreviousBatchMenu, TargetMenu } from './TargetMenu';

const joinDisplay = (parts: (string | null | undefined)[], sep = ' · ') => parts.filter(Boolean).join(sep);

const byName = <T extends { name: string }>(items: T[]): T[] =>
    [...items].sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));

export const RoastHeader = memo(function RoastHeader({
    targetProfileId,
    selectedBeanId: currentBeanId,
    selectedBlendId: currentBlendId = null,
    onBlendChange,
    sourceCandidates = EMPTY_ARRAY,
    showInventorySource = true,
    fallbackBeanName: currentBeanName,
    onTargetProfileChange,
    onBeanChange,
    historyReferenceName = null,
    historyReferenceFailed = false,
    onChooseHistoryReference,
    onClearHistoryReference,
    previousBatch = null,
    schedule = null,
    alerts = EMPTY_ARRAY,
    readingsHeld = false,
}: {
    targetProfileId: string | null;
    selectedBeanId: string | null;
    selectedBlendId?: string | null;
    onBlendChange?: (id: string | null, name?: string | null) => void;
    sourceCandidates?: RoastSourceCandidate[];
    showInventorySource?: boolean;
    fallbackBeanName?: string | null;
    onTargetProfileChange: (id: string | null) => void;
    onBeanChange: (id: string | null, name?: string | null) => void;
    historyReferenceName?: string | null;
    historyReferenceFailed?: boolean;
    onChooseHistoryReference?: () => void;
    onClearHistoryReference?: () => void;
    previousBatch?: PreviousBatchMenu | null;
    schedule?: ScheduleSelection | null;
    alerts?: readonly RoastAlertKind[];
    readingsHeld?: boolean;
}) {
    const { t } = useTranslation();
    const review = useRoastingStore(selectReviewSnapshot);
    const selectedBeanId = review ? review.selection.beanId : currentBeanId;
    const selectedBlendId = review ? review.selection.blendId : currentBlendId;
    const fallbackBeanName = review ? review.selection.beanName : currentBeanName;
    const runningIdentity = useRoastingStore((state) => state.activeSelection?.identity);
    const runningSessionId = useRoastingStore((state) => (state.phase === 'roasting' ? state.sessionId : null));
    const charged = useRoastingStore((s) => isChargedPhase(s.phase));
    const sessionOwnerId = useRoastingStore((state) => state.sessionOwnerId);
    const preparedOwnerId = useRoastingStore((state) => state.prepared.workspaceOwnerId);
    const sidecarConnected = useRoastingStore((s) => s.sidecarConnected);
    const sidecarError = useRoastingStore((s) => s.sidecarError);
    const reconnecting = useRoastingStore((s) => s.reconnecting);
    const user = useAuthStore((s) => s.user);
    const { workspaceOwnerId, isWorkspaceReady } = useActiveWorkspace();
    const { batchTitleNumbering, batchTitleSource, batchTitleDaily } = useRoastSettings();
    const prefixes = batchPrefixes(useRoastSettings());
    const { data: dbProfiles = EMPTY_ARRAY, batchCounters } = useRoastProfiles(workspaceOwnerId);
    const selectedProfileName = dbProfiles.find((profile) => profile.id === targetProfileId)?.name;
    useEffect(() => {
        if (
            !review &&
            targetProfileId &&
            (selectedProfileName !== undefined || batchTitleSource === 'bean') &&
            preparedOwnerId === workspaceOwnerId
        ) {
            const state = useRoastingStore.getState();
            if (state.phase !== 'roasting' || state.sessionId === runningSessionId)
                state.setProfileDisplayName(targetProfileId, selectedProfileName ?? '', workspaceOwnerId);
        }
    }, [
        targetProfileId,
        selectedProfileName,
        batchTitleSource,
        workspaceOwnerId,
        preparedOwnerId,
        runningSessionId,
        review,
    ]);
    const roastStartMs = useRoastingStore((state) => state.roastStartMs);
    const dayCounters = useRoastDayCounters(
        workspaceOwnerId,
        batchTitleDaily !== 'none' ? format(roastStartMs || new Date(), 'yyyy-MM-dd') : null,
    );
    const nextNumbers =
        batchCounters && runningSessionId && (!sessionOwnerId || sessionOwnerId === workspaceOwnerId)
            ? {
                  profile_batch_number: targetProfileId ? (batchCounters[targetProfileId] ?? 0) + 1 : null,
                  total_batch_number: (batchCounters.total ?? 0) + 1,
                  day_batch_number: dayCounters ? (dayCounters.total ?? 0) + 1 : null,
                  day_profile_batch_number:
                      dayCounters && targetProfileId ? (dayCounters[targetProfileId] ?? 0) + 1 : null,
              }
            : undefined;
    const phase = useRoastingStore((state) => state.phase);
    const scheduled = useRoastingStore((state) => Boolean(state.activeSelection?.planBatchHandoff));
    const linkedBatch = useRoastingStore((state) => selectRoastSelection(state).planBatchHandoff);
    const sessionId = useRoastingStore((state) => state.sessionId);
    const [pendingSource, setPendingSource] = useState<{ value: string; sessionId: string | null } | null>(null);
    const canSelectSource =
        !review &&
        isWorkspaceReady &&
        !!workspaceOwnerId &&
        (!charged || (phase === 'roasting' && sessionOwnerId === workspaceOwnerId));
    const { data: blends = EMPTY_ARRAY } = useBlends(showInventorySource ? workspaceOwnerId : '');
    const { data: beans = EMPTY_ARRAY } = useBeans(workspaceOwnerId, { enabled: showInventorySource });
    const beanVisibility = useCatalogVisibility(user?.id ?? '', workspaceOwnerId, 'beans');
    const profileVisibility = useCatalogVisibility(user?.id ?? '', workspaceOwnerId, 'profiles');
    const visibleBeans = activeBeans(beans, [selectedBeanId]).filter(
        (bean) => bean.id === selectedBeanId || !beanVisibility.hidden.has(bean.id),
    );
    const pickerBlends = activeBlends(blends, [selectedBlendId]);
    const { data: userProfile } = useProfile(user?.id ?? '');

    const handleProfileChange = (id: string | null) => {
        if (id === targetProfileId) {
            if (historyReferenceName) onClearHistoryReference?.();
            return;
        }
        onTargetProfileChange(id);
    };

    const handleBeanChange = (id: string | null) => {
        const bean = beans.find((bean) => bean.id === id);
        const name = bean
            ? bean.name
            : (sourceCandidates.find((source) => source.beanId && source.beanId === id)?.name ?? null);
        onBeanChange(id, name);
        // 원두 기본값은 기기별 취향이라 localStorage에만 저장 (프로파일과 달리 DB 동기화 불필요)
        if (id) localStorage.setItem(DEFAULT_BEAN_KEY, id);
        else localStorage.removeItem(DEFAULT_BEAN_KEY);
    };
    const applySource = (value: string, expectedSessionId?: string | null) => {
        if (expectedSessionId !== undefined && useRoastingStore.getState().sessionId !== expectedSessionId) {
            setPendingSource(null);
            return;
        }
        if (value.startsWith('blend:')) {
            const id = value.slice(6);
            const name = blends.find((b) => b.id === id)?.name ?? null;
            onBlendChange?.(id, name);
            localStorage.removeItem(DEFAULT_BEAN_KEY);
        } else handleBeanChange(value || null);
        setPendingSource(null);
    };
    const selectSource = (value: string) => {
        if (!canSelectSource) return;
        if (charged && scheduled) setPendingSource({ value, sessionId });
        else applySource(value);
    };

    const selectedBlend = blends.find((b) => b.id === selectedBlendId);
    const selectedBean = beans.find((b) => b.id === selectedBeanId);
    const beanTitle = selectedBlend
        ? selectedBlend.name
        : selectedBean
          ? selectedBean.name
          : (fallbackBeanName ?? t('activeRoast.header.noBeanSelected'));
    const sourceDisplayName = selectedBlend || selectedBean ? beanTitle : (fallbackBeanName ?? null);
    const liveTitleName = batchTitleSource === 'profile' ? selectedProfileName || sourceDisplayName : sourceDisplayName;
    const batchTitle =
        review?.selection.identity?.title ??
        (runningIdentity
            ? automaticBatchTitle(
                  {
                      name: runningIdentity.edited
                          ? (runningIdentity.title ?? runningIdentity.name)
                          : runningIdentity.name || liveTitleName,
                  },
                  batchTitleNumbering,
                  nextNumbers,
                  prefixes,
                  batchTitleDaily,
              )
            : undefined);
    useEffect(() => {
        if (!review && workspaceOwnerId)
            useRoastingStore
                .getState()
                .setSourceDisplayName(
                    { beanId: selectedBeanId, blendId: selectedBlendId, beanName: sourceDisplayName },
                    workspaceOwnerId,
                );
    }, [selectedBeanId, selectedBlendId, sourceDisplayName, workspaceOwnerId, review]);
    const beanSecondary = selectedBean
        ? joinDisplay([
              selectedBean.origin,
              selectedBean.region,
              selectedBean.farm,
              selectedBean.variety,
              selectedBean.process,
          ])
        : '';
    const selectedSource = selectedBlendId ? `blend:${selectedBlendId}` : (selectedBeanId ?? '');
    const sourceGroups: BeanSourceGroup[] = [];
    if (sourceCandidates.length > 1)
        sourceGroups.push({
            label: t('activeRoast.header.profileSources'),
            items: sourceCandidates.map((source) => ({
                value: source.blendId ? `blend:${source.blendId}` : (source.beanId ?? ''),
                label: source.name,
            })),
        });
    if (visibleBeans.length)
        sourceGroups.push({
            label: t('newProfileModal.singleOrigin'),
            items: byName(visibleBeans).map((bean) => ({ value: bean.id, label: bean.name })),
        });
    if (pickerBlends.length)
        sourceGroups.push({
            label: t('newProfileModal.blend'),
            items: byName(pickerBlends).map((blend) => ({ value: `blend:${blend.id}`, label: blend.name })),
        });
    // Batches of the same bean read alike, so those rows also name their profile.
    const batchProfile = (batch: ScheduleSelection['batches'][number]) => {
        const repeated = schedule?.batches.some((other) => other !== batch && other.bean_name === batch.bean_name);
        const name = repeated && dbProfiles.find((profile) => profile.id === batch.roast_profile_id)?.name;
        return name ? `${name} · ` : '';
    };
    // After Charge the save form links a batch, so the menu offers the schedule only before it.
    const scheduleGroup: ScheduleSourceGroup | null =
        schedule && !charged
            ? {
                  label: t('activeRoast.header.todaySchedule'),
                  value: linkedBatch?.planBatchId ?? null,
                  items: schedule.batches.map((batch) => ({
                      value: batch.id,
                      label: batch.bean_name,
                      detail: `${batchProfile(batch)}${batch.completed_sessions}/${batch.batch_count} · ${batch.batch_size_kg}kg`,
                  })),
                  onSelect: (id) => {
                      const batch = schedule.batches.find((item) => item.id === id);
                      if (batch && canSelectSource && id !== linkedBatch?.planBatchId) void schedule.onChoose(batch);
                  },
              }
            : null;
    const defaultProfileId = userProfile?.default_roast_profile_id;
    const sortedProfiles = dbProfiles
        .filter((profile) => profile.id === targetProfileId || !profileVisibility.hidden.has(profile.id))
        .sort((a, b) => {
            if (!defaultProfileId) return 0;
            if (a.id === defaultProfileId) return -1;
            if (b.id === defaultProfileId) return 1;
            return 0;
        });
    return (
        <div className="relative flex items-end justify-between">
            <RoastNotices alerts={alerts} reconnecting={reconnecting} readingsHeld={readingsHeld} />
            <div>
                {!sidecarConnected && sidecarError && (
                    <p className="text-xs text-red-400 mb-1.5 max-w-xs">{sidecarError}</p>
                )}

                <div className="inline-flex items-center gap-2 mb-1 min-w-0">
                    {runningSessionId ? (
                        <RoastTitleEditor
                            key={runningSessionId}
                            sessionId={runningSessionId}
                            title={batchTitle || beanTitle}
                        />
                    ) : (
                        <span className="font-(--font-display) text-[28px] leading-[1.13] text-primary tracking-[-0.4px]">
                            {batchTitle || beanTitle}
                        </span>
                    )}

                    {showInventorySource && !review && (
                        <BeanSourceMenu
                            disabled={!canSelectSource}
                            value={selectedSource}
                            groups={sourceGroups}
                            scheduleGroup={scheduleGroup}
                            onSelect={selectSource}
                        />
                    )}
                </div>

                {pendingSource !== null && pendingSource.sessionId === sessionId && charged && scheduled && (
                    <div
                        className="mb-2 flex max-w-lg flex-wrap items-center gap-2 text-xs"
                        role="group"
                        aria-label={t('activeRoast.header.sourceChangeTitle')}
                    >
                        <p className="text-secondary">{t('activeRoast.header.sourceChangeUnlinks')}</p>
                        <button
                            type="button"
                            className="rounded border border-border px-2 py-1 text-primary"
                            onClick={() => applySource(pendingSource.value, pendingSource.sessionId)}
                        >
                            {t('common.confirm')}
                        </button>
                        <button
                            type="button"
                            className="rounded px-2 py-1 text-muted"
                            onClick={() => setPendingSource(null)}
                        >
                            {t('common.cancel')}
                        </button>
                    </div>
                )}

                <div className="flex flex-wrap items-center gap-1">
                    {!review && linkedBatch && (
                        <p className="mb-0.5 text-[13px] text-primary tracking-[-0.1px] tabular-nums">
                            {t('activeRoast.header.todaySchedule')}
                            {' · '}
                            {t('activeRoast.summary.sessionProgress', {
                                current: linkedBatch.completedSessions + 1,
                                total: linkedBatch.batchCount,
                            })}
                            {` · ${linkedBatch.batchSizeKg}kg / `}
                        </p>
                    )}
                    {beanSecondary && (
                        <p className="text-[13px] text-muted tracking-[-0.1px] mb-0.5">{beanSecondary} / </p>
                    )}

                    <span className="text-[13px] text-muted tracking-[0.14px]">{t('activeRoast.header.target')}</span>
                    <TargetMenu
                        disabled={Boolean(review)}
                        profiles={sortedProfiles.map((profile) => ({ id: profile.id, name: profile.name }))}
                        targetProfileId={targetProfileId}
                        historyReferenceName={historyReferenceName}
                        onProfileChange={handleProfileChange}
                        onChooseHistory={onChooseHistoryReference}
                        previousBatch={previousBatch}
                    />
                    {historyReferenceFailed && (
                        <span role="alert" className="text-[13px] text-red-400">
                            {t('activeRoast.reference.failed')}
                        </span>
                    )}
                </div>
            </div>
        </div>
    );
});
