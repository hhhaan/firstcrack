import { cn } from '@shared/lib/cn';
import { FormSelect } from '@shared/ui/FormSelect';
import { compactLabelCls, inputCls, numberInputCls } from '@shared/ui/form-styles';
import { UnitInput } from '@shared/ui/UnitInput';
import { Controller } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import type { ProductFormState } from '../model/useProductForm';

/** The product form without its frame: the modal and the empty inventory both show it. */
export const ProductFields = ({ form }: { form: ProductFormState }) => {
    const { t } = useTranslation();
    const { register, control, errors, beans, blends, profiles } = form;

    const label = (id: string, text: string) => (
        <label htmlFor={`product-${id}`} className={compactLabelCls}>
            {text}
        </label>
    );
    const problem = (text: string) => <p className="mt-1 text-xs text-danger">{text}</p>;

    return (
        <>
            <div>
                {label('name', t('orders.product.name'))}
                <input
                    id="product-name"
                    data-autofocus
                    aria-invalid={Boolean(errors.name)}
                    autoComplete="off"
                    placeholder={t('orders.product.namePlaceholder')}
                    className={inputCls}
                    {...register('name')}
                />
                {errors.name && problem(t('orders.product.nameRequired'))}
            </div>
            <div>
                {label('source', t('orders.product.source'))}
                <Controller
                    control={control}
                    name="source"
                    render={({ field }) => (
                        <FormSelect
                            id="product-source"
                            value={field.value}
                            onChange={(e) => field.onChange(e.target.value)}
                            onBlur={field.onBlur}
                        >
                            <option value="">{t('orders.product.sourceNone')}</option>
                            <optgroup label={t('orders.product.beanGroup')}>
                                {beans.map((bean) => (
                                    <option key={bean.id} value={`bean:${bean.id}`}>
                                        {bean.name}
                                    </option>
                                ))}
                            </optgroup>
                            <optgroup label={t('orders.product.blendGroup')}>
                                {blends.map((blend) => (
                                    <option key={blend.id} value={`blend:${blend.id}`}>
                                        {blend.name}
                                    </option>
                                ))}
                            </optgroup>
                        </FormSelect>
                    )}
                />
            </div>
            <div className="grid grid-cols-2 items-start gap-x-3 gap-y-4">
                <div>
                    {label('net-weight', t('orders.product.netWeight'))}
                    <UnitInput
                        unit="g"
                        id="product-net-weight"
                        aria-invalid={Boolean(errors.netWeight)}
                        type="number"
                        min={1}
                        className={cn(numberInputCls, 'pr-9')}
                        {...register('netWeight')}
                    />
                    {errors.netWeight && problem(t('orders.product.netWeightRequired'))}
                </div>
                <div>
                    {label('yield', t('orders.product.yield'))}
                    <UnitInput
                        unit="%"
                        id="product-yield"
                        aria-invalid={Boolean(errors.yieldPct)}
                        type="number"
                        min={1}
                        max={100}
                        className={cn(numberInputCls, 'pr-9')}
                        {...register('yieldPct')}
                    />
                    {errors.yieldPct && problem(t('orders.product.yieldRange'))}
                </div>
                <div>
                    {label('sku', 'SKU')}
                    <input
                        id="product-sku"
                        autoComplete="off"
                        placeholder={t('common.optional')}
                        className={inputCls}
                        {...register('sku')}
                    />
                </div>
                <div>
                    {label('profile', t('orders.product.profile'))}
                    <Controller
                        control={control}
                        name="profileId"
                        render={({ field }) => (
                            <FormSelect
                                id="product-profile"
                                value={field.value}
                                onChange={(e) => field.onChange(e.target.value)}
                                onBlur={field.onBlur}
                            >
                                <option value="">{t('orders.product.profileNone')}</option>
                                {profiles.map((profile) => (
                                    <option key={profile.id} value={profile.id}>
                                        {profile.name}
                                    </option>
                                ))}
                            </FormSelect>
                        )}
                    />
                </div>
            </div>
        </>
    );
};
