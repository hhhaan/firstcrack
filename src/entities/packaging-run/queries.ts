import { packagingChanged } from '@shared/lib/cache-events';
import { createPayloadOpIdSlot } from '@shared/lib/payload-op-id';
import { orderKeys, SHARED_STOCK_FRESHNESS } from '@shared/lib/query-keys';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useRef } from 'react';
import { type PackagingRunInput, packagingApi } from './api';

export const usePackagingWorkOrder = (userId: string) =>
    useQuery({
        queryKey: orderKeys.packaging(userId),
        queryFn: () => packagingApi.workOrder(userId),
        enabled: !!userId,
        ...SHARED_STOCK_FRESHNESS,
    });

/** A retry after a lost response reuses the request id, so the same completion is never booked twice. */
export const useRecordPackaging = (userId: string) => {
    const qc = useQueryClient();
    const requestIds = useRef(createPayloadOpIdSlot());
    return useMutation({
        mutationFn: async (runs: PackagingRunInput[]) => {
            await packagingApi.record(userId, requestIds.current.idFor(JSON.stringify([userId, runs])), runs);
            requestIds.current.clear();
        },
        // Callers show the message; the note never reaches a report.
        meta: { silentError: true, feature: 'packaging', rpc: 'record_packaging_runs' },
        onSettled: () => packagingChanged(qc, userId),
    });
};

export const useInspectPackaging = (userId: string) => {
    const qc = useQueryClient();
    return useMutation({
        mutationFn: ({ runId, failedUnits, note }: { runId: string; failedUnits: number; note?: string }) =>
            packagingApi.inspect(runId, failedUnits, note),
        meta: { silentError: true, feature: 'packaging', rpc: 'inspect_packaging_run' },
        onSettled: () => packagingChanged(qc, userId),
    });
};
