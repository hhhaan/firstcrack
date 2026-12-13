import { sanitizeDecimal } from '@shared/lib/format';
import { type InputHTMLAttributes, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { formatPctValue, parsePctInput } from '../lib/format';

type PctInputProps = Omit<InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange' | 'type' | 'inputMode'> & {
    value: number;
    onChange: (value: number) => void;
};

/** Percent field that keeps the typed text ("82.") until blur, so a decimal point is not dropped mid-typing. */
export const PctInput = ({ value, onChange, onBlur, ...rest }: PctInputProps) => {
    const { i18n } = useTranslation();
    const lang = i18n.language;
    // null = show the stored value; a string = what the user is typing.
    const [draft, setDraft] = useState<string | null>(null);

    return (
        <input
            {...rest}
            type="text"
            inputMode="decimal"
            value={draft ?? formatPctValue(value, lang)}
            onChange={(e) => {
                const next = sanitizeDecimal(e.target.value);
                setDraft(next);
                onChange(parsePctInput(next, lang));
            }}
            onBlur={(e) => {
                setDraft(null);
                onBlur?.(e);
            }}
        />
    );
};
