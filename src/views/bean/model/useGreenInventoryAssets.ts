import {
    buildGreenInventoryAssets,
    type GreenInventoryAssetSummary,
    useBeanPurchaseCosts,
    useBeanStockSummaries,
} from '@entities/bean-stock-event';
import { EMPTY_ARRAY, EMPTY_OBJECT } from '@shared/lib/empty';
import type { Bean } from '@shared/types/database.types';
import { useMemo } from 'react';

const EMPTY: GreenInventoryAssetSummary = {
    lines: [],
    byBeanId: {},
    totalAssetValue: 0,
    unevaluatedCount: 0,
    evaluatedCount: 0,
};

export const useGreenInventoryAssets = (userId: string, beans: Bean[]) => {
    const { data: stockSummaries = EMPTY_OBJECT, isLoading: stockLoading } = useBeanStockSummaries(userId);
    const {
        data: purchaseCosts = EMPTY_ARRAY,
        isLoading: costsLoading,
        isError: costsError,
    } = useBeanPurchaseCosts(userId);

    const summary = useMemo(
        () => (beans.length === 0 ? EMPTY : buildGreenInventoryAssets(beans, stockSummaries, purchaseCosts)),
        [beans, stockSummaries, purchaseCosts],
    );

    return {
        summary,
        stockSummaries,
        isLoading: stockLoading || costsLoading,
        isError: costsError,
    };
};
