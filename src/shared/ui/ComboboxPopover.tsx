import { cn } from '@shared/lib/cn';
import { type ReactNode, useRef } from 'react';
import { Popover, PopoverAnchor, PopoverContent } from './popover/Popover';

interface ComboboxPopoverProps {
    open: boolean;
    onOpenChange: (open: boolean) => void;
    /** The field the list hangs from (trigger button or search input). The list matches its width. */
    anchor: ReactNode;
    anchorClassName?: string;
    /** Extra panel classes (height, overflow). The look comes from PopoverContent. */
    className?: string;
    /** Let Radix focus the first field in the list (a search box inside it). Off: focus stays in the anchor. */
    focusList?: boolean;
    children: ReactNode;
}

/**
 * List panel for a combobox (our own list, Radix positioning). Radix owns outside click, Escape,
 * the portal and flipping above the field near the window edge. Keyboard selection stays with the caller.
 */
export const ComboboxPopover = ({
    open,
    onOpenChange,
    anchor,
    anchorClassName,
    className,
    focusList = false,
    children,
}: ComboboxPopoverProps) => {
    const anchorRef = useRef<HTMLDivElement>(null);
    return (
        <Popover open={open} onOpenChange={onOpenChange}>
            <PopoverAnchor ref={anchorRef} className={anchorClassName}>
                {anchor}
            </PopoverAnchor>
            <PopoverContent
                className={cn('w-(--radix-popover-trigger-width) overflow-hidden', className)}
                onOpenAutoFocus={(event) => {
                    if (!focusList) event.preventDefault();
                }}
                // The anchor toggles the list itself; a press on it is not an outside click.
                onInteractOutside={(event) => {
                    if (event.target instanceof Node && anchorRef.current?.contains(event.target)) {
                        event.preventDefault();
                    }
                }}
                onCloseAutoFocus={(event) => event.preventDefault()}
            >
                {children}
            </PopoverContent>
        </Popover>
    );
};
