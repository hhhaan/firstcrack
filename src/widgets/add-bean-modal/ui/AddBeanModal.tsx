import {
    COMMON_ORIGINS,
    COMMON_PROCESSES,
    REGIONS_BY_ORIGIN,
    VARIETIES_BY_ORIGIN,
} from '@entities/bean/lib/coffee-origins';
import { zodResolver } from '@hookform/resolvers/zod';
import { cn } from '@shared/lib/cn';
import { EMPTY_ARRAY } from '@shared/lib/empty';
import { currencySymbol, formatAmount, groupDecimal, sanitizeDecimal } from '@shared/lib/format';
import type { Bean } from '@shared/types/database.types';
import { DateField } from '@shared/ui/DateField';
import { compactLabelCls, inputCls } from '@shared/ui/form-styles';
import { LinkButton } from '@shared/ui/LinkButton';
import { ModalFooter } from '@shared/ui/modal-shell/ModalFooter';
import { ModalHeader } from '@shared/ui/modal-shell/ModalHeader';
import { ModalScrollBody } from '@shared/ui/modal-shell/ModalScrollBody';
import { ModalShell } from '@shared/ui/modal-shell/ModalShell';
import { modalPanel } from '@shared/ui/modal-shell/modalPanel';
import { SuggestInput } from '@shared/ui/SuggestInput';
import { UnitInput } from '@shared/ui/UnitInput';
import { useMemo, useRef, useState } from 'react';
import { useForm } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { ALL_VARIETIES, type BeanTraits, nameFromTraits, recognizeBean } from '../lib/recognize-bean';
import { type BeanForm, beanFormValues, buildBeanFormSchema } from '../lib/schema';
import { useSaveBean } from '../model/useSaveBean';

interface AddBeanModalProps {
    userId: string;
    /** null = add a new bean. */
    bean: Bean | null;
    onClose: () => void;
    onAdded: (bean: Bean) => void;
}

const TRAITS = ['origin', 'region', 'process', 'variety'] as const;

const traitChoices = (trait: keyof BeanTraits, origin: string): readonly string[] =>
    ({
        origin: COMMON_ORIGINS,
        region: REGIONS_BY_ORIGIN[origin] ?? EMPTY_ARRAY,
        process: COMMON_PROCESSES,
        variety: VARIETIES_BY_ORIGIN[origin] ?? ALL_VARIETIES,
    })[trait];

/** Add or edit one bean. Mount it only while open. */
export const AddBeanModal = ({ userId, bean, onClose, onAdded }: AddBeanModalProps) => {
    const { t, i18n } = useTranslation();
    const schema = useMemo(() => buildBeanFormSchema(t), [t]);
    const { save, saving } = useSaveBean({ userId, bean, onAdded, onClose });
    const { register, handleSubmit, setValue, getValues, watch, setFocus, formState } = useForm<BeanForm>({
        resolver: zodResolver(schema),
        defaultValues: beanFormValues(bean),
    });
    const [today] = useState(() => new Date());
    const [showMore, setShowMore] = useState(bean != null);
    // Fields the user set by hand; the name never overwrites them.
    const ownTraits = useRef(new Set<keyof BeanTraits>(bean ? TRAITS : []));
    const nameTyped = useRef(bean != null);

    const values = watch();
    const { errors } = formState;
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
        <ModalShell
            onClose={onClose}
            labelledBy="add-bean-modal-title"
            contentClassName={modalPanel.formSm}
            data-testid="add-bean-modal"
        >
            <ModalHeader
                compact
                titleId="add-bean-modal-title"
                title={t(bean ? 'addBeanModal.editTitle' : 'beans.addBean')}
                onClose={onClose}
            />
            <form
                noValidate
                data-testid="bean-form"
                onSubmit={handleSubmit(save)}
                className="flex min-h-0 flex-1 flex-col overflow-hidden"
            >
                <ModalScrollBody contentClassName="grid gap-4 px-6 pt-4 pb-5">
                    <div>
                        {label('name', t('addBeanModal.form.name'))}
                        <input
                            id="bean-name"
                            data-testid="bean-form-name"
                            data-autofocus
                            autoComplete="off"
                            className={inputCls}
                            placeholder={t('addBeanModal.form.namePlaceholder')}
                            {...register('name', { onChange: (event) => fillFromName(event.target.value) })}
                        />
                        {errors.name ? (
                            <p className="mt-1 text-xs text-danger">{errors.name.message}</p>
                        ) : (
                            !bean && <p className="mt-1 text-xs text-muted">{t('addBeanModal.form.nameHint')}</p>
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
                </ModalScrollBody>
                <ModalFooter
                    note={
                        !bean && total > 0
                            ? t('addBeanModal.form.total', {
                                  amount: `${currency}${formatAmount(total, i18n.language)}`,
                              })
                            : null
                    }
                    onCancel={onClose}
                    primaryType="submit"
                    primaryTestId="bean-form-submit"
                    primaryDisabled={saving}
                    primaryLabel={t(bean ? 'common.saveAction' : 'common.addAction')}
                />
            </form>
        </ModalShell>
    );
};
