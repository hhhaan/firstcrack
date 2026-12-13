import { activeBeans } from '@entities/bean/lib';
import { useBeanStockSummaries } from '@entities/bean-stock-event';
import { zodResolver } from '@hookform/resolvers/zod';
import { cn } from '@shared/lib/cn';
import { EMPTY_OBJECT } from '@shared/lib/empty';
import { isOptimisticId, persistedId } from '@shared/lib/optimistic-id';
import type { Bean } from '@shared/types/database.types';
import { Button } from '@shared/ui/Button';
import { modalFooterChrome, modalHeaderChrome } from '@shared/ui/form-styles';
import { ModalHeader } from '@shared/ui/modal-shell/ModalHeader';
import { ModalScrollBody } from '@shared/ui/modal-shell/ModalScrollBody';
import { ModalShell } from '@shared/ui/modal-shell/ModalShell';
import { modalPanel } from '@shared/ui/modal-shell/modalPanel';
import { SegmentedControl } from '@shared/ui/SegmentedControl';
import { useMemo, useState } from 'react';
import { FormProvider, useForm } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { beanFormDefaults, beanStockKg } from '../lib/bean-form-values';
import { buildBeanFormSchema } from '../lib/schema';
import { BEAN_LIST_LIMIT, type BeanModalTab } from '../lib/types';
import { BeanAdjustTab } from './BeanAdjustTab';
import { BeanFormFields } from './BeanFormFields';
import { BeanRestockTab } from './BeanRestockTab';
import { useAddBeanSubmit } from './useAddBeanSubmit';
import { useSyncUntouchedBeanStock } from './useSyncUntouchedBeanStock';

interface AddBeanModalProps {
    open: boolean;
    onClose: () => void;
    userId: string;
    existingBeans: Bean[];
    initialTab?: BeanModalTab;
    initialBeanId?: string | null;
    initialData?: Bean | null;
    onSuccess?: (bean: Bean | null) => void;
}

/**
 * The body mounts per opening target (tab, bean, source data), so its state starts from the props
 * instead of being reset after the fact.
 */
export const AddBeanModal = ({ open, ...props }: AddBeanModalProps) =>
    open ? (
        <AddBeanModalBody
            key={`${props.initialTab ?? 'new'}:${props.initialBeanId ?? ''}:${props.initialData?.id ?? ''}`}
            {...props}
        />
    ) : null;

const AddBeanModalBody = ({
    onClose,
    userId,
    existingBeans,
    initialTab = 'new',
    initialBeanId = null,
    initialData = null,
    onSuccess,
}: Omit<AddBeanModalProps, 'open'>) => {
    const { t } = useTranslation();
    const beanFormSchema = useMemo(() => buildBeanFormSchema(t), [t]);
    // Only the bean form tabs start from the given bean; restock and adjust keep an empty bean form.
    const [formBean] = useState(() => (initialTab === 'edit' || initialTab === 'new' ? initialData : null));
    const [tab, setTab] = useState<BeanModalTab>(initialTab);
    const [selectedBeanId, setSelectedBeanId] = useState<string | null>(() => persistedId(initialBeanId));
    const [restockAmount, setRestockAmount] = useState('');
    const [restockCost, setRestockCost] = useState('');
    const [adjustType, setAdjustType] = useState<'adjustment' | 'write_off'>('adjustment');
    const [adjustSign, setAdjustSign] = useState<'+' | '-'>('+');
    const [adjustAmount, setAdjustAmount] = useState('');
    const [adjustNote, setAdjustNote] = useState('');
    const [nameIsAuto, setNameIsAuto] = useState(!formBean);
    const [showAllBeans, setShowAllBeans] = useState(false);

    const { data: stockSummaries = EMPTY_OBJECT } = useBeanStockSummaries(userId);

    const form = useForm({
        resolver: zodResolver(beanFormSchema),
        defaultValues: beanFormDefaults(formBean, beanStockKg(formBean, stockSummaries)),
    });
    const {
        register,
        handleSubmit: rhfSubmit,
        setValue,
        getValues,
        formState: { errors },
    } = form;

    const { handleSubmit: submitBean, isSubmitting } = useAddBeanSubmit({
        userId,
        tab,
        selectedBeanId,
        restockAmount,
        restockCost,
        adjustType,
        adjustSign,
        adjustAmount,
        adjustNote,
        existingBeans,
        initialData: initialData ?? null,
        onSuccess,
        onClose,
    });

    useSyncUntouchedBeanStock({ bean: formBean, stockSummaries, getValues, setValue });

    const restockGrams = Math.round((parseFloat(restockAmount) || 0) * 1000);
    const adjustGrams = Math.round((parseFloat(adjustAmount) || 0) * 1000);

    const isSubmitDisabled =
        isSubmitting ||
        (tab === 'restock' && (!selectedBeanId || restockGrams <= 0)) ||
        (tab === 'adjust' && (!selectedBeanId || adjustGrams <= 0));

    // The bean this modal opened on stays pickable even when archived: stock moves do not unarchive it.
    const savedBeans = activeBeans(existingBeans, [initialBeanId]).filter((bean) => !isOptimisticId(bean.id));
    const visibleBeans = showAllBeans ? savedBeans : savedBeans.slice(0, BEAN_LIST_LIMIT);
    const hiddenBeanCount = savedBeans.length - BEAN_LIST_LIMIT;
    const pickerProps = {
        visibleBeans,
        showAllBeans,
        hiddenBeanCount,
        stockSummaries,
        onSelect: setSelectedBeanId,
        onShowAll: () => setShowAllBeans(true),
    };

    const isBeanForm = tab === 'new' || tab === 'edit';
    const titleKey =
        tab === 'new'
            ? 'addBeanModal.newTitle'
            : tab === 'edit'
              ? 'addBeanModal.editTitle'
              : tab === 'restock'
                ? 'addBeanModal.restockTitle'
                : 'addBeanModal.adjustTitle';

    return (
        <ModalShell
            onClose={onClose}
            labelledBy="add-bean-modal-title"
            contentClassName={cn(modalPanel.formLg, isBeanForm && 'max-w-[1080px]')}
            data-testid="add-bean-modal"
        >
            <div className={modalHeaderChrome}>
                <ModalHeader
                    titleId="add-bean-modal-title"
                    title={t(titleKey)}
                    onClose={onClose}
                    closeLabel={t('common.close')}
                    className="px-8 pt-6 pb-4"
                />

                {tab !== 'edit' && (
                    <div className="px-8 pb-5">
                        <SegmentedControl
                            fill
                            value={tab}
                            onValueChange={setTab}
                            options={(['new', 'restock', 'adjust'] as const).map((tabKey) => ({
                                value: tabKey,
                                label: t(`addBeanModal.${tabKey === 'new' ? 'newTab' : `${tabKey}Tab`}`),
                            }))}
                        />
                    </div>
                )}
            </div>

            <ModalScrollBody contentClassName={isBeanForm ? 'px-8 py-6' : 'p-8'}>
                {tab === 'adjust' ? (
                    <BeanAdjustTab
                        {...pickerProps}
                        selectedBeanId={selectedBeanId}
                        adjustType={adjustType}
                        adjustSign={adjustSign}
                        adjustAmount={adjustAmount}
                        adjustNote={adjustNote}
                        adjustGrams={adjustGrams}
                        onAdjustTypeChange={setAdjustType}
                        onAdjustSignChange={setAdjustSign}
                        onAdjustAmountChange={setAdjustAmount}
                        onAdjustNoteChange={setAdjustNote}
                    />
                ) : isBeanForm ? (
                    <FormProvider {...form}>
                        <BeanFormFields
                            register={register}
                            setValue={setValue}
                            getValues={getValues}
                            errors={errors}
                            nameIsAuto={nameIsAuto}
                            setNameIsAuto={setNameIsAuto}
                            onSubmit={submitBean}
                            handleSubmit={rhfSubmit}
                        />
                    </FormProvider>
                ) : (
                    <BeanRestockTab
                        {...pickerProps}
                        selectedBeanId={selectedBeanId}
                        restockAmount={restockAmount}
                        onRestockAmountChange={setRestockAmount}
                        restockCost={restockCost}
                        onRestockCostChange={setRestockCost}
                    />
                )}
            </ModalScrollBody>

            <div className={cn(modalFooterChrome, isBeanForm && 'py-5')}>
                <div className={cn('flex gap-3', isBeanForm && 'justify-end')}>
                    <Button variant="secondary" onClick={onClose} className={isBeanForm ? undefined : 'flex-1'}>
                        {t('addBeanModal.cancel')}
                    </Button>
                    {isBeanForm ? (
                        <Button type="submit" form="bean-form" data-testid="bean-form-submit" disabled={isSubmitting}>
                            {isSubmitting
                                ? t('addBeanModal.saving')
                                : tab === 'new'
                                  ? t('addBeanModal.create')
                                  : t('addBeanModal.update')}
                        </Button>
                    ) : (
                        <Button
                            disabled={isSubmitDisabled}
                            onClick={() => submitBean(getValues())}
                            className="flex-[2]"
                        >
                            {isSubmitting
                                ? t('addBeanModal.saving')
                                : tab === 'restock'
                                  ? t('addBeanModal.confirmRestock')
                                  : adjustType === 'write_off'
                                    ? t('addBeanModal.confirmWriteOff')
                                    : t('addBeanModal.confirmAdjustment')}
                        </Button>
                    )}
                </div>
            </div>
        </ModalShell>
    );
};
