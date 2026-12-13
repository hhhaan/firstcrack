import { cn } from '@shared/lib/cn';
import { LinkButton } from '@shared/ui/LinkButton';
import { Spinner } from '@shared/ui/Spinner';
import { Check, Wifi, X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { ConnectionTest } from '../model/types';

export const ConnectionTestControl = ({
    connectionTest,
    disabled,
    onTest,
}: {
    connectionTest: ConnectionTest;
    disabled: boolean;
    onTest: () => void;
}) => {
    const { t } = useTranslation();
    const { status } = connectionTest;
    return (
        <div className="mt-1.5 flex min-h-9 flex-wrap items-center gap-x-3.5 gap-y-1">
            <LinkButton onClick={onTest} disabled={disabled} variant="underline" className="h-8 gap-1.5">
                <Wifi size={14} aria-hidden="true" />
                {t('addMachine.testConnection')}
            </LinkButton>
            <span
                role="status"
                aria-live="polite"
                className={cn(
                    'inline-flex items-center gap-1 text-xs',
                    status === 'success' ? 'text-success' : status === 'failed' ? 'text-danger' : 'text-muted',
                )}
            >
                {status === 'testing' && <Spinner size={13} />}
                {status === 'success' && <Check size={13} aria-hidden="true" />}
                {status === 'failed' && <X size={13} aria-hidden="true" />}
                {status === 'testing'
                    ? t('addMachine.testingConnection')
                    : 'message' in connectionTest
                      ? connectionTest.message
                      : ''}
            </span>
        </div>
    );
};
