import {
    BULK_DISPATCH_CHUNK,
    type BulkDispatchInput,
    type BulkDispatchResult,
    orderDispatchApi,
    useInvalidateAfterBulkDispatch,
} from '@entities/order-dispatch';
import { useMutation } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import { type BulkDispatchProgress, runBulkDispatch } from './runBulkDispatch';

export const useBulkDispatch = (userId: string) => {
    const invalidate = useInvalidateAfterBulkDispatch(userId);
    const [progress, setProgress] = useState<BulkDispatchProgress | null>(null);
    const signal = useRef({ cancelled: false });

    const mutation = useMutation({
        meta: { feature: 'orders', silentError: true },
        mutationFn: async (input: { items: BulkDispatchInput[]; autoFulfill: boolean }) => {
            signal.current = { cancelled: false };
            setProgress({ done: 0, total: input.items.length, waiting: 0 });
            return runBulkDispatch({
                items: input.items,
                autoFulfill: input.autoFulfill,
                chunkSize: BULK_DISPATCH_CHUNK,
                send: (chunk, autoFulfill) => orderDispatchApi.dispatchBulk({ items: chunk, autoFulfill }),
                onProgress: setProgress,
                signal: signal.current,
            });
        },
        // Settled: orders before a failure did change on the platform and in stock.
        onSettled: (results?: BulkDispatchResult[]) => {
            void invalidate(!!results?.some((r) => r.fulfill?.ok));
        },
    });

    return {
        ...mutation,
        progress,
        cancel: () => {
            signal.current.cancelled = true;
        },
    };
};
