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
    /** Compact footer: this line on the left, content-width buttons on the right. Pass `null` for no line. */
    note?: ReactNode;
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
    note,
}: ModalFooterProps) {
    const { t } = useTranslation();
    const compact = note !== undefined;
    const width = compact ? undefined : 'flex-1';
    return (
        <div className={cn(modalFooterChrome, compact && 'border-t-0 px-6 pt-3 pb-5', className)}>
            <div className={compact ? 'flex items-center gap-2' : 'flex gap-3'}>
                {compact && <div className="min-w-0 flex-1 truncate text-[13px] text-secondary">{note}</div>}
                <Button variant="secondary" onClick={onCancel} className={width}>
                    {cancelLabel === undefined ? t('common.cancel') : cancelLabel}
                </Button>
                <Button
                    type={primaryType}
                    form={primaryForm}
                    onClick={onPrimary}
                    disabled={primaryDisabled}
                    data-testid={primaryTestId}
                    className={cn(width, primaryClassName)}
                >
                    {primaryLabel}
                </Button>
            </div>
        </div>
    );
}
