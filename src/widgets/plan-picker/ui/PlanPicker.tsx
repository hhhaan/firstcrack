import { useActiveWorkspace } from '@entities/organization';
import { isChargedPhase, useRoastingStore } from '@features/active-roast/model/status';
import { useCheckoutStatus, usePlanBlock, usePlanPickerStore } from '@features/select-plan';
import { selectIsAnyModalOpen, useModalStackStore } from '@shared/store/modalStack';
import { useEffect } from 'react';
import { PlanPickerModal } from './PlanPickerModal';

/** Mount once at the app root. Opens when the trial ends and when a blocked roast is attempted. */
export const PlanPicker = () => {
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

    if (!open || roasting || (!block && status !== 'paid')) return null;
    return <PlanPickerModal block={block} status={status} />;
};
