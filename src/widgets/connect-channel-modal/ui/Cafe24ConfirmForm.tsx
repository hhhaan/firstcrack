import { useConfirmCafe24OAuth } from '@entities/sales-channel';
import { Button } from '@shared/ui/Button';
import { formErrorBoxCls, inputCls, labelCls } from '@shared/ui/form-styles';
import { type FormEvent, useState } from 'react';
import { useTranslation } from 'react-i18next';

type Props = {
    confirmId: string;
    workspaceOwnerId: string;
    onConnected: () => void;
    onCancel: () => void;
};

/** Second step of the Cafe24 connection: the code shown in the browser that approved the permissions. */
export const Cafe24ConfirmForm = ({ confirmId, workspaceOwnerId, onConnected, onCancel }: Props) => {
    const { t } = useTranslation();
    const confirm = useConfirmCafe24OAuth(workspaceOwnerId);
    const [code, setCode] = useState('');
    const rejected = confirm.data === 'wrong_code' || confirm.data === 'expired' ? confirm.data : null;

    const onSubmit = (e: FormEvent<HTMLFormElement>) => {
        e.preventDefault();
        confirm.mutate({ confirmId, code }, { onSuccess: (result) => result === 'connected' && onConnected() });
    };

    return (
        <form onSubmit={onSubmit} className="space-y-4">
            <div>
                <label className={labelCls} htmlFor="channel-cafe24-code">
                    {t('orders.channel.oauthCode')}
                </label>
                <input
                    id="channel-cafe24-code"
                    autoFocus
                    className={inputCls}
                    value={code}
                    onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    placeholder="000000"
                    aria-describedby="channel-cafe24-code-help"
                />
                <p
                    id="channel-cafe24-code-help"
                    className="mt-1.5 text-[11px] leading-relaxed text-muted tracking-[0.14px]"
                >
                    {t('orders.channel.oauthCodeHelp')}
                </p>
            </div>

            {rejected ? (
                <p role="alert" className={formErrorBoxCls}>
                    {t(rejected === 'wrong_code' ? 'orders.channel.oauthCodeWrong' : 'orders.channel.oauthCodeExpired')}
                </p>
            ) : null}

            <div className="!mt-8 flex gap-3">
                <Button onClick={onCancel} variant="secondary" className="flex-1">
                    {t('common.cancel')}
                </Button>
                <Button type="submit" disabled={code.length !== 6 || confirm.isPending} className="flex-1">
                    {confirm.isPending ? t('orders.channel.connecting') : t('orders.channel.oauthCodeCta')}
                </Button>
            </div>
        </form>
    );
};
