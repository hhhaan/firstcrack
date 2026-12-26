import { useActiveWorkspace } from '@entities/organization';
import { isChargedPhase, useRoastingStore } from '@features/active-roast/model/status';
import { useCheckoutStatus, usePlanBlock, usePlanPickerStore } from '@features/select-plan';
import { selectIsAnyModalOpen, useModalStackStore } from '@shared/store/modalStack';
import { useToastStore } from '@shared/store/toast';
import { useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { PlanPickerModal } from './PlanPickerModal';

/** Mount once at the app root. Opens when the trial ends and when a blocked roast is attempted. */
export const PlanPicker = () => {
    const { t } = useTranslation();
    const { authUserId } = useActiveWorkspace();
    const block = usePlanBlock();
    const status = useCheckoutStatus();
    const open = usePlanPickerStore((s) => s.open);
    const roasting = useRoastingStore((s) => isChargedPhase(s.phase));
    // A finished roast stays here until it is saved or discarded.
    const unsaved = useRoastingStore((s) => s.completed?.summary != null);
    const anyModalOpen = useModalStackStore(selectIsAnyModalOpen);

    const announceKey =
        block && block !== 'inactive' && !roasting && !unsaved && !anyModalOpen ? `${authUserId}:${block}` : null;
    useEffect(() => {
        if (announceKey) usePlanPickerStore.getState().announce(announceKey);
    }, [announceKey]);
    // The new plan can arm automatic Charge while this is open. The roast screen comes first.
    useEffect(() => {
        if (roasting) usePlanPickerStore.getState().close();
    }, [roasting]);

    // Paid after the picker was closed: say so once, without a dialog.
    const paidWhileClosed = status === 'paid' && !open;
    useEffect(() => {
        if (!paidWhileClosed) return;
        useToastStore.getState().show(t('planPicker.paidBody'), 'success');
        usePlanPickerStore.getState().finishCheckout();
    }, [paidWhileClosed, t]);

    if (!open || roasting || (!block && status !== 'paid')) return null;
    return <PlanPickerModal block={block} status={status} />;
};
