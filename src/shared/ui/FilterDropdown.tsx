import { type ReactNode, useState } from 'react';
import { FilterMenu, FilterMenuItem, filterMenuListCls } from './FilterMenu';

interface FilterDropdownProps {
    label: string;
    value: string;
    options: string[];
    onSelect: (v: string) => void;
    /** Maps an option value to display text. Omit when the value is already user-facing. */
    optionLabel?: (v: string) => string;
}

export const FilterDropdown = ({
    label,
    value,
    options,
    onSelect,
    optionLabel = (v) => v,
}: FilterDropdownProps): ReactNode => {
    const [open, setOpen] = useState(false);
    const isActive = value !== 'all';

    const select = (next: string) => {
        onSelect(next);
        setOpen(false);
    };

    return (
        <FilterMenu
            open={open}
            onOpenChange={setOpen}
            active={isActive}
            label={isActive ? optionLabel(value) : label}
            onClear={() => select('all')}
            triggerClassName="max-w-40"
        >
            <div className={`${filterMenuListCls} w-max min-w-36 max-w-48`}>
                <FilterMenuItem selected={value === 'all'} onClick={() => select('all')}>
                    {label}
                </FilterMenuItem>
                {options.map((opt) => (
                    <FilterMenuItem key={opt} selected={value === opt} onClick={() => select(opt)}>
                        {optionLabel(opt)}
                    </FilterMenuItem>
                ))}
            </div>
        </FilterMenu>
    );
};
