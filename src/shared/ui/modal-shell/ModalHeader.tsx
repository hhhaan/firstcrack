import { cn } from '@shared/lib/cn';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { ModalCloseButton } from './ModalCloseButton';

type ModalHeaderProps = {
    title: ReactNode;
    titleId: string;
    onClose: () => void;
    closeLabel?: string;
    subtitle?: ReactNode;
    leading?: ReactNode;
    className?: string;
    titleClassName?: string;
    closeClassName?: string;
    compact?: boolean;
};

const defaultCloseCls =
    'w-9 h-9 rounded-xl border-none bg-surface text-muted flex items-center justify-center cursor-pointer transition-all hover:text-primary shrink-0';

export function ModalHeader({
    title,
    titleId,
    onClose,
    closeLabel,
    subtitle,
    leading,
    compact = false,
    className = compact ? 'shrink-0 pt-5 pr-4 pl-6' : '',
    titleClassName = compact
        ? 'm-0 text-lg font-semibold leading-7 text-primary'
        : 'font-(--font-display) text-2xl text-primary tracking-[-0.02em] m-0',
    closeClassName = compact ? cn(defaultCloseCls, 'bg-transparent hover:bg-surface') : defaultCloseCls,
}: ModalHeaderProps) {
    const { t } = useTranslation();
    const titleBlock = (
        <div className="min-w-0">
            <h2 id={titleId} className={titleClassName}>
                {title}
            </h2>
            {subtitle}
        </div>
    );

    return (
        <div className={cn('flex items-center justify-between gap-3', className)}>
            {leading ? (
                <div className="flex min-w-0 items-center gap-3.5">
                    {leading}
                    {titleBlock}
                </div>
            ) : (
                titleBlock
            )}
            <ModalCloseButton
                corner={false}
                onClick={onClose}
                aria-label={closeLabel ?? t('common.close')}
                className={closeClassName}
            />
        </div>
    );
}
