import { z } from 'zod';

export type OrderLineDraft = { productId: string; quantity: string };

/** Manual order line qty: integer ≥ 1. Matches `order_lines.quantity` CHECK and create_order. */
export const orderLineQuantitySchema = z.coerce.number().int().min(1);

export function parseOrderLineQuantity(raw: string): number | null {
    const result = orderLineQuantitySchema.safeParse(raw);
    return result.success ? result.data : null;
}

/** Every line needs qty ≥ 1 and at least one line needs a product. Blank-product rows are dropped on submit. */
const buildOrderLinesSchema = (quantityMessage?: string) =>
    z
        .array(
            z.object({
                productId: z.string(),
                quantity: z.string().refine((raw) => parseOrderLineQuantity(raw) !== null, quantityMessage),
            }),
        )
        .refine((lines) => lines.some((l) => l.productId));

/** Submit only when every line has qty ≥ 1 and at least one product is picked. */
export function canSubmitOrderLines(lines: OrderLineDraft[]): boolean {
    return buildOrderLinesSchema().safeParse(lines).success;
}

export const buildOrderFormSchema = (t: (key: string) => string) =>
    z.object({
        buyer: z.string(),
        lines: buildOrderLinesSchema(t('orders.order.quantityMin')),
    });

export type OrderForm = z.infer<ReturnType<typeof buildOrderFormSchema>>;
