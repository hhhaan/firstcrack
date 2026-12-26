import type { SellablePlan } from '@features/select-plan';
import { useAccountPlan } from '@shared/lib/features';
import { useNavigationStore } from '@shared/store/navigation';
import { Button } from '@shared/ui/Button';
import { ModalCloseButton } from '@shared/ui/modal-shell/ModalCloseButton';
import { Spinner } from '@shared/ui/Spinner';
import { CircleCheck } from 'lucide-react';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { PLAN_NAMES } from './planNames';

const Step = ({
    titleId,
    icon,
    title,
    body,
    onClose,
    children,
}: {
    titleId: string;
    icon: ReactNode;
    title: string;
    body: string;
    onClose: () => void;
    children: ReactNode;
}) => {
    const { t } = useTranslation();
    return (
        <>
            <ModalCloseButton onClick={onClose} aria-label={t('common.close')} />
            <div role="status" className="flex flex-col items-center gap-2 pt-3 text-center">
                <span className="mb-1 flex h-8 items-center">{icon}</span>
                <h2 id={titleId} className="m-0 text-lg font-semibold leading-7 text-primary">
                    {title}
                </h2>
                <p className="m-0 break-keep text-sm leading-6 text-secondary wrap-anywhere">{body}</p>
            </div>
            <div className="mt-6 flex flex-col gap-2">{children}</div>
        </>
    );
};

type WaitingStepProps = {
    titleId: string;
    plan: SellablePlan;
    email: string;
    onReopen: () => void;
    onChange: () => void;
    onClose: () => void;
};

export const WaitingStep = ({ titleId, plan, email, onReopen, onChange, onClose }: WaitingStepProps) => {
    const { t } = useTranslation();
    return (
        <Step
            titleId={titleId}
            icon={<Spinner size={24} />}
            title={t('planPicker.waitingTitle', { plan: PLAN_NAMES[plan] })}
            body={t('planPicker.waitingBody', { email })}
            onClose={onClose}
        >
            <Button variant="secondary" className="w-full" onClick={onReopen}>
                {t('planPicker.reopen')}
            </Button>
            <Button variant="outline" className="w-full" onClick={onChange}>
                {t('planPicker.change')}
            </Button>
        </Step>
    );
};

export const PaidStep = ({ titleId, onDone }: { titleId: string; onDone: () => void }) => {
    const { t } = useTranslation();
    const plan = useAccountPlan();
    const goRoast = () => {
        useNavigationStore.getState().showView('roast');
        onDone();
    };
    return (
        <Step
            titleId={titleId}
            icon={<CircleCheck size={32} strokeWidth={1.5} className="text-success" />}
            title={t('planPicker.paidTitle', { plan: (PLAN_NAMES as Record<string, string>)[plan] ?? 'Enterprise' })}
            body={t('planPicker.paidBody')}
            onClose={onDone}
        >
            <Button className="w-full" onClick={goRoast}>
                {t('planPicker.goRoast')}
            </Button>
        </Step>
    );
};
