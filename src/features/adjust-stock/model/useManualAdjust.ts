import { useActiveWorkspace } from '@entities/organization';
import { productStockEventApi } from '@entities/product-stock-event';
import { roastedStockEventApi } from '@entities/roasted-stock-event';
import { useToastStore } from '@shared/store/toast';
import { useState } from 'react';
import type { AdjustStockSign, AdjustStockType } from '../lib/signedDelta';
import { useAdjustStock } from './useAdjustStock';

export type AdjustTarget =
    | { kind: 'product'; productId: string }
    | { kind: 'roasted'; beanId: string | null; blendId: string | null };

/** Counts and write-offs typed into a side panel. Amounts are bags or grams. Each resolves true once saved. */
export const useManualAdjust = (target: AdjustTarget) => {
    const { workspaceOwnerId } = useActiveWorkspace();
    const { mutateAsync } = useAdjustStock();
    const [saving, setSaving] = useState(false);

    const book = (type: AdjustStockType, sign: AdjustStockSign, amount: number, note: string) =>
        mutateAsync(
            target.kind === 'product'
                ? { ...target, type, sign, units: amount, note }
                : { ...target, type, sign, grams: amount, note },
        );

    /** The ledger as it stands now, not as it was cached. */
    const latest = async () => {
        if (target.kind === 'product') {
            return (await productStockEventApi.getStockByUser(workspaceOwnerId))[target.productId] ?? 0;
        }
        const key = target.blendId ? `blend:${target.blendId}` : `bean:${target.beanId}`;
        return (await roastedStockEventApi.getUserRoastedStock(workspaceOwnerId))[key]?.grams ?? 0;
    };

    const save = async (write: () => Promise<unknown>, message: string) => {
        if (saving) return false;
        setSaving(true);
        try {
            await write();
            useToastStore.getState().show(message, 'success');
            return true;
        } catch {
            // Reported by the global mutation toast; the form stays open for a retry.
            return false;
        } finally {
            setSaving(false);
        }
    };

    const setCounted = (counted: number, note: string, message: string) =>
        save(async () => {
            const delta = counted - (await latest());
            if (delta !== 0) await book('adjustment', delta < 0 ? '-' : '+', Math.abs(delta), note);
        }, message);

    const writeOff = (amount: number, note: string, message: string) =>
        save(() => book('write_off', '-', amount, note), message);

    return { saving, setCounted, writeOff };
};
