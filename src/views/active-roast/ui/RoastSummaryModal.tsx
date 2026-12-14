import { activeBeans } from '@entities/bean/lib';
import { useBlends } from '@entities/blend';
import { activeBlends } from '@entities/blend/lib';
import { useActiveWorkspace } from '@entities/organization';
import { useRoastDayCounters, useRoastProfiles } from '@entities/roast-profile';
import { eventMarkerCssColor, isChartEventMarker } from '@features/active-roast/lib/chart-config';
import { ROAST_COLOR_INPUT_MAX_LENGTH } from '@features/active-roast/lib/roastColorText';
import {
    MAX_BATCH_WEIGHT_KG,
    ROAST_LEVEL_VALUES,
    type RoastSummaryForm,
} from '@features/active-roast/lib/roastSummarySchema';
import { isDeductDisplayEligible } from '@features/active-roast/lib/summaryPrefill';
import { useBbpStore } from '@features/active-roast/model/bbp';
import { updateRoastSettings, useRoastSettings } from '@features/active-roast/model/settings';
import { useRoastingStore } from '@features/active-roast/model/status';
import { roastEventLabel } from '@shared/i18n/roast-event-label';
import { EMPTY_ARRAY } from '@shared/lib/empty';
import { dayBatchMark, sessionBatchNumberLabel } from '@shared/lib/sessionRoastTitle';
import { formatCompactTemp, formatTemp } from '@shared/lib/temperature';
import { useAuthStore } from '@shared/store/auth';
import { useCatalogVisibility } from '@shared/store/catalog-visibility';
import type { PlanBatchHandoff, PlanBatchWithProgress } from '@shared/types/database.types';
import { BeanCombobox } from '@shared/ui/BeanCombobox';
import { Button } from '@shared/ui/Button';
import { DangerDeleteConfirmModal } from '@shared/ui/DangerDeleteConfirmModal';
import { FormSelect } from '@shared/ui/FormSelect';
import { formErrorCls } from '@shared/ui/form-styles';
import { ModalCloseButton } from '@shared/ui/modal-shell/ModalCloseButton';
import { ModalScrollBody } from '@shared/ui/modal-shell/ModalScrollBody';
import { ModalShell } from '@shared/ui/modal-shell/ModalShell';
import { modalPanel } from '@shared/ui/modal-shell/modalPanel';
import { Spinner } from '@shared/ui/Spinner';
import { format } from 'date-fns';
import { Check, Coffee } from 'lucide-react';
import { type Ref, useImperativeHandle, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { RoastSummaryData } from '../model/useRoastCompletionFlow';
import { useRoastSummaryForm } from '../model/useRoastSummaryForm';

import { RoastSummaryLiveStatus } from './RoastSummaryLiveStatus';

export type { RoastSummaryData };

export interface RoastSummaryModalHandle {
    /** The Save button's path: validate the form as it stands, then `onSave`. */
    save: () => void;
}

interface RoastSummaryModalProps {
    ref?: Ref<RoastSummaryModalHandle>;
    open: boolean;
    starter?: boolean;
    summaryData: RoastSummaryData | null;
    onClose: () => void;
    onDiscard: () => void;
    onCancelDrop: () => void;
    canCancelDrop: boolean;
    onSave: (data: RoastSummaryForm) => Promise<void>;
    isSaving?: boolean;
    bbpEnabled?: boolean;
    ambientTemp?: number | null;
    ambientHumidity?: number | null;
    /** Pre-selected bean from roast header / handoff */
    selectedBeanId?: string | null;
    selectedBlendId?: string | null;
    /** Existing schedule handoff — link UI is read-only */
    planBatchHandoff?: PlanBatchHandoff | null;
    /** Schedule/inventory display name when beans list not resolved yet */
    fallbackBeanName?: string | null;
}

const beanMeta = (b: { origin: string | null; region: string | null; farm: string | null; variety: string | null }) =>
    [b.origin, b.region, b.farm, b.variety].filter(Boolean).join(' · ');

const batchOptionLabel = (b: PlanBatchWithProgress) =>
    `${b.bean_name} · ${b.batch_size_kg}kg · ${b.completed_sessions}/${b.batch_count}`;

const sectionLabelClass = 'text-[11px] font-semibold text-muted uppercase tracking-[0.4px] mb-1.5';

export const RoastSummaryModal = ({
    ref,
    open,
    summaryData,
    onClose,
    onDiscard,
    onCancelDrop,
    canCancelDrop,
    onSave,
    isSaving = false,
    bbpEnabled = true,
    starter = false,
    ambientTemp,
    ambientHumidity,
    selectedBeanId = null,
    selectedBlendId = null,
    planBatchHandoff = null,
    fallbackBeanName = null,
}: RoastSummaryModalProps) => {
    const { t } = useTranslation();
    const snapshot = useRoastingStore((state) => state.completed?.snapshot);
    const { batchTitleNumbering, totalBatchPrefix, batchTitleDaily, confirmDiscard, temperatureUnit } =
        useRoastSettings();
    const dropTempC = summaryData?.logEntries.find((entry) => entry.event === 'Drop')?.tempC;
    const [discardOpen, setDiscardOpen] = useState(false);
    const [dontAskAgain, setDontAskAgain] = useState(false);
    const closeDiscard = () => {
        setDiscardOpen(false);
        setDontAskAgain(false);
    };
    const { batchCounters } = useRoastProfiles(open ? (snapshot?.sessionOwnerId ?? '') : '');
    const profileId = snapshot?.selection.profileId;
    const dayCounters = useRoastDayCounters(
        open ? (snapshot?.sessionOwnerId ?? '') : '',
        batchTitleDaily !== 'none' && snapshot?.roastStartMs ? format(snapshot.roastStartMs, 'yyyy-MM-dd') : null,
    );
    const dayMark = dayCounters
        ? dayBatchMark(
              (dayCounters.total ?? 0) + 1,
              profileId ? (dayCounters[profileId] ?? 0) + 1 : null,
              batchTitleDaily,
          )
        : '';
    const savedNumbers = batchCounters
        ? sessionBatchNumberLabel(
              {
                  profile_batch_number:
                      profileId && (batchTitleNumbering === 'profile' || batchTitleNumbering === 'both')
                          ? (batchCounters[profileId] ?? 0) + 1
                          : null,
                  total_batch_number:
                      batchTitleNumbering === 'total' || batchTitleNumbering === 'both'
                          ? (batchCounters.total ?? 0) + 1
                          : null,
              },
              totalBatchPrefix,
          )
        : null;
    const batchNumbers = [savedNumbers, dayMark].filter(Boolean).join(' · ') || null;
    const bbpLive = useBbpStore((s) => s.active && s.recording && s.startMs > 0);
    const hasHandoff = !starter && Boolean(planBatchHandoff);
    const {
        form: {
            register,
            handleSubmit,
            watch,
            setValue,
            formState: { errors },
        },
        isWorkspaceReady,
        incompleteBatches,
        beans,
        effectiveHandoff,
        beanFieldEpoch,
    } = useRoastSummaryForm({
        open,
        summaryData,
        selectedBeanId,
        selectedBlendId,
        planBatchHandoff: starter ? null : planBatchHandoff,
        starter,
    });

    const roastLevel = watch('roastLevel');
    const formBeanId = watch('beanId');
    const formBlendId = watch('blendId');
    const beanLabel = watch('beanLabel');
    const linkMode = watch('linkMode');
    const formPlanBatchId = watch('planBatchId');
    const deductStock = watch('deductStock');
    const weightGrams = watch('weightGrams');
    const outputWeightKg = watch('outputWeightKg');

    /** null until both green and measured output are present — then the real loss %. */
    const lossPreview = useMemo(() => {
        if (!Number.isFinite(weightGrams) || weightGrams <= 0) return null;
        if (
            outputWeightKg === null ||
            outputWeightKg === undefined ||
            !Number.isFinite(outputWeightKg) ||
            outputWeightKg <= 0
        )
            return null;
        return ((weightGrams - outputWeightKg) / weightGrams) * 100;
    }, [weightGrams, outputWeightKg]);

    const showBeanPicker = !starter && !hasHandoff && linkMode === 'none';
    const showBeanReadonly = hasHandoff || (linkMode === 'schedule' && Boolean(effectiveHandoff));

    const resolvedBeanId = effectiveHandoff?.beanId ?? formBeanId ?? null;
    const displayBean = useMemo(
        () => (resolvedBeanId ? beans.find((b) => b.id === resolvedBeanId) : undefined),
        [beans, resolvedBeanId],
    );
    const displayName = effectiveHandoff?.beanName ?? displayBean?.name ?? fallbackBeanName ?? null;
    const displayMeta = displayBean && !effectiveHandoff?.blendId ? beanMeta(displayBean) : '';

    const deductionKg = useMemo(() => {
        if (Number.isFinite(weightGrams) && weightGrams > 0) return weightGrams;
        return effectiveHandoff?.batchSizeKg ?? 0;
    }, [effectiveHandoff, weightGrams]);

    const isCustomBean = showBeanPicker && !formBeanId && Boolean(beanLabel.trim());
    const canDeduct = isDeductDisplayEligible({
        customBean: isCustomBean,
        deductionKg,
        resolvedBeanId,
        blendId: effectiveHandoff?.blendId ?? formBlendId ?? null,
    });

    const authUserId = useAuthStore((state) => state.user?.id ?? '');
    const { workspaceOwnerId } = useActiveWorkspace();
    const { data: blends = EMPTY_ARRAY } = useBlends(starter ? '' : workspaceOwnerId);
    const { hidden: hiddenBeans } = useCatalogVisibility(authUserId, workspaceOwnerId, 'beans');
    const beanComboboxItems = useMemo(
        () => [
            ...activeBeans(beans, [formBeanId, selectedBeanId])
                .filter((b) => b.id === formBeanId || b.id === selectedBeanId || !hiddenBeans.has(b.id))
                .map((b) => ({ id: b.id, name: b.name, group: t('newProfileModal.singleOrigin') })),
            ...activeBlends(blends, [formBlendId, selectedBlendId]).map((b) => ({
                id: `blend:${b.id}`,
                name: b.name,
                group: t('newProfileModal.blend'),
            })),
        ],
        [beans, blends, formBeanId, formBlendId, selectedBeanId, selectedBlendId, hiddenBeans, t],
    );

    const submit = handleSubmit((data: RoastSummaryForm) => onSave(data));
    const canSubmit = open && summaryData != null && !isSaving;
    useImperativeHandle(
        ref,
        () => ({
            save: () => {
                if (canSubmit) void submit();
            },
        }),
        [canSubmit, submit],
    );

    if (!open || !summaryData) {
        return null;
    }

    const ambientLine = [
        ambientTemp != null
            ? `${t('activeRoast.summary.temperature')} ${formatCompactTemp(ambientTemp, temperatureUnit)}`
            : null,
        ambientHumidity != null ? `${t('activeRoast.summary.humidity')} ${ambientHumidity}%` : null,
    ]
        .filter(Boolean)
        .join(' · ');
    const showBbpLive = bbpEnabled && bbpLive;

    return (
        <>
            <ModalShell
                onClose={onClose}
                dismissable={false}
                closeOnEscape={false}
                labelledBy="roast-summary-modal-title"
                overlayClassName="z-[10000] bg-[rgba(23,23,23,0.12)]"
                contentClassName={`${modalPanel.formXl} relative`}
            >
                <ModalCloseButton
                    data-testid="roast-summary-close"
                    onClick={canCancelDrop ? onCancelDrop : onClose}
                    disabled={isSaving}
                    aria-label={t(canCancelDrop ? 'activeRoast.unsaved.cancelDrop' : 'common.close')}
                />
                <div className="flex shrink-0 items-center gap-3 px-7 pt-6 pb-5 pe-14">
                    <div className="w-9 h-9 shrink-0 rounded-md bg-[rgba(220,252,231,0.9)] text-[#16a34a] flex items-center justify-center">
                        <Check size={16} strokeWidth={2.5} />
                    </div>

                    <h2
                        id="roast-summary-modal-title"
                        className="min-w-0 flex-1 text-[22px] font-normal leading-[1.1] text-primary tracking-[-0.4px]"
                    >
                        {t('activeRoast.summary.title')}
                    </h2>
                </div>

                <ModalScrollBody
                    className="visible-scrollbar"
                    contentClassName="grid grid-cols-2 gap-6 gap-x-14 px-7 pb-6"
                >
                    <div className="min-w-0">
                        <div className={`grid grid-cols-3 gap-1.5 ${ambientLine ? 'mb-1' : 'mb-3.5'}`}>
                            {[
                                { label: t('activeRoast.summary.totalTime'), value: summaryData.totalTime },
                                { label: t('activeRoast.summary.development'), value: summaryData.development },
                                {
                                    label: t('activeRoast.summary.finalBt'),
                                    value:
                                        dropTempC == null
                                            ? summaryData.finalBt
                                            : formatTemp(dropTempC, temperatureUnit),
                                },
                            ].map(({ label, value }) => (
                                <div key={label} className="bg-surface rounded px-2 py-2">
                                    <div className="text-[10px] text-muted font-semibold uppercase mb-0.5">{label}</div>
                                    <div className="font-inconsolata text-[15px] text-primary">{value}</div>
                                </div>
                            ))}
                        </div>

                        {ambientLine ? (
                            <p className="text-[13px] text-muted font-inconsolata tracking-[0.14px] mb-3.5">
                                {ambientLine}
                            </p>
                        ) : null}

                        <div className="mb-3.5">
                            <label htmlFor="roast-summary-title" className={sectionLabelClass}>
                                {t('activeRoast.summary.batchName')}
                            </label>
                            <div className="flex items-center gap-2">
                                <input
                                    id="roast-summary-title"
                                    aria-describedby={batchNumbers ? 'roast-summary-batch-numbers' : undefined}
                                    data-testid="roast-summary-title"
                                    maxLength={120}
                                    autoComplete="off"
                                    {...register('batchName')}
                                    placeholder={displayName ?? t('activeRoast.summary.batchNamePlaceholder')}
                                    className="min-w-0 w-full px-3 py-2 rounded border border-transparent focus-visible:border-secondary bg-surface text-primary text-[13px] font-(--font-body) outline-none box-border"
                                />
                                {batchNumbers && (
                                    <span
                                        id="roast-summary-batch-numbers"
                                        data-testid="roast-summary-batch-numbers"
                                        className="shrink-0 text-[15px] text-muted font-inconsolata"
                                    >
                                        {batchNumbers}
                                    </span>
                                )}
                            </div>
                        </div>

                        <div className="mb-3.5">
                            <div className={sectionLabelClass}>{t('activeRoast.summary.log')}</div>
                            <div className="flex flex-wrap gap-y-1">
                                {summaryData.logEntries
                                    .filter((entry) => isChartEventMarker(entry.event) || entry.event === 'TP')
                                    .map((entry, index, entries) => (
                                        <div
                                            key={`${entry.time}-${entry.event}-${index}`}
                                            className="flex items-center gap-1"
                                        >
                                            <span className="text-[13px] font-inconsolata text-muted">
                                                {entry.time}
                                            </span>
                                            <span
                                                className="text-[11px] font-medium"
                                                style={{
                                                    color: eventMarkerCssColor(entry.event),
                                                }}
                                            >
                                                {roastEventLabel(entry.event)}
                                            </span>
                                            {index < entries.length - 1 && (
                                                <span className="mx-1 text-border text-xs">·</span>
                                            )}
                                        </div>
                                    ))}
                            </div>
                        </div>

                        <div className="mb-3.5">
                            <div className={sectionLabelClass}>{t('activeRoast.summary.roastLevel')}</div>
                            <div className="flex flex-wrap gap-1">
                                {ROAST_LEVEL_VALUES.map(({ value, key }) => (
                                    <button
                                        key={value}
                                        type="button"
                                        onClick={() => setValue('roastLevel', roastLevel === value ? null : value)}
                                        className={`px-2.5 py-1 rounded-md text-[11px] font-medium tracking-[0.2px] border-none cursor-pointer transition-colors ${
                                            roastLevel === value
                                                ? 'bg-action text-on-action'
                                                : 'bg-surface text-secondary hover:text-primary'
                                        }`}
                                    >
                                        {t(`activeRoast.summary.levels.${key}`)}
                                    </button>
                                ))}
                            </div>
                        </div>

                        <div>
                            <div className={sectionLabelClass}>{t('activeRoast.summary.notes')}</div>
                            <textarea
                                {...register('notes')}
                                placeholder={t('activeRoast.summary.notesPlaceholder')}
                                rows={3}
                                className="w-full px-3 py-2 rounded border border-transparent focus-visible:border-secondary bg-surface text-primary text-[13px] font-(--font-body) resize-none outline-none box-border"
                            />
                        </div>
                    </div>

                    <div className="min-w-0">
                        {/* ── Link: schedule batch or ad-hoc ── */}
                        {!starter && (
                            <div className="mb-3.5">
                                <div className={sectionLabelClass}>{t('activeRoast.summary.link')}</div>

                                {hasHandoff && planBatchHandoff ? (
                                    <div className="rounded-lg bg-surface px-3 py-2.5">
                                        <p className="text-[13px] font-medium text-primary tracking-[0.14px]">
                                            {planBatchHandoff.beanName}
                                        </p>
                                        <p className="text-[11px] text-muted mt-0.5">
                                            {t('activeRoast.summary.sessionProgress', {
                                                current: planBatchHandoff.completedSessions + 1,
                                                total: planBatchHandoff.batchCount,
                                            })}
                                            {' · '}
                                            {planBatchHandoff.batchSizeKg}kg
                                        </p>
                                    </div>
                                ) : (
                                    <>
                                        <div className="flex gap-2 mb-2">
                                            {(
                                                [
                                                    {
                                                        value: 'schedule' as const,
                                                        label: t('activeRoast.summary.linkSchedule'),
                                                    },
                                                    {
                                                        value: 'none' as const,
                                                        label: t('activeRoast.summary.linkNone'),
                                                    },
                                                ] as const
                                            ).map(({ value, label }) => (
                                                <button
                                                    key={value}
                                                    type="button"
                                                    onClick={() => {
                                                        setValue('linkMode', value, { shouldValidate: true });
                                                        if (value === 'none') {
                                                            setValue('planBatchId', null, { shouldValidate: true });
                                                        }
                                                    }}
                                                    className={`min-w-0 flex-1 px-3 py-1.5 rounded-md text-[12px] font-medium tracking-[0.2px] border-none cursor-pointer transition-colors ${
                                                        linkMode === value
                                                            ? 'bg-action text-on-action'
                                                            : 'bg-surface text-secondary hover:text-primary'
                                                    }`}
                                                >
                                                    {label}
                                                </button>
                                            ))}
                                        </div>

                                        {linkMode === 'schedule' && (
                                            <>
                                                <div
                                                    className={`rounded-lg bg-surface px-3 py-0.5 ${
                                                        errors.planBatchId ? 'ring-1 ring-red-400/80' : ''
                                                    }`}
                                                >
                                                    <FormSelect
                                                        aria-label={t('activeRoast.summary.planBatchPlaceholder')}
                                                        value={formPlanBatchId ?? ''}
                                                        onChange={(e) =>
                                                            setValue('planBatchId', e.target.value || null, {
                                                                shouldDirty: true,
                                                                shouldValidate: true,
                                                            })
                                                        }
                                                        disabled={!isWorkspaceReady || incompleteBatches.length === 0}
                                                        className="h-auto min-h-0 rounded-none border-none bg-transparent py-2 text-[13px] shadow-none"
                                                    >
                                                        <option value="">
                                                            {incompleteBatches.length === 0
                                                                ? t('activeRoast.summary.noOpenBatches')
                                                                : t('activeRoast.summary.planBatchPlaceholder')}
                                                        </option>
                                                        {incompleteBatches.map((b) => (
                                                            <option key={b.id} value={b.id}>
                                                                {batchOptionLabel(b)}
                                                            </option>
                                                        ))}
                                                    </FormSelect>
                                                </div>
                                                {effectiveHandoff && (
                                                    <p className="text-[11px] text-muted mt-1">
                                                        {t('activeRoast.summary.sessionProgress', {
                                                            current: effectiveHandoff.completedSessions + 1,
                                                            total: effectiveHandoff.batchCount,
                                                        })}
                                                    </p>
                                                )}
                                                {errors.planBatchId && (
                                                    <p className={formErrorCls}>{errors.planBatchId.message}</p>
                                                )}
                                            </>
                                        )}
                                    </>
                                )}
                            </div>
                        )}

                        {starter && (
                            <label className="mb-3.5 block">
                                <span className={sectionLabelClass}>{t('activeRoast.summary.bean')}</span>
                                <input
                                    type="text"
                                    {...register('beanLabel')}
                                    maxLength={120}
                                    className="w-full rounded border border-border bg-surface px-3 py-2 text-[13px] text-primary"
                                />
                            </label>
                        )}

                        {/* ── Bean ── */}
                        {(showBeanPicker || showBeanReadonly) && (
                            <div className="mb-3.5">
                                <div className={sectionLabelClass}>{t('activeRoast.summary.bean')}</div>

                                {showBeanPicker ? (
                                    <>
                                        <p className="text-[11px] text-muted leading-snug mb-1.5">
                                            {t('activeRoast.summary.beanComboboxHint')}
                                        </p>
                                        <div
                                            className={
                                                errors.beanLabel || errors.beanId
                                                    ? 'rounded-lg ring-1 ring-red-400/80'
                                                    : ''
                                            }
                                        >
                                            <BeanCombobox
                                                key={beanFieldEpoch}
                                                variant="filled"
                                                data-testid="roast-summary-bean"
                                                items={beanComboboxItems}
                                                selectedId={formBlendId ? `blend:${formBlendId}` : (formBeanId ?? '')}
                                                placeholder={t('activeRoast.summary.beanComboboxPlaceholder')}
                                                emptyLabel={t('activeRoast.summary.beanComboboxEmpty')}
                                                listToggleLabel={t('activeRoast.summary.beanComboboxToggle')}
                                                onSelect={(id) => {
                                                    setValue('blendId', id.startsWith('blend:') ? id.slice(6) : null, {
                                                        shouldDirty: true,
                                                        shouldValidate: true,
                                                    });
                                                    setValue('beanId', id.startsWith('blend:') ? null : id || null, {
                                                        shouldDirty: true,
                                                        shouldValidate: true,
                                                    });
                                                    if (id) {
                                                        setValue('beanLabel', '', {
                                                            shouldDirty: true,
                                                            shouldValidate: true,
                                                        });
                                                    }
                                                }}
                                                onFreeText={(name) => {
                                                    setValue('blendId', null, {
                                                        shouldDirty: true,
                                                        shouldValidate: true,
                                                    });
                                                    setValue('beanId', null, {
                                                        shouldDirty: true,
                                                        shouldValidate: true,
                                                    });
                                                    setValue('beanLabel', name, {
                                                        shouldDirty: true,
                                                        shouldValidate: true,
                                                    });
                                                    if (name.trim()) setValue('deductStock', false);
                                                }}
                                            />
                                        </div>
                                        {errors.beanLabel || errors.beanId ? (
                                            <p className={formErrorCls}>
                                                {errors.beanLabel?.message ?? errors.beanId?.message}
                                            </p>
                                        ) : isCustomBean ? (
                                            <p className="text-[11px] text-muted mt-1">
                                                {t('activeRoast.summary.beanLabelNoStock')}
                                            </p>
                                        ) : null}
                                    </>
                                ) : (
                                    <div className="rounded-lg bg-surface px-3 py-2.5 flex items-start gap-2.5">
                                        <div className="w-7 h-7 rounded-md bg-palette-green/12 text-palette-green flex items-center justify-center shrink-0 mt-0.5">
                                            <Coffee size={14} strokeWidth={2.2} />
                                        </div>
                                        <div className="min-w-0 flex-1">
                                            <p className="text-[13px] font-medium text-primary tracking-[0.14px]">
                                                {displayName ?? t('activeRoast.header.noBeanSelected')}
                                            </p>
                                            {displayMeta ? (
                                                <p className="text-[11px] text-muted mt-0.5">{displayMeta}</p>
                                            ) : (
                                                <p className="text-[11px] text-muted mt-0.5">
                                                    {t('activeRoast.summary.beanSelected')}
                                                </p>
                                            )}
                                        </div>
                                    </div>
                                )}
                            </div>
                        )}

                        <div className="mb-3.5">
                            <div className="grid grid-cols-2 gap-3">
                                <div className="min-w-0">
                                    <div className={sectionLabelClass}>{t('activeRoast.summary.batchWeight')}</div>
                                    <div className="relative">
                                        <input
                                            type="number"
                                            min={0}
                                            max={MAX_BATCH_WEIGHT_KG}
                                            step={0.1}
                                            data-testid="roast-summary-weight"
                                            {...register('weightGrams', { valueAsNumber: true })}
                                            placeholder="0.0"
                                            className="min-w-0 w-full pl-3 pr-9 py-2 rounded border border-transparent focus-visible:border-secondary bg-surface text-primary text-[15px] font-inconsolata outline-none box-border [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
                                        />
                                        <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-[11px] text-muted font-semibold tracking-[0.3px]">
                                            kg
                                        </span>
                                    </div>
                                </div>
                                <div className="min-w-0">
                                    <div className={sectionLabelClass}>{t('activeRoast.summary.outputWeight')} </div>
                                    <div className="relative">
                                        <input
                                            type="number"
                                            min={0}
                                            max={MAX_BATCH_WEIGHT_KG}
                                            step={0.01}
                                            {...register('outputWeightKg', { valueAsNumber: true })}
                                            placeholder="0.00"
                                            className="min-w-0 w-full pl-3 pr-9 py-2 rounded border border-transparent focus-visible:border-secondary bg-surface text-primary text-[15px] font-inconsolata outline-none box-border [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
                                        />
                                        <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-[11px] text-muted font-semibold tracking-[0.3px]">
                                            kg
                                        </span>
                                    </div>
                                </div>
                            </div>
                            {errors.weightGrams && <p className={formErrorCls}>{errors.weightGrams.message}</p>}
                            {errors.outputWeightKg ? (
                                <p className={formErrorCls}>{errors.outputWeightKg.message}</p>
                            ) : (
                                <p className="text-[11px] text-muted mt-1">
                                    {lossPreview !== null
                                        ? t('activeRoast.summary.lossRateMeasured', { pct: lossPreview.toFixed(1) })
                                        : t('activeRoast.summary.lossRateEstimated')}
                                </p>
                            )}
                        </div>

                        <div className="mb-3.5 grid grid-cols-2 gap-3">
                            <div className="min-w-0">
                                <label htmlFor="roast-summary-color-whole" className={sectionLabelClass}>
                                    {t('history.expanded.colorWhole')}
                                </label>
                                <input
                                    id="roast-summary-color-whole"
                                    data-testid="roast-summary-color-whole"
                                    type="text"
                                    inputMode="decimal"
                                    maxLength={ROAST_COLOR_INPUT_MAX_LENGTH}
                                    {...register('colorWhole')}
                                    placeholder="58.4, 59.1"
                                    aria-invalid={Boolean(errors.colorWhole)}
                                    className="min-w-0 w-full px-3 py-2 rounded border border-transparent focus-visible:border-secondary bg-surface text-primary text-[15px] font-inconsolata outline-none box-border"
                                />
                                {errors.colorWhole && <p className={formErrorCls}>{errors.colorWhole.message}</p>}
                            </div>
                            <div className="min-w-0">
                                <label htmlFor="roast-summary-color-ground" className={sectionLabelClass}>
                                    {t('history.expanded.colorGround')}
                                </label>
                                <input
                                    id="roast-summary-color-ground"
                                    data-testid="roast-summary-color-ground"
                                    type="text"
                                    inputMode="decimal"
                                    maxLength={ROAST_COLOR_INPUT_MAX_LENGTH}
                                    {...register('colorGround')}
                                    placeholder="58.4, 59.1"
                                    aria-invalid={Boolean(errors.colorGround)}
                                    className="min-w-0 w-full px-3 py-2 rounded border border-transparent focus-visible:border-secondary bg-surface text-primary text-[15px] font-inconsolata outline-none box-border"
                                />
                                {errors.colorGround && <p className={formErrorCls}>{errors.colorGround.message}</p>}
                            </div>
                        </div>

                        {!starter && (
                            <label
                                className={`flex items-start gap-2.5 ${canDeduct ? 'cursor-pointer' : 'cursor-not-allowed opacity-50'}`}
                            >
                                <input
                                    type="checkbox"
                                    data-testid="roast-summary-deduct"
                                    checked={deductStock && canDeduct}
                                    disabled={!canDeduct}
                                    onChange={(e) => setValue('deductStock', e.target.checked)}
                                    className="mt-0.5 shrink-0"
                                />
                                <span className="text-[12px] text-primary leading-snug">
                                    {canDeduct
                                        ? t('activeRoast.summary.deductStock', { kg: deductionKg.toFixed(1) })
                                        : isCustomBean
                                          ? t('activeRoast.summary.deductStockCustomBean')
                                          : t('activeRoast.summary.deductStockDisabled')}
                                </span>
                            </label>
                        )}
                    </div>
                </ModalScrollBody>

                <div className="shrink-0 px-7 py-4 border-t border-black/5 flex items-center gap-6 bg-main-bg">
                    {showBbpLive && <RoastSummaryLiveStatus />}
                    <div className="ms-auto flex shrink-0 justify-end gap-2">
                        {canCancelDrop && (
                            <Button
                                data-testid="roast-summary-cancel-drop"
                                onClick={onCancelDrop}
                                disabled={isSaving}
                                variant="secondary"
                                shape="rect"
                            >
                                {t('activeRoast.unsaved.cancelDrop')}
                            </Button>
                        )}
                        <Button
                            data-testid="roast-summary-discard"
                            onClick={() => {
                                // 확인 없는 즉시 폐기 방지 (#317) — 설정에서 끈 경우에만 바로 폐기
                                if (confirmDiscard) setDiscardOpen(true);
                                else onDiscard();
                            }}
                            variant="secondary"
                            shape="rect"
                        >
                            {t('activeRoast.summary.discard')}
                        </Button>
                        <button
                            type="button"
                            data-testid="roast-summary-save"
                            onClick={submit}
                            disabled={isSaving}
                            className="min-w-32 px-6 py-2.5 rounded-lg border-none bg-[rgba(220,252,231,0.9)] text-[#16a34a] text-sm font-medium tracking-[0.14px] flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed"
                        >
                            {isSaving && <Spinner />}
                            {t('activeRoast.summary.save')}
                        </button>
                    </div>
                </div>
            </ModalShell>
            <DangerDeleteConfirmModal
                open={discardOpen}
                titleId="roast-summary-discard-title"
                showIcon={false}
                data-testid="roast-summary-discard-modal"
                confirmButtonTestId="roast-summary-discard-confirm"
                title={t('activeRoast.summary.discardConfirmTitle')}
                description={t('activeRoast.summary.discardConfirmMsg')}
                cancelLabel={t('activeRoast.summary.discardConfirmCancel')}
                confirmLabel={t('activeRoast.summary.discardConfirmOk')}
                warning={
                    <label className="mb-5 flex cursor-pointer items-center gap-2 text-sm text-secondary">
                        <input
                            type="checkbox"
                            data-testid="roast-summary-discard-dont-ask"
                            checked={dontAskAgain}
                            onChange={(e) => setDontAskAgain(e.target.checked)}
                            className="h-4 w-4 accent-primary"
                        />
                        {t('activeRoast.summary.discardDontAskAgain')}
                    </label>
                }
                onClose={closeDiscard}
                onConfirm={() => {
                    if (dontAskAgain) updateRoastSettings({ confirmDiscard: false });
                    closeDiscard();
                    onDiscard();
                }}
            />
        </>
    );
};
