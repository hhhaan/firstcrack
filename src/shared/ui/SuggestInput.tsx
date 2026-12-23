import { cn } from '@shared/lib/cn';
import { foldText } from '@shared/lib/fold-text';
import { advanceFrom } from '@shared/lib/form-focus';
import { type ComponentProps, useId, useRef, useState } from 'react';
import { ComboboxPopover } from './ComboboxPopover';
import { inputCls } from './form-styles';

export type SuggestOption = {
    value: string;
    label: string;
    /** Quiet text at the right edge, such as the stock left. */
    hint?: string;
    danger?: boolean;
};

interface SuggestInputProps extends Omit<ComponentProps<'input'>, 'value' | 'onChange' | 'ref'> {
    text: string;
    onTextChange: (text: string) => void;
    options: SuggestOption[];
    onPick: (option: SuggestOption) => void;
    /** Shown instead of the list when nothing matches. Without it the list just closes. */
    emptyText?: string;
    /** Enter takes the first match. Off: Enter submits the form with the typed text. */
    pickFirst?: boolean;
}

/** Text field that offers matching values under it. Arrow keys and Enter or a press pick one; typing is always allowed. */
export const SuggestInput = ({
    text,
    onTextChange,
    options,
    onPick,
    emptyText,
    pickFirst = false,
    className,
    onFocus,
    onBlur,
    ...props
}: SuggestInputProps) => {
    const listId = useId();
    const inputRef = useRef<HTMLInputElement>(null);
    const [open, setOpen] = useState(false);
    const [active, setActive] = useState(-1);

    const query = foldText(text.trim());
    // A finished value lists everything again, so another one can be picked.
    const complete = options.some((option) => option.label === text);
    const matches = complete ? options : options.filter((option) => foldText(option.label).includes(query));
    const listOpen = open && (matches.length > 0 || emptyText !== undefined);

    const show = (next: boolean) => {
        setOpen(next);
        setActive(-1);
    };
    const pick = (option: SuggestOption) => {
        show(false);
        onPick(option);
        advanceFrom(inputRef.current);
    };

    return (
        <ComboboxPopover
            open={listOpen}
            onOpenChange={show}
            anchor={
                <input
                    {...props}
                    ref={inputRef}
                    role="combobox"
                    aria-expanded={listOpen}
                    aria-controls={listId}
                    aria-autocomplete="list"
                    aria-activedescendant={active >= 0 ? `${listId}-${active}` : undefined}
                    autoComplete="off"
                    className={cn(inputCls, className)}
                    value={text}
                    onFocus={(event) => {
                        show(true);
                        onFocus?.(event);
                    }}
                    onBlur={(event) => {
                        show(false);
                        onBlur?.(event);
                    }}
                    onChange={(event) => {
                        show(true);
                        onTextChange(event.target.value);
                    }}
                    onKeyDown={(event) => {
                        // Enter that commits a Hangul or kana composition is not a pick.
                        if (event.nativeEvent.isComposing) return;
                        if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
                            event.preventDefault();
                            if (!listOpen) return show(true);
                            if (matches.length === 0) return;
                            const step = event.key === 'ArrowDown' ? 1 : -1;
                            const next = active < 0 && step < 0 ? matches.length - 1 : active + step;
                            const index = (next + matches.length) % matches.length;
                            setActive(index);
                            document.getElementById(`${listId}-${index}`)?.scrollIntoView({ block: 'nearest' });
                            return;
                        }
                        const option = matches[active >= 0 ? active : pickFirst ? 0 : -1];
                        if (event.key === 'Enter' && listOpen && option) {
                            event.preventDefault();
                            pick(option);
                        }
                    }}
                />
            }
        >
            <div id={listId} role="listbox" className="max-h-54 overflow-y-auto p-1.5 text-[13px]">
                {matches.map((option, i) => (
                    <div
                        key={option.value}
                        id={`${listId}-${i}`}
                        role="option"
                        tabIndex={-1}
                        aria-selected={option.label === text}
                        data-value={option.value}
                        data-active={i === active}
                        // Keeps focus in the field, so the blur above does not close the list first.
                        onMouseDown={(event) => {
                            event.preventDefault();
                            pick(option);
                        }}
                        className="flex cursor-pointer items-center justify-between gap-3 rounded-md px-2.5 py-1.5 text-primary hover:bg-surface aria-selected:font-semibold data-[active=true]:bg-surface"
                    >
                        <span className="truncate">{option.label}</span>
                        {option.hint && (
                            <span
                                className={cn(
                                    'shrink-0 text-xs font-normal tabular-nums',
                                    option.danger ? 'text-danger' : 'text-muted',
                                )}
                            >
                                {option.hint}
                            </span>
                        )}
                    </div>
                ))}
                {matches.length === 0 && <div className="px-2.5 py-1.5 text-muted">{emptyText}</div>}
            </div>
        </ComboboxPopover>
    );
};
