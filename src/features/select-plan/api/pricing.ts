import { planPricingKeys } from '@shared/lib/query-keys';
import { useQuery } from '@tanstack/react-query';
import { z } from 'zod';

const PRICING_URL = 'https://firstcrackiscoming.com/api/pricing';

const SELLABLE_PLANS = ['starter', 'pro', 'pro_plus'] as const;
export type SellablePlan = (typeof SELLABLE_PLANS)[number];

/** `monthly` is in major units (26900 KRW, 29.99 USD). A plan not sold in the country is left out. */
const planPricingSchema = z.object({
    currency: z.enum(['KRW', 'JPY', 'USD']),
    plans: z.array(z.object({ id: z.enum(SELLABLE_PLANS), monthly: z.number().positive() })).min(1),
});
export type PlanPricing = z.infer<typeof planPricingSchema>;

export const fetchPlanPricing = async (signal?: AbortSignal): Promise<PlanPricing> => {
    const res = await fetch(PRICING_URL, { credentials: 'omit', signal });
    if (!res.ok) throw Object.assign(new Error('plan pricing fetch failed'), { status: res.status });
    return planPricingSchema.parse(await res.json());
};

/**
 * The landing server picks the currency from the connection country. App language, OS locale and
 * time zone never decide it. Nothing is cached after closing, so a moved user never sees old prices.
 */
export const usePlanPricing = () =>
    useQuery({
        queryKey: planPricingKeys.all,
        queryFn: ({ signal }) => fetchPlanPricing(signal),
        staleTime: 0,
        gcTime: 0,
        retry: 1,
        meta: { feature: 'plan-pricing' },
    });

/** Fixed locale: the same currency reads the same in every app language. */
export const formatPlanPrice = (amount: number, currency: PlanPricing['currency']): string =>
    new Intl.NumberFormat('en-US', {
        style: 'currency',
        currency,
        minimumFractionDigits: Number.isInteger(amount) ? 0 : 2,
        maximumFractionDigits: 2,
    }).format(amount);
