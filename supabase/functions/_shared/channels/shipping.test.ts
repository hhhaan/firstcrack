import { describe, expect, it } from 'vitest';
import { mergeNaverOrdersByOrderId } from './naver-order.ts';
import { cafe24Shipping, naverShipping, shippingRow } from './shipping.ts';
import type { CanonicalOrder } from './types.ts';

describe('cafe24Shipping', () => {
    it('reads the first receiver', () => {
        expect(
            cafe24Shipping({
                receivers: [
                    {
                        name: '홍길동',
                        phone: '02-000-0000',
                        cellphone: '010-0000-0000',
                        zipcode: '04524',
                        address1: '서울 중구 세종대로 110',
                        address2: '3층',
                        shipping_message: '문 앞',
                    },
                ],
            }),
        ).toEqual({
            recipientName: '홍길동',
            phone: '02-000-0000',
            mobile: '010-0000-0000',
            zipcode: '04524',
            address1: '서울 중구 세종대로 110',
            address2: '3층',
            message: '문 앞',
        });
    });

    it('returns null without receivers or with only blanks', () => {
        expect(cafe24Shipping({})).toBeNull();
        expect(cafe24Shipping({ receivers: [{ name: ' ', address1: '' }] })).toBeNull();
    });
});

describe('naverShipping', () => {
    it('maps shippingAddress and memo', () => {
        const s = naverShipping({
            shippingAddress: {
                name: '김',
                tel1: '010-1',
                tel2: '02-2',
                zipCode: '1',
                baseAddress: 'a',
                detailedAddress: 'b',
            },
            shippingMemo: 'm',
        });
        expect(s).toMatchObject({ recipientName: '김', mobile: '010-1', phone: '02-2', address1: 'a', message: 'm' });
    });

    it('keeps the first recipient when product orders merge', () => {
        const part = (id: string, shipping: CanonicalOrder['shipping']): CanonicalOrder => ({
            platformOrderId: 'O1',
            status: 'paid',
            orderedAt: '2026-12-20T00:00:00Z',
            buyerName: null,
            currency: 'KRW',
            totalAmount: 1,
            lines: [
                {
                    platformLineId: id,
                    platformProductId: null,
                    platformVariantId: null,
                    title: 't',
                    quantity: 1,
                    unitPrice: 1,
                    status: 'active',
                },
            ],
            shipping,
            raw: {},
        });
        const recipient = naverShipping({ shippingAddress: { name: '김' } });
        const [merged] = mergeNaverOrdersByOrderId([part('a', null), part('b', recipient)]);
        expect(merged.shipping).toEqual(recipient);
    });
});

describe('shippingRow', () => {
    it('maps to order_shipping columns', () => {
        const row = shippingRow('o', 'u', {
            recipientName: 'n',
            phone: null,
            mobile: 'm',
            zipcode: null,
            address1: 'a',
            address2: null,
            message: null,
        });
        expect(row).toMatchObject({ order_id: 'o', user_id: 'u', recipient_name: 'n', mobile: 'm', address1: 'a' });
    });
});

describe('persistOrderShipping', () => {
    it('upserts recipients for the orders just written, keyed by order id', async () => {
        const { persistOrderShipping } = await import('./normalize.ts');
        const upserts: unknown[] = [];
        const supabase = {
            from: (table: string) =>
                table === 'orders'
                    ? {
                          select: () => ({
                              eq: () => ({
                                  eq: () => ({
                                      in: () =>
                                          Promise.resolve({
                                              data: [{ id: 'uuid-1', platform_order_id: 'O1' }],
                                              error: null,
                                          }),
                                  }),
                              }),
                          }),
                      }
                    : {
                          upsert: (rows: unknown[], opts: unknown) => {
                              upserts.push({ rows, opts });
                              return Promise.resolve({ error: null });
                          },
                      },
        } as unknown as Parameters<typeof persistOrderShipping>[0];
        const shipping = cafe24Shipping({ receivers: [{ name: '홍', address1: '서울' }] });
        await persistOrderShipping(supabase, { userId: 'u', connectionId: 'c', platform: 'cafe24' }, [
            { platformOrderId: 'O1', shipping } as CanonicalOrder,
            { platformOrderId: 'O2', shipping: null } as CanonicalOrder,
        ]);
        expect(upserts).toEqual([
            {
                rows: [
                    expect.objectContaining({
                        order_id: 'uuid-1',
                        user_id: 'u',
                        recipient_name: '홍',
                        address1: '서울',
                    }),
                ],
                opts: { onConflict: 'order_id' },
            },
        ]);
    });
});

describe('recipient stays out of orders.raw', () => {
    it('cafe24 mapper keeps shipping but strips receivers from raw', async () => {
        const { mapCafe24Order } = await import('./cafe24.ts');
        const mapped = mapCafe24Order({
            order_id: 'O1',
            paid: 'T',
            items: [{ order_item_code: 'L1', product_no: 1, quantity: 1 }],
            receivers: [{ name: '홍', address1: '서울' }],
        });
        expect(mapped?.shipping?.recipientName).toBe('홍');
        expect(mapped?.raw).not.toHaveProperty('receivers');
        expect(JSON.stringify(mapped?.raw)).not.toContain('서울');
    });

    it('naver strip removes address and memo with or without the productOrder wrapper', async () => {
        const { withoutNaverRecipient } = await import('./shipping.ts');
        const wrapped = withoutNaverRecipient({
            order: { orderId: 'O' },
            productOrder: { productOrderId: 'P', shippingAddress: { name: '김' }, shippingMemo: 'm' },
        });
        expect(JSON.stringify(wrapped)).not.toMatch(/shippingAddress|shippingMemo/);
        expect(wrapped).toMatchObject({ productOrder: { productOrderId: 'P' } });
        const flat = withoutNaverRecipient({ productOrderId: 'P', shippingAddress: { name: '김' } });
        expect(flat).toEqual({ productOrderId: 'P' });
    });
});

describe('cafe24 embed=receivers fallback', () => {
    it('retries once without receivers on 400 and remembers it', async () => {
        const { getWithReceiversFallback, Cafe24HttpError } = await import('./cafe24.ts');
        const state = { receivers: true };
        const embeds: string[] = [];
        const call = async (embed: string) => {
            embeds.push(embed);
            if (embed.includes('receivers')) throw new Cafe24HttpError(400, 'cafe24 /orders 400');
            return { orders: [] };
        };
        await expect(getWithReceiversFallback(state, call)).resolves.toEqual({ orders: [] });
        await getWithReceiversFallback(state, call);
        expect(embeds).toEqual(['items,buyer,receivers', 'items,buyer', 'items,buyer']);
        expect(state.receivers).toBe(false);
    });

    it('does not swallow auth or server errors', async () => {
        const { getWithReceiversFallback, Cafe24HttpError } = await import('./cafe24.ts');
        const state = { receivers: true };
        await expect(
            getWithReceiversFallback(state, async () => {
                throw new Cafe24HttpError(500, 'boom');
            }),
        ).rejects.toThrow('boom');
        expect(state.receivers).toBe(true);
    });
});
