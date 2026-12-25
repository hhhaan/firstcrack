import { Button } from '@shared/ui/Button';
import { DangerDeleteConfirmModal } from '@shared/ui/DangerDeleteConfirmModal';
import { formErrorCls, inputCls } from '@shared/ui/form-styles';
import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { type DeleteAccountErrorCode, matchesAccountEmail } from '../lib/deleteAccountError';
import { useDeleteAccount } from '../model/useDeleteAccount';

type DeleteAccountButtonProps = {
    email: string | null | undefined;
    /** Runs after the account is deleted and the local session is cleared. */
    onDeleted: () => void;
    /** Removes the deleted account's roast records from this device. */
    forgetRoasts: (userId: string) => Promise<void>;
};

/** Danger button that opens a dialog asking for the account email before deleting the account. */
export const DeleteAccountButton = ({ email, onDeleted, forgetRoasts }: DeleteAccountButtonProps) => {
    const { t } = useTranslation();
    const tk = (key: string) => t(`settings.tabs.account.deleteAccount.${key}`);
    const titleId = useId();
    const inputId = useId();
    const [open, setOpen] = useState(false);
    const [typed, setTyped] = useState('');
    const [error, setError] = useState<DeleteAccountErrorCode | null>(null);
    const { remove, isPending } = useDeleteAccount(forgetRoasts);

    const close = () => {
        if (isPending) return;
        setOpen(false);
        setTyped('');
        setError(null);
    };

    const confirm = async () => {
        if (!matchesAccountEmail(typed, email)) {
            setError('confirmation_mismatch');
            return;
        }
        setError(null);
        const code = await remove(typed.trim());
        if (code) {
            setError(code);
            return;
        }
        setOpen(false);
        onDeleted();
    };

    return (
        <>
            <Button onClick={() => setOpen(true)} variant="danger" size="sm" disabled={!email}>
                {tk('button')}
            </Button>
            <DangerDeleteConfirmModal
                open={open}
                titleId={titleId}
                title={tk('title')}
                description={tk('body')}
                cancelLabel={t('common.cancel')}
                confirmLabel={tk('confirm')}
                pendingLabel={tk('pending')}
                isLoading={isPending}
                showIcon={false}
                confirmDisabled={!matchesAccountEmail(typed, email)}
                onClose={close}
                onConfirm={() => void confirm()}
                data-testid="delete-account-dialog"
                confirmButtonTestId="delete-account-confirm"
                warning={
                    <div className="mb-5.5 grid gap-2">
                        <label htmlFor={inputId} className="text-[13px] text-secondary">
                            {t('settings.tabs.account.deleteAccount.emailLabel', { email })}
                        </label>
                        <input
                            id={inputId}
                            type="email"
                            autoComplete="off"
                            spellCheck={false}
                            value={typed}
                            disabled={isPending}
                            onChange={(event) => {
                                setTyped(event.target.value);
                                setError(null);
                            }}
                            className={inputCls}
                            data-testid="delete-account-email"
                        />
                        {error && (
                            <p role="alert" className={formErrorCls}>
                                {tk(`errors.${error}`)}
                            </p>
                        )}
                    </div>
                }
            />
        </>
    );
};
