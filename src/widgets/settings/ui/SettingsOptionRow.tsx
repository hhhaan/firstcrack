import { cn } from '@shared/lib/cn';
import { Switch } from '@shared/ui/Switch';
import type { InputHTMLAttributes, ReactNode } from 'react';

const rowBase = 'flex min-w-0 gap-4 border-b border-border-subtle py-4 first:pt-0 last:border-b-0 last:pb-0';
const checkboxCls =
    'h-4 w-4 shrink-0 accent-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary disabled:cursor-not-allowed disabled:opacity-40';
const labelCls = 'text-sm text-primary';
const descCls = 'mt-0.5 text-xs leading-relaxed text-muted';

type SettingsOptionRowProps = {
    children: ReactNode;
    className?: string;
    /** `label` for clickable checkbox/radio rows */
    as?: 'div' | 'label';
    interactive?: boolean;
    /** trailing control layout */
    justify?: 'start' | 'between';
    align?: 'center' | 'start';
    /** muted fill (info rows) */
    tone?: 'default' | 'muted';
};

export function SettingsOptionRow({
    children,
    className = '',
    as = 'div',
    interactive = false,
    justify = 'start',
    align = 'center',
    tone = 'default',
}: SettingsOptionRowProps) {
    const Comp = as;
    const toneCls = tone === 'muted' ? 'text-muted' : '';
    const alignCls = align === 'start' ? 'items-start' : 'items-center';
    const layout = justify === 'between' ? `flex-col @[480px]:flex-row @[480px]:justify-between ${alignCls}` : alignCls;

    return (
        <Comp className={`${rowBase} ${toneCls} ${layout} ${interactive ? 'cursor-pointer' : ''} ${className}`.trim()}>
            {children}
        </Comp>
    );
}

type SettingsCheckRowProps = {
    type?: 'switch' | 'checkbox' | 'radio';
    checked: boolean;
    onChange: () => void;
    label: string;
    /** Accessible name when the visible label alone is ambiguous (e.g. "Enable" under a section title). */
    ariaLabel?: string;
    description?: string;
    name?: string;
    /** Right-aligned decoration (lock icon, plan badge, …) */
    trailing?: ReactNode;
    /** Sits in a horizontal row of options, as radios do. */
    inline?: boolean;
    className?: string;
} & Pick<InputHTMLAttributes<HTMLInputElement>, 'disabled'>;

/** Switches for preferences; native checkboxes and radios for selection. */
export function SettingsCheckRow({
    type = 'switch',
    checked,
    onChange,
    label,
    ariaLabel,
    description,
    name,
    disabled,
    trailing,
    inline = type === 'radio',
    className,
}: SettingsCheckRowProps) {
    return (
        <SettingsOptionRow as="label" interactive className={cn(inline && 'border-b-0 py-0!', className)}>
            {description ? (
                <div className="min-w-0 flex-1">
                    <div className={labelCls}>{label}</div>
                    <div className={descCls}>{description}</div>
                </div>
            ) : (
                <span className={`${labelCls} min-w-0 flex-1`}>{label}</span>
            )}
            {trailing ? <span className="ml-auto flex items-center gap-1.5 shrink-0">{trailing}</span> : null}
            {type === 'switch' ? (
                <Switch
                    checked={checked}
                    disabled={disabled}
                    name={name}
                    aria-label={ariaLabel}
                    onCheckedChange={() => onChange()}
                />
            ) : (
                <input
                    type={type}
                    name={name}
                    checked={checked}
                    disabled={disabled}
                    aria-label={ariaLabel}
                    onChange={onChange}
                    className={`${checkboxCls} order-first`}
                />
            )}
        </SettingsOptionRow>
    );
}

export const settingsOptionLabelCls = labelCls;
export const settingsOptionDescCls = descCls;
