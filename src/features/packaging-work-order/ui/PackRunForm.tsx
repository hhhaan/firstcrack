import { PACKAGING_CHECKLIST_KEYS, type PackagingRunInput } from '@entities/packaging-run';
import { zodResolver } from '@hookform/resolvers/zod';
import { cn } from '@shared/lib/cn';
import { Button } from '@shared/ui/Button';
import { FormSelect } from '@shared/ui/FormSelect';
import { capsLabelCls, checkboxCls, inputSmCls } from '@shared/ui/form-styles';
import { PackageCheck } from 'lucide-react';
import { Controller, useForm } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { formatLot, type PackagingRow } from '../lib/compose';
import { type PackRunForm as FormValues, packRunDefaults, packRunSchema, toPackRunInput } from '../lib/schema';

type Props = {
    row: PackagingRow;
    assignees: readonly { id: string; label: string }[];
    saving: boolean;
    onSubmit: (input: PackagingRunInput) => void;
};

const COUNTS = ['unitsPacked', 'unitsDefect', 'lossGrams'] as const;

/** One completion of one product. A partial completion is just a smaller number, recorded again later. */
export const PackRunForm = ({ row, assignees, saving, onSubmit }: Props) => {
    const { t } = useTranslation();
    const {
        register,
        control,
        handleSubmit,
        formState: { isValid },
    } = useForm<FormValues>({
        resolver: zodResolver(packRunSchema),
        mode: 'onChange',
        defaultValues: packRunDefaults(row.readyUnits),
    });
    const label = cn(capsLabelCls, 'mb-1.5 block');
    const hasCoffee = row.bulk_grams != null;

    return (
        <form
            onSubmit={handleSubmit((values) => onSubmit(toPackRunInput(row.product_id, values)))}
            className="grid grid-cols-[240px_1fr_1fr] gap-6 rounded-xl bg-surface px-5 py-4"
        >
            <div className="space-y-3">
                {COUNTS.filter((name) => hasCoffee || name !== 'lossGrams').map((name) => (
                    <div key={name}>
                        <label htmlFor={`${name}-${row.product_id}`} className={cn(label, 'normal-case')}>
                            {t(`orders.packaging.form.${name}`)}
                        </label>
                        <input
                            id={`${name}-${row.product_id}`}
                            inputMode="numeric"
                            autoComplete="off"
                            className={cn(inputSmCls, 'w-full font-mono')}
                            {...register(name)}
                        />
                    </div>
                ))}
            </div>

            <div className="space-y-3">
                <fieldset>
                    <legend className={label}>{t('orders.packaging.form.lots')}</legend>
                    {row.lots.length === 0 ? (
                        <p className="text-[13px] text-muted">{t('orders.packaging.form.noLots')}</p>
                    ) : (
                        <div className="max-h-36 space-y-1.5 overflow-y-auto">
                            {row.lots.map((lot) => (
                                <label
                                    key={lot.session_id}
                                    className="flex items-center gap-2 text-[13px] text-secondary"
                                >
                                    <input
                                        type="checkbox"
                                        value={lot.session_id}
                                        className={checkboxCls}
                                        {...register('lots')}
                                    />
                                    {formatLot(lot)}
                                </label>
                            ))}
                        </div>
                    )}
                </fieldset>
                <div>
                    <label htmlFor={`assignee-${row.product_id}`} className={label}>
                        {t('orders.packaging.form.assignee')}
                    </label>
                    <Controller
                        control={control}
                        name="assigneeId"
                        render={({ field }) => (
                            <FormSelect
                                id={`assignee-${row.product_id}`}
                                value={field.value}
                                onChange={(e) => field.onChange(e.target.value)}
                                onBlur={field.onBlur}
                            >
                                <option value="">{t('orders.packaging.form.unassigned')}</option>
                                {assignees.map((a) => (
                                    <option key={a.id} value={a.id}>
                                        {a.label}
                                    </option>
                                ))}
                            </FormSelect>
                        )}
                    />
                </div>
            </div>

            <div className="flex flex-col gap-3">
                <fieldset>
                    <legend className={label}>{t('orders.packaging.checklistTitle')}</legend>
                    <div className="grid grid-cols-2 gap-x-4 gap-y-1.5">
                        {PACKAGING_CHECKLIST_KEYS.map((key) => (
                            <label key={key} className="flex items-center gap-2 text-[13px] text-secondary">
                                <input type="checkbox" value={key} className={checkboxCls} {...register('checklist')} />
                                {t(`orders.packaging.checklist.${key}`)}
                            </label>
                        ))}
                    </div>
                </fieldset>
                <input
                    aria-label={t('orders.packaging.form.note')}
                    placeholder={t('orders.packaging.form.note')}
                    maxLength={500}
                    className={cn(inputSmCls, 'w-full')}
                    {...register('note')}
                />
                <Button type="submit" size="sm" disabled={!isValid || saving} className="gap-1 self-end">
                    <PackageCheck size={13} />
                    {t('orders.packaging.form.submit')}
                </Button>
            </div>
        </form>
    );
};
