import { cn } from '@shared/lib/cn';
import { X } from 'lucide-react';
import { Fragment, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { IconButton } from './IconButton';

interface InspectorLayoutProps {
    children: ReactNode;
    /** Side panel for the selected row. Without it the list takes the full width. */
    panel?: ReactNode;
    onClose: () => void;
}

/** List with a details panel that opens beside it. Escape closes the panel; each side scrolls on its own. */
export const InspectorLayout = ({ children, panel, onClose }: InspectorLayoutProps) => (
    <div
        // Focusable so Escape still arrives here after a press on plain text.
        tabIndex={-1}
        onKeyDown={(event) => {
            if (event.key !== 'Escape' || event.defaultPrevented || !panel) return;
            event.stopPropagation();
            onClose();
        }}
        className={cn(
            'grid min-h-0 flex-1 grid-rows-[minmax(0,1fr)] outline-none',
            panel ? 'grid-cols-[minmax(0,1fr)_300px] gap-8' : 'grid-cols-[minmax(0,1fr)]',
        )}
    >
        <div className={cn('-ml-3 flex min-h-0 flex-col', !panel && '-mr-3')}>{children}</div>
        {panel && <aside className="min-h-0 overflow-y-auto pt-4 pb-6 text-[13px] leading-5">{panel}</aside>}
    </div>
);

interface InspectorHeaderProps {
    title: string;
    /** The `⋯` menu. */
    actions?: ReactNode;
    onClose: () => void;
}

export const InspectorHeader = ({ title, actions, onClose }: InspectorHeaderProps) => {
    const { t } = useTranslation();
    return (
        <div className="flex items-start gap-1">
            <h2 className="min-w-0 flex-1 wrap-break-word pt-0.5 text-base font-semibold leading-6 text-primary">
                {title}
            </h2>
            {actions}
            <IconButton size="sm" aria-label={t('common.close')} onClick={onClose}>
                <X size={16} strokeWidth={1.75} />
            </IconButton>
        </div>
    );
};

export const InspectorSection = ({ title, children }: { title: string; children: ReactNode }) => (
    <section className="mt-6 border-t border-surface pt-4">
        <h3 className="mb-2 text-xs font-medium text-muted">{title}</h3>
        {children}
    </section>
);

export type InspectorFact = { label: string; value: ReactNode; danger?: boolean };

/** Label and value pairs. A fact with a falsy value is left out. */
export const InspectorFacts = ({ facts }: { facts: InspectorFact[] }) => {
    const shown = facts.filter((fact) => Boolean(fact.value));
    if (shown.length === 0) return null;
    return (
        <dl className="m-0 grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-2 tabular-nums">
            {shown.map(({ label, value, danger }) => (
                <Fragment key={label}>
                    <dt className="text-muted">{label}</dt>
                    <dd className={cn('m-0 wrap-break-word text-right', danger ? 'text-danger' : 'text-primary')}>
                        {value}
                    </dd>
                </Fragment>
            ))}
        </dl>
    );
};
