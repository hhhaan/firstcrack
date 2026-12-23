import {
    COMMON_ORIGINS,
    COMMON_PROCESSES,
    FARMS_BY_REGION,
    REGIONS_BY_ORIGIN,
    VARIETIES_BY_ORIGIN,
} from '@entities/bean/lib/coffee-origins';
import { Card } from '@shared/ui/Card';
import { Chip } from '@shared/ui/Chip';
import { formErrorCls, inputCls, labelCls } from '@shared/ui/form-styles';
import { numericInputProps } from '@shared/ui/numeric-input';
import { Info, MapPin, Scale, Tag, Truck } from 'lucide-react';
import type { FieldErrors, UseFormGetValues, UseFormRegister, UseFormSetValue } from 'react-hook-form';
import { useWatch } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import type { BeanForm } from '../lib/schema';
import { ChipGroup } from './ChipGroup';
import { useBeanFormFieldUpdates } from './useBeanFormFieldUpdates';

type Props = {
    register: UseFormRegister<BeanForm>;
    setValue: UseFormSetValue<BeanForm>;
    getValues: UseFormGetValues<BeanForm>;
    errors: FieldErrors<BeanForm>;
    nameIsAuto: boolean;
    setNameIsAuto: (v: boolean) => void;
    onSubmit: (data: BeanForm) => void;
    handleSubmit: (fn: (data: BeanForm) => void) => (e?: React.BaseSyntheticEvent) => Promise<void>;
};

export const BeanFormFields = ({
    register,
    setValue,
    getValues,
    errors,
    nameIsAuto,
    setNameIsAuto,
    onSubmit,
    handleSubmit,
}: Props) => {
    const { t } = useTranslation();
    const origin = useWatch({ name: 'origin' });
    const region = useWatch({ name: 'region' });
    const farm = useWatch({ name: 'farm' });
    const variety = useWatch({ name: 'variety' });
    const beanProcess = useWatch({ name: 'process' });
    const altitude = useWatch({ name: 'altitude' });
    const stock = useWatch({ name: 'stock' });
    const capacity = useWatch({ name: 'capacity' });
    const costPerKg = useWatch({ name: 'costPerKg' });

    const { syncAutoName, updateOrigin, updateRegion, updateFarm, updateVariety, updateProcess } =
        useBeanFormFieldUpdates(setValue, getValues, nameIsAuto);

    return (
        <form
            id="bean-form"
            data-testid="bean-form"
            onSubmit={handleSubmit(onSubmit)}
            className="grid grid-cols-[minmax(0,2fr)_minmax(0,1fr)] items-start gap-5"
        >
            <Card padding="md" className="grid min-w-0 grid-cols-3 gap-x-4 gap-y-5">
                <div className="col-span-3">
                    <label className={labelCls}>
                        <Info size={14} /> {t('addBeanModal.form.lotName')}
                    </label>
                    <input
                        data-testid="bean-form-name"
                        className={inputCls}
                        placeholder={t('addBeanModal.form.lotNamePlaceholder')}
                        {...register('name', { onChange: () => setNameIsAuto(false) })}
                    />
                    {errors.name && <p className={formErrorCls}>{errors.name.message}</p>}
                </div>

                <div>
                    <label className={labelCls}>
                        <MapPin size={14} /> {t('addBeanModal.form.origin')}
                    </label>
                    <input
                        className={inputCls}
                        placeholder={t('addBeanModal.form.originPlaceholder')}
                        {...register('origin', { onChange: syncAutoName })}
                    />
                    <div className="flex flex-wrap gap-1.5 mt-2">
                        <ChipGroup
                            items={[...COMMON_ORIGINS]}
                            renderItem={(country) => (
                                <Chip key={country} onClick={() => updateOrigin(country)} selected={origin === country}>
                                    {country}
                                </Chip>
                            )}
                        />
                    </div>
                </div>

                <div>
                    <label className={labelCls}>
                        <MapPin size={14} /> {t('addBeanModal.form.region')}
                    </label>
                    <input
                        className={inputCls}
                        placeholder={t('addBeanModal.form.regionPlaceholder')}
                        {...register('region', { onChange: syncAutoName })}
                    />
                    {REGIONS_BY_ORIGIN[origin] && (
                        <div className="flex flex-wrap gap-1.5 mt-2">
                            {REGIONS_BY_ORIGIN[origin].map((r: string) => (
                                <Chip key={r} onClick={() => updateRegion(r)} selected={region === r}>
                                    {r}
                                </Chip>
                            ))}
                        </div>
                    )}
                </div>

                <div>
                    <label className={labelCls}>
                        <MapPin size={14} /> {t('addBeanModal.form.farm')}
                    </label>
                    <input
                        className={inputCls}
                        placeholder={t('addBeanModal.form.farmPlaceholder')}
                        {...register('farm', { onChange: syncAutoName })}
                    />
                    {origin && region && FARMS_BY_REGION[region] && (
                        <div className="flex flex-wrap gap-1.5 mt-2">
                            {FARMS_BY_REGION[region].slice(0, 5).map((f: string) => (
                                <Chip key={f} onClick={() => updateFarm(f)} selected={farm === f}>
                                    {f}
                                </Chip>
                            ))}
                        </div>
                    )}
                </div>

                <div>
                    <label className={labelCls}>
                        <Info size={14} /> {t('addBeanModal.form.variety')}
                    </label>
                    <input
                        className={inputCls}
                        placeholder={t('addBeanModal.form.varietyPlaceholder')}
                        {...register('variety', { onChange: syncAutoName })}
                    />
                    {origin && VARIETIES_BY_ORIGIN[origin] && (
                        <div className="flex flex-wrap gap-1.5 mt-2">
                            <ChipGroup
                                items={VARIETIES_BY_ORIGIN[origin]}
                                renderItem={(varietyName) => (
                                    <Chip
                                        key={varietyName}
                                        onClick={() => updateVariety(varietyName)}
                                        selected={variety === varietyName}
                                    >
                                        {varietyName}
                                    </Chip>
                                )}
                            />
                        </div>
                    )}
                </div>

                <div>
                    <label className={labelCls}>
                        <Tag size={14} /> {t('addBeanModal.form.process')}
                    </label>
                    <div className="flex flex-wrap gap-1.5">
                        <ChipGroup
                            items={COMMON_PROCESSES}
                            renderItem={(p) => (
                                <Chip key={p} onClick={() => updateProcess(p)} selected={beanProcess === p}>
                                    {p}
                                </Chip>
                            )}
                        />
                    </div>
                </div>

                <div>
                    <label className={labelCls}>
                        <MapPin size={14} /> {t('addBeanModal.form.altitude')}
                    </label>
                    <input
                        {...numericInputProps}
                        className={inputCls}
                        placeholder={t('addBeanModal.form.altitudePlaceholder')}
                        value={altitude}
                        onChange={(e) => setValue('altitude', e.target.value.replace(/\D/g, ''))}
                    />
                </div>
            </Card>

            <Card padding="md" className="grid min-w-0 gap-5">
                <div>
                    <label className={labelCls}>
                        <Scale size={14} /> {t('addBeanModal.form.stock')}
                    </label>
                    <input
                        {...numericInputProps}
                        data-testid="bean-form-stock"
                        className={inputCls}
                        placeholder="5"
                        value={stock}
                        onChange={(e) => setValue('stock', e.target.value.replace(/[^0-9.]/g, ''))}
                    />
                </div>

                <div>
                    <label className={labelCls}>
                        <Scale size={14} /> {t('addBeanModal.form.capacity')}
                    </label>
                    <input
                        {...numericInputProps}
                        className={inputCls}
                        placeholder="5"
                        value={capacity}
                        onChange={(e) => setValue('capacity', e.target.value.replace(/[^0-9.]/g, ''))}
                    />
                </div>

                <div>
                    <label className={labelCls}>
                        <Truck size={14} /> {t('addBeanModal.form.vendor')}
                    </label>
                    <input
                        data-testid="bean-form-vendor"
                        className={inputCls}
                        placeholder={t('addBeanModal.form.vendorPlaceholder')}
                        {...register('vendor')}
                    />
                </div>

                <div>
                    <label className={labelCls}>
                        <Scale size={14} /> {t('addBeanModal.form.cost')}
                    </label>
                    <input
                        {...numericInputProps}
                        className={inputCls}
                        placeholder={t('addBeanModal.form.costPlaceholder')}
                        value={costPerKg}
                        onChange={(e) => setValue('costPerKg', e.target.value.replace(/[^0-9.]/g, ''))}
                    />
                </div>

                <div>
                    <label className={labelCls}>
                        <Info size={14} /> {t('addBeanModal.form.tastingNotes')}
                    </label>
                    <textarea
                        className={`${inputCls} min-h-25 resize-none`}
                        placeholder={t('addBeanModal.form.tastingNotesPlaceholder')}
                        {...register('tastingNotes')}
                    />
                </div>
            </Card>
        </form>
    );
};
