import { useCreateBean, useUpdateBean } from '@entities/bean/queries';
import { stockEventKeys, useInsertStockEvent } from '@entities/bean-stock-event';
import type { Bean } from '@shared/types/database.types';
import { useQueryClient } from '@tanstack/react-query';
import { format } from 'date-fns';
import { useRef } from 'react';
import type { BeanForm } from '../lib/schema';
import type { BeanModalTab } from '../lib/types';

interface UseAddBeanSubmitParams {
    userId: string;
    tab: BeanModalTab;
    selectedBeanId: string | null;
    restockAmount: string;
    restockCost: string;
    adjustType: 'adjustment' | 'write_off';
    adjustSign: '+' | '-';
    adjustAmount: string;
    adjustNote: string;
    existingBeans: Bean[];
    initialData: Bean | null;
    onSuccess?: (bean: Bean | null) => void;
    onClose: () => void;
}

export const useAddBeanSubmit = ({
    userId,
    tab,
    selectedBeanId,
    restockAmount,
    restockCost,
    adjustType,
    adjustSign,
    adjustAmount,
    adjustNote,
    existingBeans,
    initialData,
    onSuccess,
    onClose,
}: UseAddBeanSubmitParams) => {
    const createBean = useCreateBean(userId);
    const updateBean = useUpdateBean(userId);
    const insertStockEvent = useInsertStockEvent();
    const qc = useQueryClient();
    // A failed submit can still have committed. Retrying the same action reuses its reference_id
    // (the DB dedupes (reference_id, bean_id)) and the bean it already created. The modal unmounts on close.
    const pendingAction = useRef<{ signature: string; referenceId: string } | null>(null);
    const createdBean = useRef<Bean | null>(null);
    // Client-chosen id for the bean this attempt creates, so a create whose response was lost converges on retry.
    const newBeanId = useRef<string | null>(null);
    const referenceIdFor = (signature: string) => {
        if (pendingAction.current?.signature !== signature) {
            pendingAction.current = { signature, referenceId: crypto.randomUUID() };
        }
        return pendingAction.current.referenceId;
    };

    const isSubmitting = createBean.isPending || updateBean.isPending || insertStockEvent.isPending;

    const handleSubmit = async (formData: BeanForm) => {
        if (isSubmitting) return;
        try {
            if (tab === 'new') {
                const stockGrams = Math.round(parseFloat(formData.stock) * 1000) || 0;
                const beanFields = {
                    name: formData.name,
                    origin: formData.origin || null,
                    region: formData.region || null,
                    farm: formData.farm || null,
                    process: formData.process || null,
                    variety: formData.variety || null,
                    altitude_masl: formData.altitude ? parseInt(formData.altitude, 10) : null,
                    capacity_grams: Math.round(parseFloat(formData.capacity) * 1000) || 5000,
                    cost_per_kg: formData.costPerKg ? parseFloat(formData.costPerKg) : null,
                    vendor: formData.vendor.trim() || null,
                    tasting_notes: formData.tastingNotes || null,
                };
                newBeanId.current ??= crypto.randomUUID();
                const newBean = createdBean.current
                    ? await updateBean.mutateAsync({ id: createdBean.current.id, ...beanFields })
                    : await createBean.mutateAsync({
                          id: newBeanId.current,
                          user_id: userId,
                          ...beanFields,
                          purchase_date: format(new Date(), 'yyyy-MM-dd'),
                      });
                createdBean.current = newBean;
                if (stockGrams > 0) {
                    await insertStockEvent.mutateAsync({
                        user_id: userId,
                        bean_id: newBean.id,
                        delta_grams: stockGrams,
                        event_type: 'purchase',
                        reference_id: referenceIdFor(`new|${newBean.id}|${stockGrams}`),
                        cost_per_kg: newBean.cost_per_kg,
                    });
                } else {
                    // The bean list shows stock as unknown until the summaries include this bean.
                    void qc.invalidateQueries({ queryKey: stockEventKeys.summariesRoot });
                }
                onSuccess?.(newBean);
            } else if (tab === 'edit' && initialData) {
                const updated = await updateBean.mutateAsync({
                    id: initialData.id,
                    name: formData.name,
                    origin: formData.origin || null,
                    region: formData.region || null,
                    farm: formData.farm || null,
                    process: formData.process || null,
                    variety: formData.variety || null,
                    altitude_masl: formData.altitude ? parseInt(formData.altitude, 10) : null,
                    capacity_grams: Math.round(parseFloat(formData.capacity) * 1000) || 5000,
                    cost_per_kg: formData.costPerKg ? parseFloat(formData.costPerKg) : null,
                    vendor: formData.vendor.trim() || null,
                    tasting_notes: formData.tastingNotes || null,
                });
                onSuccess?.(updated);
            } else if (tab === 'restock' && selectedBeanId && restockAmount) {
                const amount = Math.round(parseFloat(restockAmount) * 1000);
                if (!Number.isFinite(amount) || amount <= 0) return;
                const currentBean = existingBeans.find((b) => b.id === selectedBeanId);
                const restockCostValue = restockCost ? Number.parseFloat(restockCost) : Number.NaN;
                await insertStockEvent.mutateAsync({
                    user_id: userId,
                    bean_id: selectedBeanId,
                    delta_grams: amount,
                    event_type: 'purchase',
                    reference_id: referenceIdFor(`restock|${selectedBeanId}|${amount}|${restockCost}`),
                    cost_per_kg: Number.isFinite(restockCostValue) ? restockCostValue : null,
                });
                if (currentBean) {
                    const newCost = restockCostValue;
                    if (Number.isFinite(newCost) && newCost !== currentBean.cost_per_kg) {
                        // beanApi.update does a partial (PATCH) update — only changed fields needed.
                        await updateBean.mutateAsync({
                            id: selectedBeanId,
                            cost_per_kg: newCost,
                        });
                    }
                }
                onSuccess?.(currentBean ?? null);
            } else if (tab === 'adjust' && selectedBeanId && adjustAmount) {
                const rawGrams = Math.round(parseFloat(adjustAmount) * 1000);
                if (!Number.isFinite(rawGrams) || rawGrams <= 0) return;
                const delta =
                    adjustType === 'write_off' ? -Math.abs(rawGrams) : adjustSign === '+' ? rawGrams : -rawGrams;
                const currentBean = existingBeans.find((b) => b.id === selectedBeanId);
                await insertStockEvent.mutateAsync({
                    user_id: userId,
                    bean_id: selectedBeanId,
                    delta_grams: delta,
                    event_type: adjustType,
                    note: adjustNote || null,
                    reference_id: referenceIdFor(`adjust|${selectedBeanId}|${adjustType}|${delta}|${adjustNote}`),
                });
                onSuccess?.(currentBean ?? null);
            }
            pendingAction.current = null;
            createdBean.current = null;
            newBeanId.current = null;
            onClose();
        } catch {
            // MutationCache already reported and toasted the failed mutation; the refs keep the retry idempotent.
        }
    };

    return { handleSubmit, isSubmitting };
};
