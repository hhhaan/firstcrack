import { DangerDeleteConfirmModal } from '@shared/ui/DangerDeleteConfirmModal';
import { useEffect, useId, useSyncExternalStore } from 'react';
import { useTranslation } from 'react-i18next';
import { getPendingConfirm, settleConfirm, splitConfirmMessage, subscribeConfirm } from './confirmDialog';

/** Mount once at the app root. Renders the question `confirmDialog()` is waiting on. */
export const ConfirmDialogHost = () => {
    const { t } = useTranslation();
    const titleId = useId();
    const current = useSyncExternalStore(subscribeConfirm, getPendingConfirm);

    useEffect(() => () => settleConfirm(false), []);

    if (!current) return null;
    const { title, description } = current.title
        ? { title: current.title, description: current.message ?? '' }
        : splitConfirmMessage(current.message ?? '');

    return (
        <DangerDeleteConfirmModal
            open
            titleId={titleId}
            title={title}
            description={description}
            cancelLabel={current.cancelLabel ?? t('common.cancel')}
            confirmLabel={current.confirmLabel ?? t('common.confirm')}
            tone={current.tone}
            showIcon={false}
            onClose={() => settleConfirm(false)}
            onConfirm={() => settleConfirm(true)}
            data-testid="confirm-dialog"
        />
    );
};
