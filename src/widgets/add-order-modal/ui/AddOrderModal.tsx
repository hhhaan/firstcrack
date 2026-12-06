import { useCreateOrder } from '@entities/order';
import { useActiveWorkspace } from '@entities/organization';
import { type Product, useProducts } from '@entities/product';
import { zodResolver } from '@hookform/resolvers/zod';
import { cn } from '@shared/lib/cn';
import { EMPTY_ARRAY } from '@shared/lib/empty';
import { resolveMutationErrorText } from '@shared/lib/mutationErrorMessage';
import { orderKeys } from '@shared/lib/query-keys';
import { FormSelect } from '@shared/ui/FormSelect';
import { formErrorCls, inputCls, labelCls, modalHeaderChrome } from '@shared/ui/form-styles';
import { IconButton } from '@shared/ui/IconButton';
import { LinkButton } from '@shared/ui/LinkButton';
import { ModalFooter } from '@shared/ui/modal-shell/ModalFooter';
import { ModalHeader } from '@shared/ui/modal-shell/ModalHeader';
import { ModalScrollBody } from '@shared/ui/modal-shell/ModalScrollBody';
import { ModalShell } from '@shared/ui/modal-shell/ModalShell';
import { modalPanel } from '@shared/ui/modal-shell/modalPanel';
import { useQueryClient } from '@tanstack/react-query';
import { Trash2 } from 'lucide-react';
import { useMemo, useState } from 'react';
import { Controller, useFieldArray, useForm } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { buildOrderFormSchema, type OrderForm, type OrderLineDraft, parseOrderLineQuantity } from '../lib/schema';

type Props = { open: boolean; onClose: () => void };

const emptyLine = (): OrderLineDraft => ({ productId: '', quantity: '1' });

// One id per open: a retry after a lost response hits unique(user_id, platform, platform_order_id)
// instead of creating a second order.
const newPlatformOrderId = () => `manual-${crypto.randomUUID()}`;

/** Data and the mutation live here so a pending save survives close/reopen; the draft remounts on every open. */
export const AddOrderModal = ({ open, onClose }: Props) => {
    const { workspaceOwnerId: userId } = useActiveWorkspace();
    const { data: products = EMPTY_ARRAY } = useProducts(userId);
    const createOrder = useCreateOrder(userId);
    const qc = useQueryClient();

    if (!open) return null;

    const submit = async (values: OrderForm, platformOrderId: string) => {
        if (createOrder.isPending) return;
        const now = new Date().toISOString();
        const parsedLines = values.lines.flatMap((l, i) => {
            const quantity = parseOrderLineQuantity(l.quantity);
            if (!l.productId || quantity === null) return [];
            const p = products.find((x) => x.id === l.productId);
            return [
                {
                    platform_line_id: `line-${i}`,
                    product_id: l.productId,
                    title: p?.name ?? '',
                    quantity,
                },
            ];
        });
        try {
            await createOrder.mutateAsync({
                order: {
                    user_id: userId,
                    platform: 'manual',
                    platform_order_id: platformOrderId,
                    status: 'paid',
                    ordered_at: now,
                    buyer_name: values.buyer.trim() || null,
                },
                lines: parsedLines,
            });
        } catch (error) {
            // The first attempt committed but its response was lost: the order exists, so show it and close.
            if (resolveMutationErrorText(error).key !== 'errors.orderAlreadySaved') throw error;
            void qc.invalidateQueries({ queryKey: orderKeys.all(userId) });
            void qc.invalidateQueries({ queryKey: orderKeys.requirements(userId) });
        }
        onClose();
    };

    return <AddOrderForm products={products} pending={createOrder.isPending} onSubmit={submit} onClose={onClose} />;
};

type FormProps = {
    products: Product[];
    pending: boolean;
    onSubmit: (values: OrderForm, platformOrderId: string) => Promise<void>;
    onClose: () => void;
};

const AddOrderForm = ({ products, pending, onSubmit, onClose }: FormProps) => {
    const { t } = useTranslation();
    const orderFormSchema = useMemo(() => buildOrderFormSchema(t), [t]);
    const [platformOrderId] = useState(newPlatformOrderId);

    const {
        register,
        handleSubmit,
        control,
        formState: { errors, isValid },
    } = useForm<OrderForm>({
        resolver: zodResolver(orderFormSchema),
        mode: 'onChange',
        defaultValues: { buyer: '', lines: [emptyLine()] },
    });
    const { fields, append, remove } = useFieldArray({ control, name: 'lines' });

    const activeProducts = products.filter((p) => p.is_active);

    return (
        <ModalShell onClose={onClose} labelledBy="add-order-modal-title" contentClassName={modalPanel.formSm}>
            <div className={modalHeaderChrome}>
                <ModalHeader
                    titleId="add-order-modal-title"
                    title={t('orders.order.newTitle')}
                    onClose={onClose}
                    closeLabel={t('common.close')}
                    className="px-8 pt-6 pb-5"
                />
            </div>

            <form
                onSubmit={handleSubmit((values) => onSubmit(values, platformOrderId))}
                className="flex min-h-0 flex-1 flex-col overflow-hidden"
            >
                <ModalScrollBody contentClassName="p-8 space-y-5">
                    <div>
                        <label className={labelCls}>{t('orders.order.buyer')}</label>
                        <input {...register('buyer')} className={inputCls} />
                    </div>

                    <div>
                        <label className={labelCls}>{t('orders.order.lines')}</label>
                        <div className="space-y-2">
                            {fields.map((field, idx) => {
                                const qtyError = errors.lines?.[idx]?.quantity?.message;
                                const qtyErrorId = `add-order-qty-error-${field.id}`;
                                return (
                                    <div key={field.id} className="space-y-1">
                                        <div className="flex w-full items-center gap-2">
                                            <Controller
                                                control={control}
                                                name={`lines.${idx}.productId`}
                                                render={({ field: productField }) => (
                                                    <FormSelect
                                                        ref={productField.ref}
                                                        name={productField.name}
                                                        value={productField.value}
                                                        onChange={(e) => productField.onChange(e.target.value)}
                                                        onBlur={productField.onBlur}
                                                        wrapperClassName="min-w-0 flex-1 basis-0"
                                                    >
                                                        <option value="">{t('orders.order.selectProduct')}</option>
                                                        {activeProducts.map((p) => (
                                                            <option key={p.id} value={p.id}>
                                                                {p.name}
                                                            </option>
                                                        ))}
                                                    </FormSelect>
                                                )}
                                            />
                                            <input
                                                type="number"
                                                min={1}
                                                step={1}
                                                inputMode="numeric"
                                                {...register(`lines.${idx}.quantity`)}
                                                className={cn(
                                                    inputCls,
                                                    'w-20 shrink-0 text-center tabular-nums',
                                                    '[appearance:textfield]',
                                                    '[&::-webkit-inner-spin-button]:appearance-none',
                                                    '[&::-webkit-outer-spin-button]:appearance-none',
                                                    qtyError && 'border-danger',
                                                )}
                                                aria-invalid={!!qtyError}
                                                aria-describedby={qtyError ? qtyErrorId : undefined}
                                                aria-label={t('orders.order.quantity')}
                                            />
                                            {fields.length > 1 && (
                                                <IconButton
                                                    onClick={() => remove(idx)}
                                                    variant="surface"
                                                    size="lg"
                                                    tone="danger"
                                                    aria-label={t('common.delete')}
                                                >
                                                    <Trash2 size={16} />
                                                </IconButton>
                                            )}
                                        </div>
                                        {qtyError && (
                                            <p id={qtyErrorId} className={formErrorCls}>
                                                {qtyError}
                                            </p>
                                        )}
                                    </div>
                                );
                            })}
                        </div>
                        <LinkButton
                            onClick={() => append(emptyLine(), { shouldFocus: false })}
                            variant="underline"
                            className="mt-3"
                        >
                            {t('orders.order.addLine')}
                        </LinkButton>
                    </div>
                </ModalScrollBody>

                <ModalFooter
                    onCancel={onClose}
                    cancelLabel={t('common.cancel')}
                    primaryType="submit"
                    primaryDisabled={!isValid || pending}
                    primaryLabel={t('common.add')}
                />
            </form>
        </ModalShell>
    );
};
