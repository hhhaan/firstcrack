import { cn } from '@shared/lib/cn';
import type { FormEvent, ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Button } from './Button';
import { inputSmCls } from './form-styles';

export const inlineFieldCls = cn(inputSmCls, 'h-8.5 w-full rounded-lg text-right');

export const InlineField = ({ label, children }: { label: string; children: ReactNode }) => (
    <label className="flex items-center justify-between gap-3 text-muted">
        {label}
        <div className="w-42 shrink-0">{children}</div>
    </label>
);

interface InlineFormProps {
    submitLabel: string;
    saving: boolean;
    onSubmit: () => void;
    onClose: () => void;
    children: ReactNode;
}

/** A short form inside a side panel. Enter saves, Escape closes. */
export const InlineForm = ({ submitLabel, saving, onSubmit, onClose, children }: InlineFormProps) => {
    const { t } = useTranslation();
    return (
        <form
            noValidate
            className="mt-4 grid gap-2"
            onSubmit={(event: FormEvent) => {
                event.preventDefault();
                onSubmit();
            }}
            onKeyDown={(event) => {
                // An open calendar takes the first Escape and marks it handled.
                if (event.key !== 'Escape' || event.defaultPrevented) return;
                event.preventDefault();
                onClose();
            }}
        >
            {children}
            <div className="mt-1 grid grid-cols-2 gap-2">
                <Button size="sm" variant="secondary" onClick={onClose}>
                    {t('common.cancel')}
                </Button>
                <Button size="sm" type="submit" disabled={saving}>
                    {submitLabel}
                </Button>
            </div>
        </form>
    );
};
