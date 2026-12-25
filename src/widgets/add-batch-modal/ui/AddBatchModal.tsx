import { activeBeans } from '@entities/bean/lib';
import { useBeans } from '@entities/bean/queries';
import { useBeanStockSummaries } from '@entities/bean-stock-event';
import { useBlends } from '@entities/blend';
import { activeBlends } from '@entities/blend/lib';
import { useVisibleMachines } from '@entities/machine';
import { useActiveWorkspace } from '@entities/organization';
import { useProfile } from '@entities/profile';
import { useRoastProfiles } from '@entities/roast-profile/queries';
import { zodResolver } from '@hookform/resolvers/zod';
import { getDateFnsLocale } from '@shared/i18n';
import { EMPTY_ARRAY, EMPTY_OBJECT } from '@shared/lib/empty';
import { isOptimisticId } from '@shared/lib/optimistic-id';
import { useAuthStore } from '@shared/store/auth';
import { useCatalogVisibility } from '@shared/store/catalog-visibility';
import type { PlanBatchWithProgress } from '@shared/types/database.types';
import { Button } from '@shared/ui/Button';
import { filledInputCls, modalTitleCls, sectionLabelCls } from '@shared/ui/form-styles';
import { ModalCloseButton } from '@shared/ui/modal-shell/ModalCloseButton';
import { ModalScrollBody } from '@shared/ui/modal-shell/ModalScrollBody';
import { ModalShell } from '@shared/ui/modal-shell/ModalShell';
import { modalPanel } from '@shared/ui/modal-shell/modalPanel';
import { format } from 'date-fns';
import { useEffect, useMemo, useState } from 'react';
import { type PathValue, useForm } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { deriveBatchQuantities } from '../lib/batch-quantities';
import { buildNewBatchPayload } from '../lib/build-new-batch-payload';
import { initialBatchFormValues } from '../lib/initial-values';
import { type BatchFormValues, batchFormSchema, batchSizeOrDefault } from '../lib/schema';
import type { EditScope, NewBatchData } from '../lib/types';
import { BatchFormHeader } from './BatchFormHeader';
import { BatchQuantityFields } from './BatchQuantityFields';
import { BatchRecurrenceFields } from './BatchRecurrenceFields';
import { BatchSourceFields } from './BatchSourceFields';
import { BatchStockPanel } from './BatchStockPanel';
import { BatchTypeTabs } from './BatchTypeTabs';
import { SelectMenuGroup } from './SearchableSelect';
import { useBatchStockChecks } from './useBatchStockChecks';

export type { EditScope, NewBatchData } from '../lib/types';

interface AddBatchModalProps {
    open: boolean;
    onClose: () => void;
    onSave?: (data: NewBatchData) => Promise<void>;
    editingBatch?: PlanBatchWithProgress | null;
    editScope?: EditScope | null;
    currentDateKey?: string;
    onSaved?: () => void;
}

/** Each open, and each other batch or day, starts a fresh draft; a refetch of the same batch keeps the draft. */
export const AddBatchModal = ({ open, ...props }: AddBatchModalProps) =>
    open ? <AddBatchForm key={`${props.editingBatch?.id ?? ''}|${props.currentDateKey ?? ''}`} {...props} /> : null;

const AddBatchForm = ({
    onClose,
    onSave,
    editingBatch,
    editScope,
    currentDateKey,
    onSaved,
}: Omit<AddBatchModalProps, 'open'>) => {
    const { workspaceOwnerId: userId } = useActiveWorkspace();
    const authUserId = useAuthStore((state) => state.user?.id ?? '');
    const { hidden: hiddenBeans } = useCatalogVisibility(authUserId, userId, 'beans');
    const { hidden: hiddenProfiles } = useCatalogVisibility(authUserId, userId, 'profiles');
    const { t } = useTranslation();

    const { data: beans = EMPTY_ARRAY } = useBeans(userId);
    const { data: stockSummaries = EMPTY_OBJECT } = useBeanStockSummaries(userId);
    const machines = useVisibleMachines();
    const { data: profiles = EMPTY_ARRAY } = useRoastProfiles(userId);
    const { data: userProfile } = useProfile(userId);
    const { data: blends = EMPTY_ARRAY } = useBlends(userId);

    const isEdit = !!editingBatch;
    const isDateDisabled = editScope === 'all';
    const isRruleVisible = !isEdit || editScope === 'from_this' || editScope === 'all';

    const [sourceAttempted, setSourceAttempted] = useState(false);
    const form = useForm<BatchFormValues>({
        resolver: zodResolver(batchFormSchema),
        defaultValues: initialBatchFormValues(editingBatch ?? null, currentDateKey, machines),
    });
    const { setValue, getValues, register } = form;
    const {
        date,
        recurringInterval,
        machineId,
        batchType,
        profileId,
        beanId,
        blendId,
        targetRoasted,
        batchSize,
        yieldPct,
    } = form.watch();

    const set =
        <K extends keyof BatchFormValues>(key: K) =>
        (value: BatchFormValues[K]) =>
            setValue(key, value as PathValue<BatchFormValues, K>);
    // Counter inputs hand over either the new text or an updater of the previous text.
    const setCounter =
        (key: 'targetRoasted' | 'batchSize' | 'yieldPct') => (value: string | ((prev: string) => string)) =>
            setValue(key, typeof value === 'function' ? value(getValues(key)) : value);

    // Machines can load after the form opens: fill the first one only while none is chosen.
    const firstMachineId = machines[0]?.id;
    useEffect(() => {
        if (firstMachineId && !getValues('machineId')) setValue('machineId', firstMachineId);
    }, [firstMachineId, getValues, setValue]);

    const targetNum = parseFloat(targetRoasted) || 0;
    const batchSizeNum = batchSizeOrDefault(batchSize);
    const yieldNum = parseFloat(yieldPct) || 82;
    const { batchCount, greenNeededKg, plannedGrams } = deriveBatchQuantities(targetNum, batchSizeNum, yieldNum);

    const selectedBean = beans.find((b) => b.id === beanId && !isOptimisticId(b.id));
    const selectedProfile = profiles.find((p) => p.id === profileId);
    const selectedMachine = machines.find((m) => m.id === machineId);
    const selectedBlend = blends.find((b) => b.id === blendId);
    const selectedBeanId = batchType === 'Single Origin' ? beanId : null;
    const stockSummary = selectedBeanId ? stockSummaries[selectedBeanId] : undefined;

    const stockChecks = useBatchStockChecks({
        batchType,
        beanId,
        blendId,
        selectedBlend,
        selectedBeanId,
        stockSummary,
        stockSummaries,
        plannedGrams,
        recurringInterval,
        date,
        batchSizeNum,
        batchCount,
        editingBatch,
    });

    const handleProfileSelect = (id: string) => {
        setValue('profileId', id);
        if (!id) return;
        const selected = profiles.find((p) => p.id === id);
        // An archived default is not filled in: the picker would keep showing it as the saved value.
        const defaultBeanId = selected?.default_bean_id;
        const defaultBlendId = selected?.default_blend_id;
        if (
            defaultBeanId &&
            !isOptimisticId(defaultBeanId) &&
            !beans.find((b) => b.id === defaultBeanId)?.archived_at
        ) {
            setValue('batchType', 'Single Origin');
            setValue('beanId', defaultBeanId);
        } else if (defaultBlendId && !blends.find((b) => b.id === defaultBlendId)?.archived_at) {
            setValue('batchType', 'Pre-roast Blend');
            setValue('blendId', defaultBlendId);
        }
    };

    const newDateKey = date ? format(date, 'yyyy-MM-dd') : '';
    const originalDateKey = editingBatch?.scheduled_date ?? currentDateKey;
    const dateChanged = isEdit && !!originalDateKey && newDateKey !== originalDateKey;
    const hasSource = batchType === 'Single Origin' ? Boolean(selectedBean) : Boolean(selectedBlend);
    const { isSubmitting } = form.formState;
    // Read synchronously from the values: the resolver's isValid settles a tick late.
    const canSubmit = batchFormSchema.safeParse(form.getValues()).success && !isSubmitting;

    const save = form.handleSubmit(async (values) => {
        if (!values.date || !onSave) return;

        const isBlendType = batchType === 'Pre-roast Blend' || batchType === 'Post-roast Blend';
        const effectiveStockKg = (stockSummary?.effectiveGrams ?? 0) / 1000;

        await onSave(
            buildNewBatchPayload({
                date: values.date,
                machineId,
                machineName: selectedMachine?.name ?? selectedMachine?.displayName ?? machineId,
                batchType,
                profileId: profileId || null,
                profileName: selectedProfile?.name ?? '',
                beanId: beanId || null,
                blendId: blendId || null,
                beanName: isBlendType ? (selectedBlend?.name ?? '') : (selectedBean?.name ?? ''),
                targetRoasted: targetNum,
                batchSize: batchSizeNum,
                yieldPct: yieldNum,
                batchCount,
                greenNeeded: greenNeededKg,
                greenLot: selectedBean ? `${selectedBean.name} (${effectiveStockKg.toFixed(0)}kg)` : '',
                notes: values.notes,
                recurringInterval: recurringInterval ?? undefined,
            }),
        );
        onSaved?.();
        onClose();
    });

    const handleSubmit = () => {
        if (!hasSource) {
            setSourceAttempted(true);
            return;
        }
        if (!canSubmit) return;
        void save();
    };

    const handleBeanSelect = (id: string) => {
        if (isOptimisticId(id)) return;
        setValue('beanId', id);
    };

    const beanItems = useMemo(
        () =>
            activeBeans(beans, [beanId])
                .filter((b) => !isOptimisticId(b.id) && (b.id === beanId || !hiddenBeans.has(b.id)))
                .map((b) => ({ ...b })),
        [beans, beanId, hiddenBeans],
    );
    const defaultProfileId = userProfile?.default_roast_profile_id;
    const profileItems = useMemo(
        () =>
            [...profiles]
                .filter((p) => p.id === profileId || !hiddenProfiles.has(p.id))
                .sort((a, b) => {
                    if (!defaultProfileId) return 0;
                    if (a.id === defaultProfileId) return -1;
                    if (b.id === defaultProfileId) return 1;
                    return 0;
                })
                .map((p) => ({ ...p })),
        [profiles, defaultProfileId, profileId, hiddenProfiles],
    );

    return (
        <ModalShell
            onClose={onClose}
            labelledBy="add-batch-modal-title"
            contentClassName={`${modalPanel.formXl} max-w-[960px] relative`}
        >
            <SelectMenuGroup>
                {/* Same chrome as RoastSummaryModal: borderless header, floating ghost close. */}
                <ModalCloseButton onClick={onClose} aria-label={t('common.close')} />
                <div className="shrink-0 px-7 pt-6 pb-5 pe-14">
                    <h2 id="add-batch-modal-title" className={modalTitleCls}>
                        {isEdit ? t('addBatchModal.editBatch') : t('addBatchModal.addBatch')}
                    </h2>
                    {isEdit && editingBatch && <p className="text-xs text-muted mt-1 m-0">{editingBatch.bean_name}</p>}
                </div>

                <ModalScrollBody
                    className="visible-scrollbar"
                    contentClassName="grid grid-cols-2 items-start gap-6 gap-x-14 px-7 pb-6"
                >
                    {/* Left: what and where. Right: how much, stock, repeat, notes. */}
                    <div className="min-w-0 space-y-3.5">
                        <BatchFormHeader
                            date={date}
                            isDateDisabled={isDateDisabled}
                            dateChanged={dateChanged}
                            machineId={machineId}
                            machines={machines}
                            onDateChange={set('date')}
                            onMachineSelect={set('machineId')}
                        />

                        <BatchTypeTabs batchType={batchType} onBatchTypeChange={set('batchType')} />

                        <BatchSourceFields
                            batchType={batchType}
                            profileId={profileId}
                            beanId={beanId}
                            blendId={blendId}
                            profileItems={profileItems}
                            beanItems={beanItems}
                            blends={activeBlends(blends, [blendId])}
                            stockSummaries={stockSummaries}
                            plannedGrams={plannedGrams}
                            stockSummaryEffectiveGrams={stockChecks.availableGrams}
                            stockChecks={stockChecks}
                            onProfileSelect={handleProfileSelect}
                            onBeanSelect={handleBeanSelect}
                            onBlendSelect={set('blendId')}
                            sourceInvalid={sourceAttempted && !hasSource}
                        />
                    </div>

                    <div className="min-w-0 space-y-3.5">
                        <BatchQuantityFields
                            targetRoasted={targetRoasted}
                            batchSize={batchSize}
                            yieldPct={yieldPct}
                            targetNum={targetNum}
                            batchCount={batchCount}
                            greenNeeded={greenNeededKg}
                            yieldNum={yieldNum}
                            onTargetRoastedChange={setCounter('targetRoasted')}
                            onBatchSizeChange={setCounter('batchSize')}
                            onYieldPctChange={setCounter('yieldPct')}
                        />

                        <BatchStockPanel
                            selectedBean={stockSummary ? selectedBean : undefined}
                            effectiveStockKg={stockChecks.effectiveStockKg}
                            greenNeeded={stockChecks.greenNeeded}
                            stockSufficient={stockChecks.stockSufficient}
                            stockPct={stockChecks.stockPct}
                        />

                        {isRruleVisible && (
                            <BatchRecurrenceFields
                                recurringInterval={recurringInterval}
                                recurringHorizonShort={stockChecks.recurringHorizonShort}
                                onRecurringIntervalChange={set('recurringInterval')}
                            />
                        )}

                        <div>
                            <div className={sectionLabelCls}>{t('addBatchModal.notes')}</div>
                            <textarea
                                className={`${filledInputCls} resize-none`}
                                rows={3}
                                placeholder={t('addBatchModal.notesPlaceholder')}
                                {...register('notes')}
                            />
                        </div>
                    </div>
                </ModalScrollBody>

                <div className="shrink-0 px-7 py-4 border-t border-black/5 flex items-center gap-6 bg-main-bg">
                    {dateChanged && newDateKey && (
                        <p className="text-xs text-warning font-medium">
                            {t('addBatchModal.dateChanged', {
                                date: format(new Date(`${newDateKey}T00:00:00`), t('addBatchModal.dateFormatShort'), {
                                    locale: getDateFnsLocale(),
                                }),
                            })}
                        </p>
                    )}
                    <div className="ms-auto flex shrink-0 justify-end gap-2">
                        <Button onClick={onClose} variant="secondary" shape="rect">
                            {t('addBatchModal.cancel')}
                        </Button>
                        <Button onClick={handleSubmit} disabled={!canSubmit} shape="rect" className="min-w-32">
                            {isSubmitting
                                ? t('addBatchModal.saving')
                                : isEdit
                                  ? t('addBatchModal.save')
                                  : t('addBatchModal.addBatch')}
                        </Button>
                    </div>
                </div>
            </SelectMenuGroup>
        </ModalShell>
    );
};
