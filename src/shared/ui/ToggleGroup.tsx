import * as ToggleGroupPrimitive from '@radix-ui/react-toggle-group';
import type { ComponentProps } from 'react';

type ToggleGroupProps<T extends string> = Omit<
    ComponentProps<typeof ToggleGroupPrimitive.Root>,
    'type' | 'value' | 'defaultValue' | 'onValueChange'
> & {
    value: T;
    onValueChange: (value: T) => void;
};

export const ToggleGroup = <T extends string>({ value, onValueChange, ...props }: ToggleGroupProps<T>) => (
    <ToggleGroupPrimitive.Root
        type="single"
        value={value}
        // Radix reports '' when the selected item is pressed again.
        onValueChange={(next) => next && onValueChange(next as T)}
        {...props}
    />
);

/** Style the selected item with `data-[state=on]:`. */
export const ToggleGroupItem = ToggleGroupPrimitive.Item;
