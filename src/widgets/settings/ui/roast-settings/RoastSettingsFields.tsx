import type { RoastSettings } from '@features/active-roast';
import { updateRoastSettings, useRoastSettings } from '@features/active-roast';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { NumericFormat } from 'react-number-format';
import { SettingsCheckRow } from '../SettingsOptionRow';

type BooleanSettingKey = {
    [Key in keyof RoastSettings]: RoastSettings[Key] extends boolean ? Key : never;
}[keyof RoastSettings];

export type RoastCheckOption = {
    key: BooleanSettingKey;
    labelKey: string;
    descKey?: string;
};
export const RoastCheckRows = ({ options }: { options: readonly RoastCheckOption[] }) => {
    const { t } = useTranslation();
    const roastSettings = useRoastSettings();
    return options.map(({ key, labelKey, descKey }) => (
        <SettingsCheckRow
            key={key}
            type="checkbox"
            checked={roastSettings[key]}
            label={t(labelKey)}
            description={descKey ? t(descKey) : undefined}
            onChange={() => updateRoastSettings({ [key]: !roastSettings[key] })}
        />
    ));
};
const numberInputWrapCls =
    'flex items-center gap-1.5 px-2.5 py-1.5 rounded-md border border-border bg-main-bg focus-within:border-focus focus-within:ring-3 focus-within:ring-focus-ring';

export const NumberInput = ({
    id,
    value,
    onChange,
    min,
    max,
    suffix,
    ariaLabel,
    integer = false,
    commitOnBlur = false,
    step = 1,
    disabled = false,
}: {
    id?: string;
    value: number;
    onChange: (v: number) => void;
    min?: number;
    max?: number;
    suffix?: string;
    ariaLabel?: string;
    integer?: boolean;
    commitOnBlur?: boolean;
    step?: number;
    disabled?: boolean;
}) => {
    // null = show the stored value; a string = what the user is typing.
    const [draft, setDraft] = useState<string | null>(null);

    const clamp = (n: number) => {
        if (min !== undefined && n < min) return min;
        if (max !== undefined && n > max) return max;
        return n;
    };

    return (
        <div className={`${numberInputWrapCls}${disabled ? ' opacity-40' : ''}`}>
            <NumericFormat
                id={id}
                aria-label={ariaLabel}
                value={draft ?? String(value)}
                valueIsNumericString
                allowNegative
                decimalScale={integer && Number.isInteger(value) ? 0 : undefined}
                disabled={disabled}
                onValueChange={(values, { source }) => {
                    // NumericFormat also reports `value` prop changes; only typing starts a draft.
                    if (disabled || source !== 'event') return;
                    setDraft(values.value);
                    if (commitOnBlur || integer || values.floatValue === undefined) return;
                    onChange(clamp(values.floatValue));
                }}
                onKeyDown={(event) => {
                    if (event.key === 'Enter' && (integer || commitOnBlur)) event.currentTarget.blur();
                }}
                onBlur={(event) => {
                    if (disabled) return;
                    const typed = event.currentTarget.value;
                    setDraft(null);
                    if (commitOnBlur || integer) {
                        const parsed = Number(typed);
                        if (typed === '' || !Number.isFinite(parsed) || parsed === value) return;
                        const next = clamp(integer ? Math.round(parsed / step) * step : parsed);
                        if (next !== value) onChange(next);
                        return;
                    }
                    if (typed === '') onChange(min ?? 0);
                }}
                className="w-14 bg-transparent text-[13px] font-medium text-primary text-right outline-none [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none"
            />
            {suffix && <span className="text-xs text-muted">{suffix}</span>}
        </div>
    );
};
