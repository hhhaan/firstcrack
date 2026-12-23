import { cn } from '@shared/lib/cn';
import { advanceFrom } from '@shared/lib/form-focus';
import { Check, ChevronDown } from 'lucide-react';
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { ComboboxPopover } from './ComboboxPopover';
import { inputCls } from './form-styles';

export type BeanComboboxOption = { id: string; name: string; group?: string };

type BeanComboboxProps = {
    id?: string;
    items: BeanComboboxOption[];
    selectedId: string;
    onSelect: (id: string) => void;
    /** Called when text does not match a selected inventory bean (also while typing). */
    onFreeText?: (name: string) => void;
    /** Called only when the typed value is committed (Enter/blur) — safe to persist from here. */
    onFreeTextCommit?: (name: string) => void;
    /** Initial display when no inventory bean is selected (e.g. a saved free-text label). */
    initialQuery?: string;
    placeholder?: string;
    disabled?: boolean;
    className?: string;
    emptyLabel?: string;
    compact?: boolean;
    variant?: 'default' | 'filled';
    /** aria-label for the dropdown chevron */
    listToggleLabel?: string;
    'data-testid'?: string;
};

/**
 * Inventory bean picker with free-text: type to filter, pick a row, or keep a custom name.
 * Exact name match commits as inventory id; otherwise onFreeText receives the label.
 */
export const BeanCombobox = ({
    id,
    items,
    selectedId,
    onSelect,
    onFreeText,
    onFreeTextCommit,
    initialQuery = '',
    placeholder = '',
    disabled = false,
    className = '',
    emptyLabel = '',
    compact = false,
    variant = 'default',
    listToggleLabel = 'Toggle list',
    'data-testid': testId,
}: BeanComboboxProps) => {
    const listId = useId();
    const rootRef = useRef<HTMLDivElement>(null);
    const inputRef = useRef<HTMLInputElement>(null);
    const selected = items.find((i) => i.id === selectedId);
    const [query, setQuery] = useState(selected?.name ?? initialQuery);
    const [open, setOpen] = useState(false);
    const previousSelection = useRef({ id: selectedId, name: selected?.name });

    // Refresh a selected label only if it still shows the previous label, preserving edits.
    useEffect(() => {
        const previous = previousSelection.current;
        const name = selected?.name;
        previousSelection.current = { id: selectedId, name: name ?? previous.name };
        if (selectedId === previous.id) {
            if (name != null) setQuery((current) => (current === (previous.name ?? initialQuery) ? name : current));
            return;
        }
        if (name != null) {
            setQuery(name);
            return;
        }
        if (selectedId) return;
        // Clearing the link must not erase free text the operator is typing: only drop a leftover bean name.
        const previousName = previous.name?.trim().toLowerCase();
        previousSelection.current = { id: selectedId, name: undefined };
        setQuery((current) => (previousName && current.trim().toLowerCase() !== previousName ? current : initialQuery));
    }, [selectedId, selected?.name, initialQuery]);

    const selectedName = selected?.name.trim().toLowerCase() ?? '';
    const matches = useMemo(() => {
        const q = query.trim().toLowerCase();
        if (!q || q === selectedName) return items;
        return items.filter((i) => i.name.toLowerCase().includes(q));
    }, [items, query, selectedName]);
    // No match still lists every bean so the operator can pick one, but Enter must commit the text.
    const filtered = matches.length > 0 ? matches : items;
    const groups = new Map<string | undefined, BeanComboboxOption[]>();
    for (const item of filtered) {
        const group = groups.get(item.group);
        if (group) group.push(item);
        else groups.set(item.group, [item]);
    }

    const pick = (item: BeanComboboxOption) => {
        onSelect(item.id);
        setQuery(item.name);
        setOpen(false);
    };

    const commitFreeOrMatch = (raw: string) => {
        const trimmed = raw.trim();
        if (!trimmed) {
            onSelect('');
            onFreeText?.('');
            onFreeTextCommit?.('');
            setQuery('');
            return;
        }
        const exact =
            selected?.name.trim().toLowerCase() === trimmed.toLowerCase()
                ? selected
                : items.find((i) => i.name.toLowerCase() === trimmed.toLowerCase());
        if (exact) {
            onSelect(exact.id);
            setQuery(exact.name);
            return;
        }
        onSelect('');
        onFreeText?.(trimmed);
        onFreeTextCommit?.(trimmed);
        setQuery(trimmed);
    };

    const inputClass = compact
        ? `${inputCls} appearance-none text-[13px] py-2 pr-8 ${disabled ? 'opacity-60 cursor-not-allowed' : ''}`
        : `${inputCls} pr-9 ${disabled ? 'opacity-60 cursor-not-allowed' : ''}`;

    return (
        <div ref={rootRef} className={`relative min-w-0 ${className}`} data-bean-combobox="" data-testid={testId}>
            <ComboboxPopover
                open={open && !disabled}
                onOpenChange={setOpen}
                anchorClassName="relative"
                anchor={
                    <>
                        <input
                            ref={inputRef}
                            id={id}
                            type="text"
                            role="combobox"
                            aria-expanded={open}
                            aria-controls={listId}
                            aria-autocomplete="list"
                            disabled={disabled}
                            className={cn(
                                inputClass,
                                variant === 'filled' &&
                                    'min-h-10 rounded-lg border-none bg-surface px-6 py-2.5 pr-12 text-[13px] shadow-none focus-visible:ring-2 focus-visible:ring-strong-border/40',
                            )}
                            placeholder={placeholder}
                            value={query}
                            maxLength={120}
                            autoComplete="off"
                            onFocus={() => !disabled && setOpen(true)}
                            onChange={(e) => {
                                const next = e.target.value;
                                setQuery(next);
                                setOpen(true);
                                if (selected && next.toLowerCase() !== selected.name.toLowerCase()) onSelect('');
                                if (!items.some((i) => i.name.toLowerCase() === next.toLowerCase())) onFreeText?.(next);
                            }}
                            onKeyDown={(e) => {
                                if (e.key === 'Enter') {
                                    // 한글 조합 확정 Enter는 선택/커밋으로 소비하지 않는다 (#317)
                                    if (e.nativeEvent.isComposing) return;
                                    e.preventDefault();
                                    if (matches.length === 1) {
                                        pick(matches[0]);
                                        advanceFrom(inputRef.current);
                                    } else {
                                        commitFreeOrMatch(query);
                                        setOpen(false);
                                    }
                                }
                            }}
                            onBlur={() => {
                                // Options keep focus in the input (mousedown preventDefault), so leaving the field commits.
                                window.setTimeout(() => {
                                    if (!rootRef.current?.contains(document.activeElement)) {
                                        commitFreeOrMatch(query);
                                        setOpen(false);
                                    }
                                }, 120);
                            }}
                        />
                        <button
                            type="button"
                            tabIndex={-1}
                            disabled={disabled}
                            aria-label={listToggleLabel}
                            className={cn(
                                'absolute right-2 top-1/2 -translate-y-1/2 p-0.5 border-none bg-transparent text-muted cursor-pointer disabled:cursor-not-allowed',
                                variant === 'filled' && 'right-4 p-2',
                            )}
                            onMouseDown={(e) => {
                                e.preventDefault();
                                if (disabled) return;
                                // Keep focus in the input so Escape and arrow keys reach the open list.
                                inputRef.current?.focus();
                                setOpen(!open);
                            }}
                        >
                            <ChevronDown
                                size={variant === 'filled' ? 11 : compact ? 14 : 16}
                                strokeWidth={variant === 'filled' ? 2.5 : 2}
                                className={`transition-transform ${open ? 'rotate-180' : ''}`}
                            />
                        </button>
                    </>
                }
            >
                <div id={listId} role="listbox">
                    <div className="max-h-[200px] overflow-y-auto py-1">
                        {filtered.length === 0 ? (
                            <div className="px-4 py-3 text-[13px] text-muted text-center">
                                {emptyLabel || (query.trim() ? query.trim() : '—')}
                            </div>
                        ) : (
                            [...groups].map(([group, options]) => (
                                <div key={group ?? ''} role="group" aria-label={group}>
                                    {group && (
                                        <div className="px-4 pt-2 pb-1 text-[11px] font-medium text-muted">{group}</div>
                                    )}
                                    {options.map((item) => (
                                        <button
                                            key={item.id}
                                            type="button"
                                            role="option"
                                            aria-selected={item.id === selectedId}
                                            className={`w-full flex items-center justify-between px-4 py-2.5 text-left text-[13px] hover:bg-surface cursor-pointer border-none bg-transparent transition-colors ${group ? 'pl-7' : ''}`}
                                            onMouseDown={(e) => {
                                                e.preventDefault();
                                                pick(item);
                                                advanceFrom(inputRef.current);
                                            }}
                                        >
                                            <span className="text-primary truncate">{item.name}</span>
                                            {item.id === selectedId && (
                                                <Check
                                                    size={13}
                                                    className="text-primary shrink-0 ml-2"
                                                    strokeWidth={2.5}
                                                />
                                            )}
                                        </button>
                                    ))}
                                </div>
                            ))
                        )}
                    </div>
                </div>
            </ComboboxPopover>
        </div>
    );
};
