import { orderKeys, productStockKeys } from '@shared/lib/query-keys';
import { type QueryClient, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { Product, ProductChannelSkuInsert, ProductInsert, ProductUpdate } from './api';
import { productApi, productChannelSkuApi } from './api';

export const productKeys = {
    all: (userId: string) => ['products', userId] as const,
    channelSkus: (userId: string) => ['products', userId, 'channel-skus'] as const,
};

/** Roasting requirements are computed from product rows, so every product write makes them stale. */
const invalidateRequirements = (qc: QueryClient, userId: string) =>
    qc.invalidateQueries({ queryKey: orderKeys.requirements(userId) });

export const useProducts = (userId: string) =>
    useQuery({
        queryKey: productKeys.all(userId),
        queryFn: () => productApi.list(userId),
        enabled: !!userId,
    });

export const useCreateProduct = (userId: string) => {
    const qc = useQueryClient();
    return useMutation({
        mutationFn: (product: ProductInsert) => productApi.create(product),
        meta: { feature: 'products', table: 'products' },
        onSuccess: () => {
            void qc.invalidateQueries({ queryKey: productKeys.all(userId) });
            void invalidateRequirements(qc, userId);
        },
    });
};

export const useUpdateProduct = (userId: string) => {
    const qc = useQueryClient();
    return useMutation({
        mutationFn: ({ id, patch }: { id: string; patch: ProductUpdate }) => productApi.update(id, patch),
        meta: { feature: 'products', table: 'products' },
        onSuccess: (updated: Product) => {
            qc.setQueryData<Product[]>(productKeys.all(userId), (prev) =>
                prev?.map((p) => (p.id === updated.id ? updated : p)),
            );
            // Net weight, yield, bean/blend and archive/restore all feed the green requirements.
            void invalidateRequirements(qc, userId);
        },
    });
};

export const useDeleteProduct = (userId: string) => {
    const qc = useQueryClient();
    return useMutation({
        mutationFn: productApi.delete,
        meta: { feature: 'products', rpc: 'remove_product' },
        onSuccess: (result, id) => {
            void qc.invalidateQueries({ queryKey: productKeys.all(userId) });
            void invalidateRequirements(qc, userId);
            // An archived product keeps its balance and shows in the archived view.
            if (result === 'archived') return;
            const stockKey = productStockKeys.byUser(userId);
            qc.setQueryData<Record<string, number>>(stockKey, (prev) => {
                if (!prev || !(id in prev)) return prev;
                const next = { ...prev };
                delete next[id];
                return next;
            });
        },
    });
};

export const useProductChannelSkus = (userId: string) =>
    useQuery({
        queryKey: productKeys.channelSkus(userId),
        queryFn: () => productChannelSkuApi.list(userId),
        enabled: !!userId,
    });

export const useUpsertProductChannelSku = (userId: string) => {
    const qc = useQueryClient();
    return useMutation({
        mutationFn: (row: ProductChannelSkuInsert) => productChannelSkuApi.upsert(row),
        meta: { silentError: true, feature: 'products', table: 'product_channel_skus' },
        onSuccess: () => qc.invalidateQueries({ queryKey: productKeys.channelSkus(userId) }),
    });
};

export const useDeleteProductChannelSku = (userId: string) => {
    const qc = useQueryClient();
    return useMutation({
        mutationFn: productChannelSkuApi.delete,
        meta: { feature: 'products', table: 'product_channel_skus' },
        onSuccess: () => qc.invalidateQueries({ queryKey: productKeys.channelSkus(userId) }),
    });
};
