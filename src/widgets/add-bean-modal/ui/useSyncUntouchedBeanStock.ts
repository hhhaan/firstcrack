import type { StockSummary } from '@entities/bean-stock-event';
import type { Bean } from '@shared/types/database.types';
import { useEffect, useRef } from 'react';
import type { UseFormGetValues, UseFormSetValue } from 'react-hook-form';
import { beanStockKg } from '../lib/bean-form-values';
import type { BeanForm } from '../lib/schema';

type Params = {
    /** The bean the form was opened on, or null when the form started empty. */
    bean: Bean | null;
    stockSummaries: Record<string, StockSummary>;
    getValues: UseFormGetValues<BeanForm>;
    setValue: UseFormSetValue<BeanForm>;
};

/**
 * Stock summaries can arrive or refresh after the form opened. Follow them while the stock field
 * still shows the value this hook last put there; once the user types another value, leave it alone.
 */
export const useSyncUntouchedBeanStock = ({ bean, stockSummaries, getValues, setValue }: Params) => {
    const stock = beanStockKg(bean, stockSummaries);
    const shown = useRef(stock);
    useEffect(() => {
        if (!bean || stock === shown.current || getValues('stock') !== shown.current) return;
        setValue('stock', stock);
        shown.current = stock;
    }, [bean, stock, getValues, setValue]);
};
