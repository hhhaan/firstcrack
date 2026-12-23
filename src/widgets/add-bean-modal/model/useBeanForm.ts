import { zodResolver } from '@hookform/resolvers/zod';
import { currencySymbol, formatAmount, sanitizeDecimal } from '@shared/lib/format';
import type { Bean } from '@shared/types/database.types';
import { useMemo, useRef } from 'react';
import { useForm } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { type BeanTraits, nameFromTraits, recognizeBean } from '../lib/recognize-bean';
import { type BeanForm, beanFormValues, buildBeanFormSchema } from '../lib/schema';

export const TRAITS = ['origin', 'region', 'process', 'variety'] as const;

/** Values and rules of the bean form. null = a new bean. */
export const useBeanForm = (bean: Bean | null) => {
    const { t, i18n } = useTranslation();
    const schema = useMemo(() => buildBeanFormSchema(t), [t]);
    const { register, handleSubmit, setValue, getValues, watch, setFocus, formState } = useForm<BeanForm>({
        resolver: zodResolver(schema),
        defaultValues: beanFormValues(bean),
    });
    // Fields the user set by hand; the name never overwrites them.
    const ownTraits = useRef(new Set<keyof BeanTraits>(bean ? TRAITS : []));
    const nameTyped = useRef(bean != null);

    const values = watch();
    const currency = currencySymbol(i18n.language);
    const total = Number.parseFloat(values.stock) * Number.parseFloat(sanitizeDecimal(values.costPerKg));

    const fillFromName = (name: string) => {
        nameTyped.current = name !== '';
        const found = recognizeBean(name);
        for (const trait of TRAITS) if (!ownTraits.current.has(trait)) setValue(trait, found[trait]);
    };

    const setTrait = (trait: keyof BeanTraits, value: string) => {
        const changed = value !== getValues(trait);
        ownTraits.current.add(trait);
        setValue(trait, value);
        // Regions and varieties belong to the old country.
        if (trait === 'origin' && changed && !bean) {
            setValue('region', '');
            setValue('variety', '');
        }
        if (!nameTyped.current) {
            const name = nameFromTraits(getValues());
            setValue('name', name, { shouldValidate: formState.isSubmitted && name !== '' });
        }
    };

    return {
        bean,
        values,
        errors: formState.errors,
        currency,
        /** What the purchase cost, or null until both numbers are in. */
        totalText:
            !bean && total > 0
                ? t('addBeanModal.form.total', { amount: `${currency}${formatAmount(total, i18n.language)}` })
                : null,
        register,
        handleSubmit,
        setValue,
        setFocus,
        fillFromName,
        setTrait,
    };
};

export type BeanFormState = ReturnType<typeof useBeanForm>;
