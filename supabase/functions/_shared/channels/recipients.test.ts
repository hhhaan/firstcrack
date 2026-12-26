import { describe, expect, it } from 'vitest';
import {
    cafe24RecipientFromReceivers,
    mergeNaverRecipients,
    naverRecipientFromDetail,
    shopifyRecipientFromNode,
} from './recipients.ts';

describe('naverRecipientFromDetail', () => {
    it('reads the shipping address of a product order', () => {
        expect(
            naverRecipientFromDetail({
                order: { orderId: 'O1' },
                productOrder: {
                    productOrderId: 'P1',
                    shippingMemo: '문 앞',
                    shippingAddress: {
                        name: '받는이',
                        tel1: '010-0000-0000',
                        tel2: '',
                        zipCode: '12345',
                        baseAddress: '서울시 어딘가 1',
                        detailedAddress: '101호',
                    },
                },
            }),
        ).toEqual({
            platformOrderId: 'O1',
            name: '받는이',
            phone: '010-0000-0000',
            phone2: '',
            zipCode: '12345',
            address: '서울시 어딘가 1 101호',
            message: '문 앞',
        });
    });

    it('returns null without an order id', () => {
        expect(naverRecipientFromDetail({ productOrder: {} })).toBeNull();
        expect(naverRecipientFromDetail(null)).toBeNull();
    });

    it('keeps one recipient per order, preferring one with a name', () => {
        const merged = mergeNaverRecipients([
            { order: { orderId: 'O1' }, productOrder: { shippingAddress: {} } },
            { order: { orderId: 'O1' }, productOrder: { shippingAddress: { name: 'A', baseAddress: 'x' } } },
            { order: { orderId: 'O1' }, productOrder: { shippingAddress: { name: 'B', baseAddress: 'y' } } },
        ]);
        expect(merged.size).toBe(1);
        expect(merged.get('O1')?.name).toBe('A');
    });
});

describe('cafe24RecipientFromReceivers', () => {
    it('prefers the mobile number and the full address', () => {
        expect(
            cafe24RecipientFromReceivers('C1', {
                receivers: [
                    {
                        name: '받는이',
                        phone: '02-000-0000',
                        cellphone: '010-1111-2222',
                        zipcode: '54321',
                        address1: '부산시 어딘가',
                        address2: '2층',
                        address_full: '부산시 어딘가 2층',
                        shipping_message: '경비실',
                    },
                ],
            }),
        ).toEqual({
            platformOrderId: 'C1',
            name: '받는이',
            phone: '010-1111-2222',
            phone2: '02-000-0000',
            zipCode: '54321',
            address: '부산시 어딘가 2층',
            message: '경비실',
        });
    });

    it('joins address parts when address_full is missing', () => {
        expect(
            cafe24RecipientFromReceivers('C1', { receivers: [{ name: 'n', phone: '1', address1: 'a', address2: 'b' }] })
                ?.address,
        ).toBe('a b');
    });

    it('returns null without receivers', () => {
        expect(cafe24RecipientFromReceivers('C1', { receivers: [] })).toBeNull();
        expect(cafe24RecipientFromReceivers('C1', {})).toBeNull();
    });
});

describe('shopifyRecipientFromNode', () => {
    it('reads the shipping address without repeating the region', () => {
        expect(
            shopifyRecipientFromNode('S1', {
                id: 'gid://shopify/Order/S1',
                note: '부재시 문앞',
                shippingAddress: {
                    name: '받는분',
                    phone: '+82 10-1234-5678',
                    zip: '06000',
                    province: '서울',
                    city: '강남구',
                    address1: '서울 강남구 테헤란로 1',
                    address2: '3층',
                },
            }),
        ).toEqual({
            platformOrderId: 'S1',
            name: '받는분',
            phone: '+82 10-1234-5678',
            phone2: '',
            zipCode: '06000',
            address: '서울 강남구 테헤란로 1 3층',
            message: '부재시 문앞',
        });
    });

    it('returns null when the address is redacted', () => {
        expect(shopifyRecipientFromNode('S1', { id: 'x', shippingAddress: null })).toBeNull();
        expect(shopifyRecipientFromNode('S1', null)).toBeNull();
    });
});
