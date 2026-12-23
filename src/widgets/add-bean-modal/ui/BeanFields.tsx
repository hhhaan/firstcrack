import {
    COMMON_ORIGINS,
    COMMON_PROCESSES,
    REGIONS_BY_ORIGIN,
    VARIETIES_BY_ORIGIN,
} from '@entities/bean/lib/coffee-origins';
import { cn } from '@shared/lib/cn';
import { EMPTY_ARRAY } from '@shared/lib/empty';
import { groupDecimal, sanitizeDecimal } from '@shared/lib/format';
import { DateField } from '@shared/ui/DateField';
import { compactLabelCls, inputCls } from '@shared/ui/form-styles';
import { LinkButton } from '@shared/ui/LinkButton';
import { SuggestInput } from '@shared/ui/SuggestInput';
import { UnitInput } from '@shared/ui/UnitInput';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ALL_VARIETIES, type BeanTraits } from '../lib/recognize-bean';
import { type BeanFormState, TRAITS } from '../model/useBeanForm';

const traitChoices = (trait: keyof BeanTraits, origin: string): readonly string[] =>
    ({
        origin: COMMON_ORIGINS,
        region: REGIONS_BY_ORIGIN[origin] ?? EMPTY_ARRAY,
        process: COMMON_PROCESSES,
        variety: VARIETIES_BY_ORIGIN[origin] ?? ALL_VARIETIES,
    })[trait];

/** The bean form without its frame: the modal and the empty inventory both show it. */
export const BeanFields = ({ form, hint = true }: { form: BeanFormState; hint?: boolean }) => {
    const { t } = useTranslation();
    const { bean, values, errors, currency, register, setValue, setFocus, fillFromName, setTrait } = form;
    const [today] = useState(() => new Date());
    const [showMore, setShowMore] = useState(bean != null);

    const label = (id: string, text: string) => (
        <label htmlFor={`bean-${id}`} className={compactLabelCls}>
            {text}
        </label>
    );
    const textField = (name: 'farm' | 'vendor' | 'tastingNotes') => (
        <div>
            {label(name, t(`addBeanModal.form.${name}`))}
            <input
                id={`bean-${name}`}
                data-testid={`bean-form-${name}`}
                autoComplete="off"
                className={inputCls}
                {...register(name)}
            />
        </div>
    );

    return (
        <>
            <div>
                {label('name', t('addBeanModal.form.name'))}
                <input
                    id="bean-name"
                    data-testid="bean-form-name"
                    data-autofocus
                    aria-invalid={Boolean(errors.name)}
                    autoComplete="off"
                    className={inputCls}
                    placeholder={t('addBeanModal.form.namePlaceholder')}
                    {...register('name', { onChange: (event) => fillFromName(event.target.value) })}
                />
                {errors.name ? (
                    <p className="mt-1 text-xs text-danger">{errors.name.message}</p>
                ) : (
                    hint && !bean && <p className="mt-1 text-xs text-muted">{t('addBeanModal.form.nameHint')}</p>
                )}
            </div>

            <div className={cn('grid gap-3', bean ? 'grid-cols-2' : 'grid-cols-3')}>
                {!bean && (
                    <div>
                        {label('stock', t('addBeanModal.form.stock'))}
                        <UnitInput
                            id="bean-stock"
                            data-testid="bean-form-stock"
                            unit="kg"
                            inputMode="decimal"
                            autoComplete="off"
                            placeholder="0"
                            className={cn(inputCls, 'pr-9')}
                            value={values.stock}
                            onChange={(event) => setValue('stock', sanitizeDecimal(event.target.value))}
                        />
                    </div>
                )}
                <div>
                    {label('cost', t('addBeanModal.form.cost'))}
                    <UnitInput
                        id="bean-cost"
                        unit={currency}
                        inputMode="decimal"
                        autoComplete="off"
                        placeholder={t('common.optional')}
                        className={cn(inputCls, 'pr-9')}
                        value={values.costPerKg}
                        onChange={(event) => setValue('costPerKg', groupDecimal(event.target.value))}
                    />
                </div>
                {!bean && (
                    <div>
                        {label('date', t('addBeanModal.form.purchasedOn'))}
                        <DateField
                            id="bean-date"
                            value={values.purchasedOn}
                            onChange={(day) => setValue('purchasedOn', day)}
                            max={today}
                        />
                    </div>
                )}
            </div>

            <div className="grid grid-cols-2 gap-3 border-t border-surface pt-4">
                {TRAITS.map((trait) => (
                    <div key={trait}>
                        {label(trait, t(`addBeanModal.form.${trait}`))}
                        <SuggestInput
                            id={`bean-${trait}`}
                            maxLength={100}
                            text={values[trait]}
                            onTextChange={(text) => setTrait(trait, text)}
                            options={traitChoices(trait, values.origin).map((value) => ({
                                value,
                                label: value,
                            }))}
                            onPick={(option) => setTrait(trait, option.value)}
                        />
                    </div>
                ))}
            </div>

            {showMore ? (
                <div className="grid grid-cols-2 gap-3">
                    {textField('farm')}
                    <div>
                        {label('altitude', t('addBeanModal.form.altitude'))}
                        <UnitInput
                            id="bean-altitude"
                            unit="masl"
                            inputMode="numeric"
                            autoComplete="off"
                            className={cn(inputCls, 'pr-12')}
                            {...register('altitude', {
                                onChange: (event) =>
                                    setValue('altitude', event.target.value.replace(/\D/g, '').slice(0, 5)),
                            })}
                        />
                    </div>
                    {textField('vendor')}
                    {textField('tastingNotes')}
                </div>
            ) : (
                <LinkButton
                    variant="underline"
                    className="justify-self-start font-normal"
                    onClick={() => {
                        setShowMore(true);
                        requestAnimationFrame(() => setFocus('farm'));
                    }}
                >
                    {t('addBeanModal.form.showMore')}
                </LinkButton>
            )}
        </>
    );
};
