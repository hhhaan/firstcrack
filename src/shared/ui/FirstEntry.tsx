import { cn } from '@shared/lib/cn';
import { firstEmptyField, focusField } from '@shared/lib/form-focus';
import { Button } from '@shared/ui/Button';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';

const titleCls = 'text-xl font-semibold leading-7 text-primary';
const descriptionCls = 'mt-1 text-sm leading-[22px] text-secondary';
const rowCls =
    'relative grid h-9.5 items-center gap-x-4 px-3 text-[13px] tracking-[0.14px] tabular-nums after:absolute after:inset-x-3 after:bottom-0 after:h-px after:bg-surface @max-5xl:gap-x-3';

const focusOnMount = (form: HTMLFormElement | null) => {
    if (form) focusField(firstEmptyField(form));
};

interface FirstEntryProps {
    title: string;
    description: string;
    /** Grid columns of the preview. The second column is hidden in a small window. */
    columns: string;
    /** Name, one text column, then numbers. */
    head: string[];
    example: string[];
    /** The row as typed so far; null while nothing is typed. */
    draft: string[] | null;
    /** What the typed values work out to. */
    details?: ReactNode;
    submitLabel: string;
    saving: boolean;
    onSubmit: () => void;
    actions?: ReactNode;
    testId?: string;
    children: ReactNode;
}

/** An empty list as its own first form, next to the row it is about to add. */
export const FirstEntry = ({
    title,
    description,
    columns,
    head,
    example,
    draft,
    details,
    submitLabel,
    saving,
    onSubmit,
    actions,
    testId,
    children,
}: FirstEntryProps) => {
    const { t } = useTranslation();
    const cells = (row: string[], nameCls?: string) =>
        row.map((text, i) => (
            <div
                key={head[i]}
                title={text}
                className={cn('truncate', i === 0 && nameCls, i === 1 && '@max-5xl:hidden', i > 1 && 'text-right')}
            >
                {text}
            </div>
        ));

    return (
        // The side padding is room for the highlighted row; the text still lines up with the page title.
        <div className="@container -mx-3 min-h-0 flex-1 overflow-y-auto px-3">
            <div className="grid grid-cols-[minmax(0,480px)_minmax(0,1fr)] gap-16 pt-8 pb-6 @max-5xl:grid-cols-[minmax(0,420px)_minmax(0,1fr)] @max-5xl:gap-10 @max-5xl:pt-5">
                <form
                    ref={focusOnMount}
                    noValidate
                    data-testid={testId}
                    onSubmit={(event) => {
                        event.preventDefault();
                        if (!saving) onSubmit();
                    }}
                >
                    <h2 className={titleCls}>{title}</h2>
                    <p className={descriptionCls}>{description}</p>
                    <div className="mt-5 grid gap-4">{children}</div>
                    <div className="mt-5 flex items-center gap-2">
                        <Button type="submit" disabled={saving} data-testid={testId && `${testId}-submit`}>
                            {submitLabel}
                        </Button>
                        {actions}
                    </div>
                </form>

                <aside className="min-w-0">
                    <div className="mb-1 flex h-7 items-center text-[13px] font-medium text-secondary">
                        {t('inventory.entry.preview')}
                    </div>
                    <div className="-mx-3">
                        <div className={cn(rowCls, 'h-9 text-xs text-muted after:bg-border', columns)}>
                            {cells(head)}
                        </div>
                        {draft ? (
                            <div className={cn(rowCls, 'bg-surface-elevated text-primary', columns)}>
                                {cells(draft, 'font-semibold')}
                            </div>
                        ) : (
                            <div className={cn(rowCls, 'text-muted opacity-70', columns)}>{cells(example)}</div>
                        )}
                    </div>
                    {draft && details && <div className="mt-6 text-[13px] tabular-nums">{details}</div>}
                </aside>
            </div>
        </div>
    );
};

interface EntryBlockedProps {
    title: string;
    description: string;
    action: string;
    onAction: () => void;
}

/** Shown instead of the form when something else has to exist first. */
export const EntryBlocked = ({ title, description, action, onAction }: EntryBlockedProps) => (
    <div className="pt-8">
        <h2 className={titleCls}>{title}</h2>
        <p className={descriptionCls}>{description}</p>
        <Button className="mt-5" onClick={onAction}>
            {action}
        </Button>
    </div>
);
