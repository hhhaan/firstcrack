import { cn } from '@shared/lib/cn';
import { Button } from '@shared/ui/Button';
import { modalFooterChrome } from '@shared/ui/form-styles';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';

type ModalFooterProps = {
    onCancel: () => void;
    cancelLabel?: ReactNode;
    primaryLabel: ReactNode;
    onPrimary?: () => void;
    primaryDisabled?: boolean;
    primaryType?: 'button' | 'submit';
    primaryForm?: string;
    primaryClassName?: string;
    primaryTestId?: string;
    className?: string;
};

/**
 * Sticky footer chrome + cancel/primary actions. Put extra width/weight on `primaryClassName`.
 */
export function ModalFooter({
    onCancel,
    cancelLabel,
    primaryLabel,
    onPrimary,
    primaryDisabled = false,
    primaryType = 'button',
    primaryForm,
    primaryClassName,
    primaryTestId,
    className,
}: ModalFooterProps) {
    const { t } = useTranslation();
    return (
        <div className={cn(modalFooterChrome, className)}>
            <div className="flex gap-3">
                <Button variant="secondary" onClick={onCancel} className="flex-1">
                    {cancelLabel === undefined ? t('common.cancel') : cancelLabel}
                </Button>
                <Button
                    type={primaryType}
                    form={primaryForm}
                    onClick={onPrimary}
                    disabled={primaryDisabled}
                    data-testid={primaryTestId}
                    className={cn('flex-1', primaryClassName)}
                >
                    {primaryLabel}
                </Button>
            </div>
        </div>
    );
}
