import { useCreateBean, useUpdateBean } from '@entities/bean/queries';
import { stockEventKeys, useInsertStockEvent } from '@entities/bean-stock-event';
import { sanitizeDecimal } from '@shared/lib/format';
import { purchaseDateKey, purchasedAt } from '@shared/lib/purchase-date';
import { useActionReference } from '@shared/lib/useActionReference';
import { useToastStore } from '@shared/store/toast';
import type { Bean } from '@shared/types/database.types';
import { useQueryClient } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { BeanForm } from '../lib/schema';

/** Bag size is no longer asked; the column still needs a value. */
const DEFAULT_CAPACITY_GRAMS = 5000;

interface UseSaveBeanParams {
    userId: string;
    /** null = add a new bean. */
    bean: Bean | null;
    onAdded: (bean: Bean) => void;
    onClose: () => void;
}

const toFields = (form: BeanForm) => {
    const cost = Number.parseFloat(sanitizeDecimal(form.costPerKg));
    return {
        name: form.name.trim(),
        origin: form.origin.trim() || null,
        region: form.region.trim() || null,
        farm: form.farm.trim() || null,
        process: form.process.trim() || null,
        variety: form.variety.trim() || null,
        altitude_masl: form.altitude ? Number.parseInt(form.altitude, 10) : null,
        cost_per_kg: Number.isFinite(cost) ? cost : null,
        vendor: form.vendor.trim() || null,
        tasting_notes: form.tastingNotes.trim() || null,
    };
};

export const useSaveBean = ({ userId, bean, onAdded, onClose }: UseSaveBeanParams) => {
    const { t } = useTranslation();
    const createBean = useCreateBean(userId);
    const updateBean = useUpdateBean(userId);
    const insertStockEvent = useInsertStockEvent();
    const qc = useQueryClient();
    const [saving, setSaving] = useState(false);
    const submitting = useRef(false);
    const { referenceIdFor, done } = useActionReference();
    // A failed submit can still have committed. The retry reuses the bean it already created, and the
    // client-chosen id makes a create whose response was lost converge on the same row.
    const createdBean = useRef<Bean | null>(null);
    const newBeanId = useRef<string | null>(null);

    const add = async (form: BeanForm): Promise<Bean> => {
        const fields = toFields(form);
        const purchase_date = purchaseDateKey(form.purchasedOn);
        const stockGrams = Math.round(Number.parseFloat(form.stock) * 1000) || 0;
        newBeanId.current ??= crypto.randomUUID();
        const added = createdBean.current
            ? await updateBean.mutateAsync({ id: createdBean.current.id, ...fields, purchase_date })
            : await createBean.mutateAsync({
                  id: newBeanId.current,
                  user_id: userId,
                  ...fields,
                  capacity_grams: DEFAULT_CAPACITY_GRAMS,
                  purchase_date,
              });
        createdBean.current = added;
        if (stockGrams > 0) {
            const createdAt = purchasedAt(form.purchasedOn);
            await insertStockEvent.mutateAsync({
                user_id: userId,
                bean_id: added.id,
                delta_grams: stockGrams,
                event_type: 'purchase',
                reference_id: referenceIdFor(`new|${added.id}|${stockGrams}`),
                cost_per_kg: added.cost_per_kg,
                ...(createdAt && { created_at: createdAt }),
            });
        } else {
            // The bean list shows stock as unknown until the summaries include this bean.
            void qc.invalidateQueries({ queryKey: stockEventKeys.summariesRoot });
        }
        return added;
    };

    const save = async (form: BeanForm) => {
        if (submitting.current) return;
        submitting.current = true;
        setSaving(true);
        try {
            if (bean) {
                await updateBean.mutateAsync({ id: bean.id, ...toFields(form) });
                useToastStore.getState().show(t('addBeanModal.saved'), 'success');
            } else {
                onAdded(await add(form));
                useToastStore.getState().show(t('addBeanModal.added'), 'success');
            }
            done();
            createdBean.current = null;
            newBeanId.current = null;
            onClose();
        } catch {
            // MutationCache already reported and toasted the failed mutation; the refs keep the retry idempotent.
        } finally {
            submitting.current = false;
            setSaving(false);
        }
    };

    return { save, saving };
};
