import { useBeans } from '@entities/bean/queries';
import { useActiveWorkspace } from '@entities/organization';
import { useDayBatches } from '@entities/plan';
import { referenceBatchDefaults, resolveSourceSession, useRoastProfiles } from '@entities/roast-profile';
import { buildRoastSummarySchema, type RoastSummaryForm } from '@features/active-roast/lib/roastSummarySchema';
import {
    estimatedOutputKg,
    scheduleLinkFieldPatch,
    summaryFormInitialValues,
} from '@features/active-roast/lib/summaryPrefill';
import { toPlanBatchHandoff } from '@features/active-roast/lib/toPlanBatchHandoff';
import { useRoastingStore } from '@features/active-roast/model/status';
import { zodResolver } from '@hookform/resolvers/zod';
import type { PlanBatchHandoff } from '@shared/types/database.types';
import { format } from 'date-fns';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useForm } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import type { RoastSummaryData } from './useRoastCompletionFlow';

/**
 * Open/reopen form lifetime for the save modal.
 *
 * Initials, schedule-link patches, and deduct eligibility are the pure helpers
 * in summaryPrefill. This hook applies them once per open and when the linked
 * batch changes. It does not watch the live header bean. Field input and
 * display math stay in RoastSummaryModal.
 */
export const useRoastSummaryForm = ({
    open,
    summaryData,
    selectedBeanId,
    selectedBlendId = null,
    planBatchHandoff,
    starter = false,
}: {
    open: boolean;
    starter?: boolean;
    summaryData: RoastSummaryData | null;
    selectedBeanId: string | null;
    selectedBlendId?: string | null;
    planBatchHandoff: PlanBatchHandoff | null;
}) => {
    const { t } = useTranslation();
    const { workspaceOwnerId: userId, isWorkspaceReady } = useActiveWorkspace();
    const { data: beans = [] } = useBeans(userId, { enabled: !starter });
    const today = format(new Date(), 'yyyy-MM-dd');
    const { data: dayBatches = [] } = useDayBatches(isWorkspaceReady && !starter ? userId : '', today);
    const { data: profiles = [] } = useRoastProfiles(isWorkspaceReady ? userId : '');
    const profilesRef = useRef(profiles);
    useEffect(() => {
        profilesRef.current = profiles;
    }, [profiles]);

    const hasHandoff = Boolean(planBatchHandoff);
    const incompleteBatches = useMemo(
        () => dayBatches.filter((b) => b.completed_sessions < b.batch_count),
        [dayBatches],
    );
    const roastSummarySchema = useMemo(
        () => buildRoastSummarySchema({ t, hasHandoff, starter }),
        [hasHandoff, starter, t],
    );

    const form = useForm<RoastSummaryForm>({
        resolver: zodResolver(roastSummarySchema),
        defaultValues: {
            notes: '',
            weightGrams: 0,
            outputWeightKg: undefined,
            roastLevel: null,
            beanId: selectedBeanId,
            beanLabel: '',
            linkMode: hasHandoff ? 'schedule' : 'none',
            planBatchId: planBatchHandoff?.planBatchId ?? null,
            deductStock: hasHandoff || selectedBeanId != null,
        },
    });
    const { watch, setValue, reset, getFieldState } = form;
    const openedSessionRef = useRef<string | null | undefined>(undefined);

    const linkMode = watch('linkMode');
    const formPlanBatchId = watch('planBatchId');
    const weightKg = watch('weightGrams');
    /** Loss rate of the profile this roast ran on, captured at open. null = no estimate. */
    const openedLossRef = useRef<number | null>(null);

    /** Bumped when a prefill replaces the bean field so the combobox remounts. */
    const [beanFieldEpoch, setBeanFieldEpoch] = useState(0);

    const selectedBeanIdRef = useRef(selectedBeanId);
    const selectedBlendIdRef = useRef(selectedBlendId);
    const handoffRef = useRef(planBatchHandoff);
    const lastAdhoc = useRoastingStore((s) => s.lastAdhocSave);
    const lastAdhocRef = useRef(lastAdhoc);
    const openedBaseRef = useRef<{ weightGrams: number; beanId: string | null; blendId: string | null }>({
        weightGrams: 0,
        beanId: null,
        blendId: null,
    });
    const prevLinkRef = useRef<{ mode: 'schedule' | 'none'; batchId: string | null }>({
        mode: 'none',
        batchId: null,
    });
    useEffect(() => {
        selectedBeanIdRef.current = selectedBeanId;
        selectedBlendIdRef.current = selectedBlendId;
    }, [selectedBeanId, selectedBlendId]);
    useEffect(() => {
        handoffRef.current = planBatchHandoff;
    }, [planBatchHandoff]);
    useEffect(() => {
        lastAdhocRef.current = lastAdhoc;
    }, [lastAdhoc]);

    useEffect(() => {
        if (open && summaryData) {
            const key = summaryData.sessionId ?? null;
            if (openedSessionRef.current === key) {
                if (!getFieldState('batchName').isDirty && summaryData.batchName != null)
                    setValue('batchName', summaryData.batchName);
                return;
            }
            openedSessionRef.current = key;
            const selection = useRoastingStore.getState().completed?.snapshot.selection;
            const profile = selection?.profileId
                ? profilesRef.current.find((p) => p.id === selection.profileId)
                : undefined;
            // Profile's own values win; blank ones follow its reference batch.
            const reference = referenceBatchDefaults(resolveSourceSession(profile?.source_session));
            const batchDefaults = profile
                ? {
                      batchSizeKg: profile.batch_size_kg ?? reference.batchSizeKg,
                      lossPct: profile.loss_pct ?? reference.lossPct,
                  }
                : null;
            const initial = summaryFormInitialValues(
                handoffRef.current,
                lastAdhocRef.current,
                selectedBeanIdRef.current,
                selectedBlendIdRef.current,
                selection?.draft,
                batchDefaults,
            );
            openedBaseRef.current = {
                weightGrams: initial.weightGrams,
                beanId: initial.beanId,
                blendId: initial.blendId ?? null,
            };
            openedLossRef.current = batchDefaults?.lossPct ?? null;
            prevLinkRef.current = { mode: initial.linkMode, batchId: initial.planBatchId };
            reset({ ...initial, batchName: summaryData.batchName ?? '', blendId: initial.blendId ?? null });
            setBeanFieldEpoch((k) => k + 1);
        } else if (!open) openedSessionRef.current = undefined;
    }, [open, summaryData, reset, getFieldState, setValue]);

    // Green weight edits (typed or schedule link) re-estimate output until the operator types one.
    useEffect(() => {
        if (!open || openedLossRef.current == null || getFieldState('outputWeightKg').isDirty) return;
        setValue('outputWeightKg', estimatedOutputKg(weightKg, openedLossRef.current), { shouldValidate: true });
    }, [open, weightKg, getFieldState, setValue]);

    const linkedBatch = useMemo(() => {
        if (hasHandoff || linkMode !== 'schedule' || !formPlanBatchId) return null;
        return incompleteBatches.find((b) => b.id === formPlanBatchId) ?? null;
    }, [hasHandoff, linkMode, formPlanBatchId, incompleteBatches]);
    const effectiveHandoff = planBatchHandoff ?? (linkedBatch ? toPlanBatchHandoff(linkedBatch) : null);

    // Schedule batch select → prefill weight/bean. Primitives only so re-renders don't clobber edits.
    const linkedBatchId = linkedBatch?.id ?? null;
    const linkedBatchSizeKg = linkedBatch?.batch_size_kg ?? null;
    const linkedBeanId = linkedBatch?.bean_id ?? null;
    useEffect(() => {
        if (!open || !summaryData || hasHandoff) return;
        const patch = scheduleLinkFieldPatch({
            prevMode: prevLinkRef.current.mode,
            mode: linkMode,
            batch: linkedBatchId
                ? { id: linkedBatchId, batchSizeKg: linkedBatchSizeKg ?? 0, beanId: linkedBeanId }
                : null,
            prevBatchId: prevLinkRef.current.batchId,
            base: openedBaseRef.current,
        });
        prevLinkRef.current = { mode: linkMode, batchId: linkMode === 'schedule' ? linkedBatchId : null };
        if (!patch) return;
        setValue('weightGrams', patch.weightGrams, { shouldDirty: true, shouldValidate: true });
        setValue('blendId', linkMode === 'none' ? openedBaseRef.current.blendId : null);
        setValue('beanId', patch.beanId, { shouldDirty: true, shouldValidate: true });
        setValue('beanLabel', '', { shouldDirty: true });
        setBeanFieldEpoch((k) => k + 1);
    }, [open, summaryData, hasHandoff, linkMode, linkedBatchId, linkedBatchSizeKg, linkedBeanId, setValue]);

    return { form, isWorkspaceReady, incompleteBatches, beans, effectiveHandoff, beanFieldEpoch };
};
