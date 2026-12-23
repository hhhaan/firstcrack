import { useUpdateBean } from '@entities/bean/queries';
import type { BeanStockEvent } from '@entities/bean-stock-event';
import { beanStockEventApi, useInsertStockEvent, useUndoStockEvent } from '@entities/bean-stock-event';
import { formatKg } from '@shared/lib/format';
import { purchasedAt } from '@shared/lib/purchase-date';
import { useActionReference } from '@shared/lib/useActionReference';
import { useToastStore } from '@shared/store/toast';
import type { Bean } from '@shared/types/database.types';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';

/** Purchases, counts and write-offs entered by hand in the panel. Each resolves true once saved, false on failure. */
export const useManualStock = (bean: Bean) => {
    const { t } = useTranslation();
    const [saving, setSaving] = useState(false);
    const updateBean = useUpdateBean(bean.user_id);
    const insertEvent = useInsertStockEvent();
    const undoEvent = useUndoStockEvent();
    const { referenceIdFor, done } = useActionReference();

    const offerUndo = (message: string, event: BeanStockEvent, restoreCost?: () => Promise<unknown>) =>
        useToastStore.getState().show(message, 'success', {
            label: t('common.undo'),
            onSelect: () => {
                // The global mutation toast reports a failure; the price goes back only once the purchase is gone.
                undoEvent.mutateAsync(event).then(restoreCost, () => {});
            },
        });

    const save = async (write: () => Promise<void>): Promise<boolean> => {
        if (saving) return false;
        setSaving(true);
        try {
            await write();
            done();
            return true;
        } catch {
            // Reported by the global mutation toast. The reference id survives, so a retry cannot book twice.
            return false;
        } finally {
            setSaving(false);
        }
    };

    const restock = (grams: number, cost: number | null, day: Date) =>
        save(async () => {
            const createdAt = purchasedAt(day);
            const event = await insertEvent.mutateAsync({
                user_id: bean.user_id,
                bean_id: bean.id,
                delta_grams: grams,
                event_type: 'purchase',
                cost_per_kg: cost,
                reference_id: referenceIdFor(`restock|${grams}|${cost}|${day.toDateString()}`),
                ...(createdAt && { created_at: createdAt }),
            });
            const previousCost = bean.cost_per_kg;
            const costChanged = cost != null && cost !== previousCost;
            if (costChanged) await updateBean.mutateAsync({ id: bean.id, cost_per_kg: cost });
            offerUndo(
                t('beanDetail.restockForm.done', { kg: formatKg(grams) }),
                event,
                costChanged ? () => updateBean.mutateAsync({ id: bean.id, cost_per_kg: previousCost }) : undefined,
            );
        });

    const insertAdjustment = (type: 'adjustment' | 'write_off', delta: number, note: string) =>
        insertEvent.mutateAsync({
            user_id: bean.user_id,
            bean_id: bean.id,
            delta_grams: delta,
            event_type: type,
            note: note || null,
            reference_id: referenceIdFor(`${type}|${delta}|${note}`),
        });

    /** Books the difference between the counted weight and the ledger as it stands now, not as it was cached. */
    const setCounted = (grams: number, note: string) =>
        save(async () => {
            const { currentGrams } = await beanStockEventApi.getStockSummary(bean.id);
            const message = t('beanDetail.adjustForm.countedDone', { kg: formatKg(grams) });
            if (grams === currentGrams) {
                useToastStore.getState().show(message, 'success');
                return;
            }
            offerUndo(message, await insertAdjustment('adjustment', grams - currentGrams, note));
        });

    const writeOff = (grams: number, note: string) =>
        save(async () => {
            offerUndo(
                t('beanDetail.adjustForm.writeOffDone', { kg: formatKg(grams) }),
                await insertAdjustment('write_off', -grams, note),
            );
        });

    return { saving, restock, setCounted, writeOff };
};
