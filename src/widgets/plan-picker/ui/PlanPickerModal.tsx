import {
    checkoutUrl,
    type PlanBlock,
    type SellablePlan,
    type useCheckoutStatus,
    usePlanPickerStore,
} from '@features/select-plan';
import { logger } from '@shared/lib/logger';
import { useAuthStore } from '@shared/store/auth';
import { useToastStore } from '@shared/store/toast';
import { ModalShell } from '@shared/ui/modal-shell/ModalShell';
import { modalPanel } from '@shared/ui/modal-shell/modalPanel';
import { openUrl } from '@tauri-apps/plugin-opener';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { PaidStep, WaitingStep } from './CheckoutSteps';
import { ChoosePlanStep } from './ChoosePlanStep';

const TITLE_ID = 'plan-picker-title';

type PlanPickerModalProps = {
    block: PlanBlock | null;
    status: ReturnType<typeof useCheckoutStatus>;
};

/** One decision per step: choose a plan, pay in the browser, go back to roasting. */
export const PlanPickerModal = ({ block, status }: PlanPickerModalProps) => {
    const { t } = useTranslation();
    const user = useAuthStore((s) => s.user);
    const checkoutPlan = usePlanPickerStore((s) => s.checkout?.plan);
    // Going back to the list keeps the checkout alive: the browser payment may still finish.
    const [choosingAgain, setChoosingAgain] = useState(false);
    const { close, startCheckout, finishCheckout } = usePlanPickerStore.getState();

    const openPage = async (url: string) => {
        try {
            await openUrl(url);
            return true;
        } catch (err) {
            logger.capture(err, { context: 'plan picker open page' });
            useToastStore.getState().show(t('planPicker.openFailed'));
            return false;
        }
    };
    const pay = async (id: SellablePlan) => {
        if (!user || !(await openPage(checkoutUrl(id)))) return;
        startCheckout(user.id, id);
        setChoosingAgain(false);
    };

    const paid = status === 'paid';
    const waitingPlan = status === 'waiting' && !choosingAgain ? checkoutPlan : undefined;
    const small = paid || waitingPlan;
    return (
        <ModalShell
            onClose={paid ? finishCheckout : close}
            labelledBy={TITLE_ID}
            contentClassName={`${small ? modalPanel.sm : modalPanel.formMd} relative outline-none`}
            data-testid="plan-picker"
        >
            {paid ? (
                <PaidStep titleId={TITLE_ID} onDone={finishCheckout} />
            ) : waitingPlan ? (
                <WaitingStep
                    titleId={TITLE_ID}
                    plan={waitingPlan}
                    email={user?.email ?? ''}
                    onReopen={() => void openPage(checkoutUrl(waitingPlan))}
                    onChange={() => setChoosingAgain(true)}
                    onClose={close}
                />
            ) : (
                <ChoosePlanStep
                    titleId={TITLE_ID}
                    block={block}
                    initialPlan={checkoutPlan}
                    onPay={(id) => void pay(id)}
                    onOpenPage={(url) => void openPage(url)}
                    onClose={close}
                />
            )}
        </ModalShell>
    );
};
