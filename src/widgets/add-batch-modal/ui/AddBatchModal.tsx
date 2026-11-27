import { activeBeans } from '@entities/bean/lib';
import { useBeans } from '@entities/bean/queries';
import { useBeanStockSummaries } from '@entities/bean-stock-event';
import { useBlends } from '@entities/blend';
import { activeBlends } from '@entities/blend/lib';
import { useVisibleMachines } from '@entities/machine';
import { useActiveWorkspace } from '@entities/organization';
import { useProfile } from '@entities/profile';
import { useRoastProfiles } from '@entities/roast-profile/queries';
import { getDateFnsLocale } from '@shared/i18n';
import { isOptimisticId } from '@shared/lib/optimistic-id';
import type { RecurrenceInterval } from '@shared/lib/rrule';
import { useFormEscape } from '@shared/lib/useFormEscape';
import { useAuthStore } from '@shared/store/auth';
import { useCatalogVisibility } from '@shared/store/catalog-visibility';
import type { PlanBatchWithProgress } from '@shared/types/database.types';
import { filledInputCls, sectionLabelCls } from '@shared/ui/form-styles';
import { ModalScrollBody } from '@shared/ui/modal-shell/ModalScrollBody';
import { ModalShell } from '@shared/ui/modal-shell/ModalShell';
import { modalPanel } from '@shared/ui/modal-shell/modalPanel';
import { format } from 'date-fns';
import { X } from 'lucide-react';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { deriveBatchQuantities } from '../lib/batch-quantities';
import { buildNewBatchPayload } from '../lib/build-new-batch-payload';
import type { BatchType, EditScope, NewBatchData } from '../lib/types';
import { DEFAULT_BATCH_SIZE } from '../lib/types';
import { BatchFormHeader } from './BatchFormHeader';
import { BatchQuantityFields } from './BatchQuantityFields';
import { BatchRecurrenceFields } from './BatchRecurrenceFields';
import { BatchSourceFields } from './BatchSourceFields';
import { BatchStockPanel } from './BatchStockPanel';
import { BatchTypeTabs } from './BatchTypeTabs';
import { SelectMenuGroup } from './SearchableSelect';
import { useBatchFormReset } from './useBatchFormReset';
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

export const AddBatchModal = ({
    open,
    onClose,
    onSave,
    editingBatch,
    editScope,
    currentDateKey,
    onSaved,
}: AddBatchModalProps) => {
    const { workspaceOwnerId: userId } = useActiveWorkspace();
    const authUserId = useAuthStore((state) => state.user?.id ?? '');
    const { hidden: hiddenBeans } = useCatalogVisibility(authUserId, userId, 'beans');
    const { hidden: hiddenProfiles } = useCatalogVisibility(authUserId, userId, 'profiles');
    const { t } = useTranslation();

    const { data: beans = [] } = useBeans(userId);
    const { data: stockSummaries = {} } = useBeanStockSummaries(userId);
    const machines = useVisibleMachines();
    const { data: profiles = [] } = useRoastProfiles(userId);
    const { data: userProfile } = useProfile(userId);
    const { data: blends = [] } = useBlends(userId);

    const isEdit = !!editingBatch;
    const isDateDisabled = editScope === 'all';
    const isRruleVisible = !isEdit || editScope === 'from_this' || editScope === 'all';

    const [saving, setSaving] = useState(false);
    const [sourceAttempted, setSourceAttempted] = useState(false);
    const [date, setDate] = useState<Date | undefined>();
    const [recurringInterval, setRecurringInterval] = useState<RecurrenceInterval | null>(null);
    const [machineId, setMachineId] = useState('');
    const [batchType, setBatchType] = useState<BatchType>('Single Origin');
    const [profileId, setProfileId] = useState('');
    const [beanId, setBeanId] = useState('');
    const [blendId, setBlendId] = useState<string | null>(null);
    const [targetRoasted, setTargetRoasted] = useState('');
    const [batchSize, setBatchSize] = useState('');
    const [yieldPct, setYieldPct] = useState('');
    const [notes, setNotes] = useState('');

    useFormEscape(open, onClose);

    useBatchFormReset({
        open,
        editingBatch: editingBatch ?? null,
        currentDateKey,
        machines,
        setDate,
        setRecurringInterval,
        setMachineId,
        setBatchType,
        setProfileId,
        setBeanId,
        setBlendId,
        setTargetRoasted,
        setBatchSize,
        setYieldPct,
        setNotes,
        setSourceAttempted,
    });

    const targetNum = parseFloat(targetRoasted) || 0;
    const batchSizeNum = parseFloat(batchSize) || DEFAULT_BATCH_SIZE;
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
    });

    const handleProfileSelect = (id: string) => {
        setProfileId(id);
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
            setBatchType('Single Origin');
            setBeanId(defaultBeanId);
        } else if (defaultBlendId && !blends.find((b) => b.id === defaultBlendId)?.archived_at) {
            setBatchType('Pre-roast Blend');
            setBlendId(defaultBlendId);
        }
    };

    const newDateKey = date ? format(date, 'yyyy-MM-dd') : '';
    const originalDateKey = editingBatch?.scheduled_date ?? currentDateKey;
    const dateChanged = isEdit && !!originalDateKey && newDateKey !== originalDateKey;
    const hasSource = batchType === 'Single Origin' ? Boolean(selectedBean) : Boolean(selectedBlend);
    const canSubmit = date !== undefined && !!machineId && targetNum > 0 && batchSizeNum > 0 && !saving;

    const handleSubmit = async () => {
        if (!hasSource) {
            setSourceAttempted(true);
            return;
        }
        if (!canSubmit || !date || !onSave) return;

        const isBlendType = batchType === 'Pre-roast Blend' || batchType === 'Post-roast Blend';
        const effectiveStockKg = (stockSummary?.effectiveGrams ?? 0) / 1000;

        setSaving(true);
        try {
            await onSave(
                buildNewBatchPayload({
                    date,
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
                    notes,
                    recurringInterval: recurringInterval ?? undefined,
                }),
            );
            onSaved?.();
            onClose();
        } finally {
            setSaving(false);
        }
    };

    const handleBeanSelect = (id: string) => {
        if (isOptimisticId(id)) return;
        setBeanId(id);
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

    if (!open) return null;

    return (
        <ModalShell
            onClose={onClose}
            labelledBy="add-batch-modal-title"
            contentClassName={`${modalPanel.formXl} max-w-[960px] relative`}
        >
            <SelectMenuGroup>
                {/* Same chrome as RoastSummaryModal: borderless header, floating ghost close. */}
                <button
                    type="button"
                    onClick={onClose}
                    aria-label={t('common.close')}
                    className="absolute top-3 end-3 z-10 w-9 h-9 rounded-xl border-none bg-transparent text-muted flex items-center justify-center cursor-pointer transition-colors hover:text-primary hover:bg-surface dark:hover:bg-surface-elevated"
                >
                    <X size={18} strokeWidth={2.3} />
                </button>
                <div className="shrink-0 px-7 pt-6 pb-5 pe-14">
                    <h2
                        id="add-batch-modal-title"
                        className="text-[22px] font-normal leading-[1.1] text-primary tracking-[-0.4px] m-0"
                    >
                        {isEdit ? t('addBatchModal.editBatch') : t('addBatchModal.addBatch')}
                    </h2>
                    {isEdit && editingBatch && (
                        <p className="text-[12px] text-muted mt-1 m-0">{editingBatch.bean_name}</p>
                    )}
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
                            onDateChange={setDate}
                            onMachineSelect={setMachineId}
                        />

                        <BatchTypeTabs batchType={batchType} onBatchTypeChange={setBatchType} />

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
                            stockSummaryEffectiveGrams={stockSummary?.effectiveGrams}
                            stockChecks={stockChecks}
                            onProfileSelect={handleProfileSelect}
                            onBeanSelect={handleBeanSelect}
                            onBlendSelect={setBlendId}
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
                            onTargetRoastedChange={setTargetRoasted}
                            onBatchSizeChange={setBatchSize}
                            onYieldPctChange={setYieldPct}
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
                                onRecurringIntervalChange={setRecurringInterval}
                            />
                        )}

                        <div>
                            <div className={sectionLabelCls}>{t('addBatchModal.notes')}</div>
                            <textarea
                                className={`${filledInputCls} resize-none`}
                                rows={3}
                                placeholder={t('addBatchModal.notesPlaceholder')}
                                value={notes}
                                onChange={(e) => setNotes(e.target.value)}
                            />
                        </div>
                    </div>
                </ModalScrollBody>

                <div className="shrink-0 px-7 py-4 border-t border-black/5 dark:border-border flex items-center gap-6 bg-main-bg dark:bg-main-bg">
                    {dateChanged && newDateKey && (
                        <p className="text-[12px] text-amber-600 font-medium">
                            {t('addBatchModal.dateChanged', {
                                date: format(new Date(`${newDateKey}T00:00:00`), t('addBatchModal.dateFormatShort'), {
                                    locale: getDateFnsLocale(),
                                }),
                            })}
                        </p>
                    )}
                    <div className="ms-auto flex shrink-0 justify-end gap-2">
                        <button
                            type="button"
                            onClick={onClose}
                            className="px-4 py-2.5 rounded-lg bg-surface dark:bg-[#262B31] text-secondary text-sm font-medium cursor-pointer tracking-[0.14px] dark:border dark:border-border"
                        >
                            {t('addBatchModal.cancel')}
                        </button>
                        <button
                            type="button"
                            onClick={handleSubmit}
                            disabled={!canSubmit}
                            className="min-w-32 px-6 py-2.5 rounded-lg border-none bg-action text-on-action text-sm font-medium tracking-[0.14px] cursor-pointer hover:opacity-90 transition-opacity disabled:opacity-40 disabled:cursor-not-allowed"
                        >
                            {saving
                                ? t('addBatchModal.saving')
                                : isEdit
                                  ? t('addBatchModal.save')
                                  : t('addBatchModal.addBatch')}
                        </button>
                    </div>
                </div>
            </SelectMenuGroup>
        </ModalShell>
    );
};
