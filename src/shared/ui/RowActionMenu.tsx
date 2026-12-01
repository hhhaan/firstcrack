import { cn } from '@shared/lib/cn';
import { MoreHorizontal } from 'lucide-react';
import { type ReactNode, useState } from 'react';
import { IconButton } from './IconButton';
import { Popover, PopoverContent, PopoverTrigger } from './popover/Popover';

export interface RowAction {
    label: ReactNode;
    icon?: ReactNode;
    onSelect: () => void;
    /** `danger` reads red: cancel and delete. */
    tone?: 'default' | 'danger';
    disabled?: boolean;
}

interface RowActionMenuProps {
    /** Accessible name for the trigger. */
    label: string;
    actions: RowAction[];
}

/** The `⋯` button at the end of a table row with the row's secondary actions. Renders nothing without actions. */
export const RowActionMenu = ({ label, actions }: RowActionMenuProps): ReactNode => {
    const [open, setOpen] = useState(false);
    if (actions.length === 0) return null;

    return (
        <Popover open={open} onOpenChange={setOpen}>
            <PopoverTrigger asChild>
                <IconButton size="sm" aria-label={label}>
                    <MoreHorizontal size={16} strokeWidth={1.75} />
                </IconButton>
            </PopoverTrigger>
            <PopoverContent align="end" className="flex min-w-36 flex-col gap-0.5 rounded-lg p-1.5">
                {actions.map((action, i) => (
                    <button
                        key={i}
                        type="button"
                        disabled={action.disabled}
                        onClick={() => {
                            setOpen(false);
                            action.onSelect();
                        }}
                        className={cn(
                            'flex w-full cursor-pointer items-center gap-2 rounded-md border-none bg-transparent px-2.5 py-1.5 text-left text-[13px] tracking-[0.14px] transition hover:bg-surface disabled:cursor-not-allowed disabled:opacity-50',
                            action.tone === 'danger'
                                ? 'text-danger hover:bg-danger-bg'
                                : 'text-secondary hover:text-primary',
                        )}
                    >
                        {action.icon}
                        {action.label}
                    </button>
                ))}
            </PopoverContent>
        </Popover>
    );
};
