import * as SwitchPrimitive from '@radix-ui/react-switch';
import { cn } from '@shared/lib/cn';
import type { ComponentProps } from 'react';

type SwitchProps = Omit<ComponentProps<typeof SwitchPrimitive.Root>, 'children'>;

/**
 * On/off toggle for a setting that applies at once. Renders `button[role=switch]` with aria-checked.
 * Inside a `<label>`, clicking the label text toggles it.
 */
export const Switch = ({ className, ...props }: SwitchProps) => (
    <SwitchPrimitive.Root
        className={cn(
            'relative inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-full border-none bg-primary/15 p-0 transition-colors data-[state=checked]:bg-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary disabled:cursor-not-allowed disabled:opacity-40',
            className,
        )}
        {...props}
    >
        <SwitchPrimitive.Thumb className="block h-4 w-4 translate-x-0.5 rounded-full bg-main-bg transition-transform data-[state=checked]:translate-x-4.5" />
    </SwitchPrimitive.Root>
);
