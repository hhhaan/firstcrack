import { sanitizeDecimal } from '@shared/lib/format';
import { type InputHTMLAttributes, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { formatAmount, moneyDecimals, parseMoneyInput } from '../lib/format';

type MoneyInputProps = Omit<InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange' | 'type' | 'inputMode'> & {
    /** null shows an empty field. */
    value: number | null;
    /** null when the field is cleared. */
    onChange: (value: number | null) => void;
};

/**
 * Money field. Whole-unit currencies (₩, ¥) reformat on every keystroke as before;
 * currencies with cents keep the typed text ("8.") until blur, like PctInput.
 */
export const MoneyInput = ({ value, onChange, onBlur, ...rest }: MoneyInputProps) => {
    const { i18n } = useTranslation();
    const lang = i18n.language;
    const hasCents = moneyDecimals(lang) > 0;
    // null = show the stored value; a string = what the user is typing.
    const [draft, setDraft] = useState<string | null>(null);

    return (
        <input
            {...rest}
            type="text"
            inputMode={hasCents ? 'decimal' : 'numeric'}
            value={draft ?? (value == null ? '' : formatAmount(value, lang))}
            onChange={(e) => {
                const next = hasCents ? sanitizeDecimal(e.target.value) : e.target.value;
                if (hasCents) setDraft(next);
                onChange(next === '' ? null : parseMoneyInput(next, lang));
            }}
            onBlur={(e) => {
                setDraft(null);
                onBlur?.(e);
            }}
        />
    );
};
