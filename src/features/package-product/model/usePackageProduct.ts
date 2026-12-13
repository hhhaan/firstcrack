import { useActiveWorkspace } from '@entities/organization';
import { type Product, productApi, productKeys } from '@entities/product';
import { productStockEventApi, productStockKeys } from '@entities/product-stock-event';
import { ensureRoastedStock, type RoastedStockSummary, roastedStockKeys } from '@entities/roasted-stock-event';
import { createPayloadOpIdSlot } from '@shared/lib/payload-op-id';
import { orderKeys } from '@shared/lib/query-keys';
import { type QueryClient, useMutation, useQueryClient } from '@tanstack/react-query';
import { useRef } from 'react';
import { buildPackagingEvents } from '../lib/buildPackagingEvents';

export interface PackageProductParams {
    productId: string;
    units: number;
    note?: string;
}

type PackagingMutationParams = PackageProductParams & { roastedGramsBefore?: number };

type ProductSource = Pick<Product, 'id' | 'bean_id' | 'blend_id' | 'net_weight_grams'>;

async function resolveProduct(qc: QueryClient, userId: string, productId: string) {
    const cached = qc.getQueryData<Product[]>(productKeys.all(userId))?.find((p) => p.id === productId);
    if (cached) {
        return {
            id: cached.id,
            bean_id: cached.bean_id,
            blend_id: cached.blend_id,
            net_weight_grams: cached.net_weight_grams,
        } satisfies ProductSource;
    }
    const row = await productApi.get(productId);
    return {
        id: row.id,
        bean_id: row.bean_id,
        blend_id: row.blend_id,
        net_weight_grams: row.net_weight_grams,
    };
}

/** 포장 입고: 완제품 +units, 벌크 원두 −units×net_weight. 서버는 부족 재고를 막지 않고(음수 허용), 클라이언트가 shortage만 경고. */
export const usePackageProduct = () => {
    const qc = useQueryClient();
    const { workspaceOwnerId, isWorkspaceReady } = useActiveWorkspace();
    // H5: a retry of the same packaging reuses its opId so the partial unique no-ops it; packaging a
    // different product or count gets a new id, or the server would drop it as a duplicate.
    const opIds = useRef(createPayloadOpIdSlot());

    const mutation = useMutation({
        meta: { feature: 'inventory', rpc: 'insert_packaging_op' },
        mutationFn: async ({ productId, units, note, roastedGramsBefore }: PackagingMutationParams) => {
            if (!isWorkspaceReady || !workspaceOwnerId) throw new Error('Workspace is still loading');

            const product = await resolveProduct(qc, workspaceOwnerId, productId);
            const opId = opIds.current.idFor(JSON.stringify([workspaceOwnerId, productId, units, note ?? '']));
            const { productEvents, roastedEvents } = buildPackagingEvents({
                userId: workspaceOwnerId,
                productId,
                units,
                netWeightGrams: product.net_weight_grams,
                beanId: product.bean_id,
                blendId: product.blend_id,
                opId,
                note,
            });

            // 경고용 부족량 — RQ 캐시 우선, miss 시 RPC 1회
            let shortageGrams: number | null = null;
            if (roastedEvents.length > 0) {
                const stock = await ensureRoastedStock(qc, workspaceOwnerId);
                const key = product.blend_id ? `blend:${product.blend_id}` : `bean:${product.bean_id}`;
                const have = roastedGramsBefore ?? stock[key]?.grams ?? 0;
                const need = units * product.net_weight_grams;
                if (have < need) shortageGrams = need - have;
            }

            await productStockEventApi.insertPackagingOp(productEvents, roastedEvents);
            opIds.current.clear();

            return { ownerId: workspaceOwnerId, product, units, shortageGrams };
        },
        onMutate: async ({ productId, units }) => {
            if (!workspaceOwnerId) return;
            const ownerId = workspaceOwnerId;
            const product = qc.getQueryData<Product[]>(productKeys.all(ownerId))?.find((p) => p.id === productId);

            await qc.cancelQueries({ queryKey: productStockKeys.byUser(ownerId) });
            await qc.cancelQueries({ queryKey: roastedStockKeys.byUser(ownerId) });

            const prevProductStock = qc.getQueryData<Record<string, number>>(productStockKeys.byUser(ownerId));
            const prevRoasted = qc.getQueryData<Record<string, RoastedStockSummary>>(roastedStockKeys.byUser(ownerId));

            qc.setQueryData<Record<string, number>>(productStockKeys.byUser(ownerId), (prev) => ({
                ...(prev ?? {}),
                [productId]: (prev?.[productId] ?? 0) + units,
            }));

            if (product && (product.bean_id || product.blend_id)) {
                const key = product.blend_id ? `blend:${product.blend_id}` : `bean:${product.bean_id}`;
                const need = units * product.net_weight_grams;
                qc.setQueryData<Record<string, RoastedStockSummary>>(roastedStockKeys.byUser(ownerId), (prev) => {
                    if (!prev) return prev;
                    const cur = prev[key] ?? { grams: 0, hasEstimate: false };
                    return { ...prev, [key]: { ...cur, grams: cur.grams - need } };
                });
            }

            return { ownerId, prevProductStock, prevRoasted };
        },
        onError: (_err, _vars, ctx) => {
            if (!ctx) return;
            if (ctx.prevProductStock !== undefined) {
                qc.setQueryData(productStockKeys.byUser(ctx.ownerId), ctx.prevProductStock);
            }
            if (ctx.prevRoasted !== undefined) {
                qc.setQueryData(roastedStockKeys.byUser(ctx.ownerId), ctx.prevRoasted);
            }
        },
        onSettled: (_data, _err, _vars, ctx) => {
            const ownerId = ctx?.ownerId ?? workspaceOwnerId;
            if (!ownerId) return;
            void qc.invalidateQueries({ queryKey: productStockKeys.byUser(ownerId) });
            void qc.invalidateQueries({ queryKey: roastedStockKeys.byUser(ownerId) });
            void qc.invalidateQueries({ queryKey: orderKeys.requirements(ownerId) });
        },
    });

    return {
        packageProduct: async (p: PackageProductParams) => {
            const product = qc
                .getQueryData<Product[]>(productKeys.all(workspaceOwnerId))
                ?.find((product) => product.id === p.productId);
            const stock = qc.getQueryData<Partial<Record<string, RoastedStockSummary>>>(
                roastedStockKeys.byUser(workspaceOwnerId),
            );
            const key = product?.blend_id
                ? `blend:${product.blend_id}`
                : product?.bean_id
                  ? `bean:${product.bean_id}`
                  : null;
            // onMutate deducts cached bulk before mutationFn runs; warnings use the pre-submit balance.
            const roastedGramsBefore = key && stock ? (stock[key]?.grams ?? 0) : undefined;
            const { shortageGrams } = await mutation.mutateAsync({ ...p, roastedGramsBefore });
            return { shortageGrams };
        },
        isPending: mutation.isPending,
    };
};
