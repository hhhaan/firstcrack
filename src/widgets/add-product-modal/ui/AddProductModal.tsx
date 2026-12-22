import { useBeans } from '@entities/bean';
import { useBlends } from '@entities/blend';
import { useActiveWorkspace } from '@entities/organization';
import type { Product } from '@entities/product';
import { useCreateProduct, useUpdateProduct } from '@entities/product';
import { useRoastProfiles } from '@entities/roast-profile';
import { zodResolver } from '@hookform/resolvers/zod';
import { cn } from '@shared/lib/cn';
import { EMPTY_ARRAY } from '@shared/lib/empty';
import { grindLabelKey, PRODUCT_GRINDS } from '@shared/lib/product-grind';
import { Button } from '@shared/ui/Button';
import { FormSelect } from '@shared/ui/FormSelect';
import { filledInputCls, modalTitleCls, sectionLabelCls } from '@shared/ui/form-styles';
import { ModalCloseButton } from '@shared/ui/modal-shell/ModalCloseButton';
import { ModalScrollBody } from '@shared/ui/modal-shell/ModalScrollBody';
import { ModalShell } from '@shared/ui/modal-shell/ModalShell';
import { modalPanel } from '@shared/ui/modal-shell/modalPanel';
import { UnitInput } from '@shared/ui/UnitInput';
import { Controller, useForm } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { type ProductForm, productFormDefaults, productFormSchema, toProductPayload } from '../lib/schema';

type Props = {
    open: boolean;
    onClose: () => void;
    editing?: Product | null;
};

/** Closing unmounts the form; the key remounts it per product, so each open starts from fresh defaults. */
export const AddProductModal = ({ open, onClose, editing }: Props) => {
    if (!open) return null;
    return <AddProductForm key={editing?.id ?? 'new'} onClose={onClose} editing={editing} />;
};

const selectCls = `${filledInputCls} h-9 px-3 py-1.5 shadow-none hover:border-transparent`;

const AddProductForm = ({ onClose, editing }: Omit<Props, 'open'>) => {
    const { t } = useTranslation();
    const { workspaceOwnerId: userId } = useActiveWorkspace();
    const { data: beans = EMPTY_ARRAY } = useBeans(userId);
    const { data: blends = EMPTY_ARRAY } = useBlends(userId);
    const { data: profiles = EMPTY_ARRAY } = useRoastProfiles(userId);
    const createProduct = useCreateProduct(userId);
    const updateProduct = useUpdateProduct(userId);

    const {
        register,
        control,
        handleSubmit,
        formState: { isValid, isSubmitting },
    } = useForm<ProductForm>({
        resolver: zodResolver(productFormSchema),
        mode: 'onChange',
        defaultValues: productFormDefaults(editing),
    });

    // No catch: a failed save keeps the modal open and re-enables Save (handleSubmit rethrows).
    const onSubmit = async (data: ProductForm) => {
        const payload = toProductPayload(data);
        if (editing) {
            await updateProduct.mutateAsync({ id: editing.id, patch: payload });
        } else {
            await createProduct.mutateAsync({ ...payload, user_id: userId });
        }
        onClose();
    };

    return (
        <ModalShell
            onClose={onClose}
            labelledBy="add-product-modal-title"
            contentClassName={`${modalPanel.formSm} relative`}
        >
            <ModalCloseButton onClick={onClose} aria-label={t('common.close')} />
            <h2 id="add-product-modal-title" className={cn(modalTitleCls, 'shrink-0 px-7 pt-6 pb-5 pe-14')}>
                {editing ? t('orders.product.editTitle') : t('orders.product.newTitle')}
            </h2>

            <form onSubmit={handleSubmit(onSubmit)} className="flex min-h-0 flex-1 flex-col overflow-hidden">
                <ModalScrollBody contentClassName="space-y-3.5 px-7 pb-6">
                    <div>
                        <label className={`${sectionLabelCls} block`} htmlFor="product-name">
                            {t('orders.product.name')}
                        </label>
                        <input id="product-name" {...register('name')} className={filledInputCls} autoComplete="off" />
                    </div>

                    <div>
                        <label className={`${sectionLabelCls} block`} htmlFor="product-sku">
                            SKU
                        </label>
                        <input id="product-sku" {...register('sku')} className={filledInputCls} autoComplete="off" />
                    </div>

                    <div className="grid grid-cols-2 gap-3">
                        <div>
                            <label className={`${sectionLabelCls} block`} htmlFor="product-net-weight">
                                {t('orders.product.netWeight')}
                            </label>
                            <UnitInput
                                unit="g"
                                unitClassName="text-xs font-medium text-muted"
                                id="product-net-weight"
                                type="number"
                                min={1}
                                {...register('netWeight')}
                                className={`${filledInputCls} pr-10`}
                            />
                        </div>
                        <div>
                            <label className={`${sectionLabelCls} block`} htmlFor="product-yield">
                                {t('orders.product.yield')}
                            </label>
                            <UnitInput
                                unit="%"
                                unitClassName="text-xs font-medium text-muted"
                                id="product-yield"
                                type="number"
                                min={1}
                                max={100}
                                {...register('yieldPct')}
                                className={`${filledInputCls} pr-10`}
                            />
                        </div>
                    </div>

                    <div>
                        <label className={`${sectionLabelCls} block`} htmlFor="product-source">
                            {t('orders.product.source')}
                        </label>
                        <Controller
                            control={control}
                            name="source"
                            render={({ field }) => (
                                <FormSelect
                                    id="product-source"
                                    className={selectCls}
                                    value={field.value}
                                    onChange={(e) => field.onChange(e.target.value)}
                                    onBlur={field.onBlur}
                                >
                                    <option value="">{t('orders.product.sourceNone')}</option>
                                    <optgroup label={t('orders.product.beanGroup')}>
                                        {beans
                                            .filter((b) => !b.archived_at || b.id === editing?.bean_id)
                                            .map((b) => (
                                                <option key={b.id} value={`bean:${b.id}`}>
                                                    {b.name}
                                                </option>
                                            ))}
                                    </optgroup>
                                    <optgroup label={t('orders.product.blendGroup')}>
                                        {blends
                                            .filter((b) => !b.archived_at || b.id === editing?.blend_id)
                                            .map((b) => (
                                                <option key={b.id} value={`blend:${b.id}`}>
                                                    {b.name}
                                                </option>
                                            ))}
                                    </optgroup>
                                </FormSelect>
                            )}
                        />
                    </div>

                    <div>
                        <label className={`${sectionLabelCls} block`} htmlFor="product-profile">
                            {t('orders.product.profile')}
                        </label>
                        <Controller
                            control={control}
                            name="profileId"
                            render={({ field }) => (
                                <FormSelect
                                    id="product-profile"
                                    className={selectCls}
                                    value={field.value}
                                    onChange={(e) => field.onChange(e.target.value)}
                                    onBlur={field.onBlur}
                                >
                                    <option value="">{t('orders.product.profileNone')}</option>
                                    {profiles.map((p) => (
                                        <option key={p.id} value={p.id}>
                                            {p.name}
                                        </option>
                                    ))}
                                </FormSelect>
                            )}
                        />
                    </div>

                    <div className="grid grid-cols-2 gap-3">
                        <div>
                            <label className={`${sectionLabelCls} block`} htmlFor="product-grind">
                                {t('orders.product.grind')}
                            </label>
                            <Controller
                                control={control}
                                name="grind"
                                render={({ field }) => (
                                    <FormSelect
                                        id="product-grind"
                                        className={selectCls}
                                        value={field.value}
                                        onChange={(e) => field.onChange(e.target.value)}
                                        onBlur={field.onBlur}
                                    >
                                        {['', ...PRODUCT_GRINDS].map((g) => (
                                            <option key={g} value={g}>
                                                {t(grindLabelKey(g))}
                                            </option>
                                        ))}
                                    </FormSelect>
                                )}
                            />
                        </div>
                        <div>
                            <label className={`${sectionLabelCls} block`} htmlFor="product-material">
                                {t('orders.product.packageMaterial')}
                            </label>
                            <input
                                id="product-material"
                                maxLength={80}
                                {...register('packageMaterial')}
                                className={filledInputCls}
                                autoComplete="off"
                            />
                        </div>
                    </div>
                </ModalScrollBody>

                <div className="flex shrink-0 justify-end gap-2 border-t border-black/5 bg-main-bg px-7 py-4">
                    <Button onClick={onClose} variant="secondary" shape="rect" className="min-w-24">
                        {t('common.cancel')}
                    </Button>
                    <Button type="submit" disabled={!isValid || isSubmitting} shape="rect" className="min-w-24">
                        {editing ? t('common.save') : t('common.add')}
                    </Button>
                </div>
            </form>
        </ModalShell>
    );
};
