import type { StockSummary } from '@entities/bean-stock-event';
import type { Bean } from '@shared/types/database.types';
import { type BeanForm, EMPTY_BEAN_FORM } from './schema';

/** Effective stock of a saved bean in kg, as the stock field shows it. Empty for an unsaved bean. */
export const beanStockKg = (bean: Bean | null, stockSummaries: Record<string, StockSummary>): string =>
    bean?.id ? ((stockSummaries[bean.id]?.effectiveGrams ?? 0) / 1000).toString() : '';

/** Form values the bean form opens with: the given bean, or an empty form. */
export const beanFormDefaults = (bean: Bean | null, stock: string): BeanForm =>
    bean
        ? {
              name: bean.name ?? '',
              origin: bean.origin ?? '',
              region: bean.region ?? '',
              farm: bean.farm ?? '',
              process: bean.process ?? 'Washed',
              variety: bean.variety ?? '',
              altitude: bean.altitude_masl?.toString() ?? '',
              stock,
              capacity: bean.capacity_grams ? (bean.capacity_grams / 1000).toString() : '5',
              costPerKg: bean.cost_per_kg?.toString() ?? '',
              tastingNotes: bean.tasting_notes ?? '',
          }
        : EMPTY_BEAN_FORM;
