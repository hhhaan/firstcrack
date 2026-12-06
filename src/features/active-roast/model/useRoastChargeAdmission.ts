import { useActiveWorkspace } from '@entities/organization';
import { roastChargeApi } from '@entities/roast-charge';
import {
    type BatchGateCode,
    BatchLimitError,
    isWritablePlan,
    mapServerBatchGateError,
    planChargeCap,
    useEffectivePlan,
    useRoastChargeUsage,
} from '@shared/lib/features';
import { useExpiryClock } from '@shared/lib/features/useExpiryClock';
import { logger } from '@shared/lib/logger';
import { roastChargeKeys } from '@shared/lib/query-keys';
import { isClientRefusal, retryUnlessClientRefusal } from '@shared/lib/sentry';
import { useToastStore } from '@shared/store/toast';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { formatRoastSaveError } from '../lib/saveErrorClassification';
import { enqueueRoastCharge } from './pendingRoastCharges';
import { useRoastingStore } from './status';

export type ChargeAdmission = {
    ready: boolean;
    take: () => string | null;
    starterWeightGrams?: number;
    refusalCode?: BatchGateCode;
    confirm: (sessionId: string, chargedAt: number) => void;
};

/** Reserve during preheat/wait: Charge itself must never wait for the network. */
export function useRoastChargeAdmission(preparation?: {
    machineId: string | null;
    weightGrams: number | null;
}): ChargeAdmission {
    const { workspaceOwnerId, isWorkspaceReady } = useActiveWorkspace();
    const plan = useEffectivePlan();
    const limited = planChargeCap(plan) != null;
    const starter = plan === 'starter';
    const machineId = starter ? (preparation?.machineId ?? null) : null;
    const weightGrams = starter ? (preparation?.weightGrams ?? null) : null;
    const doseReady = Boolean(machineId && weightGrams && Number.isSafeInteger(weightGrams) && weightGrams > 0);
    const writable = isWorkspaceReady && !!workspaceOwnerId && isWritablePlan(plan);
    const { data: grant } = useRoastChargeUsage(workspaceOwnerId, plan, limited && writable);
    const now = useExpiryClock(grant?.period_end);
    const endsAt = grant?.period_end ? new Date(grant.period_end).getTime() : 0;
    const waiting = useRoastingStore((s) => s.phase === 'preheating' || s.phase === 'standby');
    const qc = useQueryClient();
    const slot = useRef<{ owner: string; id: string; scope: string } | null>(null);
    const scope = JSON.stringify([workspaceOwnerId, plan, endsAt, machineId, weightGrams]);
    // Auto-detect callbacks can outlive their render. Reject an old grant before
    // passive-effect cleanup releases its slot.
    const currentAdmission = useRef({ scope, writable, waiting });
    useLayoutEffect(() => {
        currentAdmission.current = { scope, writable, waiting };
    }, [scope, writable, waiting]);
    const retryPreparation = useRef<(() => void) | null>(null);
    const available = grant ? (grant.batch_cap ?? Infinity) - grant.used_batches - grant.reserved_batches : 0;
    const previousCapacity = useRef({ owner: workspaceOwnerId, available });
    const [readyScope, setReadyScope] = useState<string | null>(null);
    const [refusal, setRefusal] = useState<{ scope: string; code: BatchGateCode } | null>(null);
    const eligible =
        limited && writable && waiting && now < endsAt && (!starter || (doseReady && grant?.plan === plan));
    const reserveRpc = starter ? 'reserve_starter_roast_charge' : 'reserve_roast_charge';
    const { mutateAsync: reserve } = useMutation({
        mutationKey: ['roast-charge', reserveRpc],
        meta: { feature: 'roast-charge', rpc: reserveRpc },
        mutationFn: async ({
            owner,
            id,
            starterDose,
        }: {
            owner: string;
            id: string;
            starterDose?: { machineId: string; weightGrams: number };
        }) => {
            try {
                if (starterDose)
                    await roastChargeApi.reserveStarter(owner, id, starterDose.machineId, starterDose.weightGrams);
                else await roastChargeApi.reserve(owner, id);
            } catch (err) {
                throw mapServerBatchGateError(err) ?? err;
            }
        },
        retry: retryUnlessClientRefusal,
    });

    useEffect(() => {
        if (!eligible) return;
        const owner = workspaceOwnerId;
        let id: string;
        let alive = true;
        let retryTimer: ReturnType<typeof setTimeout> | undefined;
        const invalidate = () => void qc.invalidateQueries({ queryKey: roastChargeKeys.all(owner) });
        const release = (reservationId: string) =>
            void roastChargeApi
                .release(owner, reservationId)
                .then(invalidate)
                .catch((err) => logger.capture(err, { feature: 'roast-charge-release' }));
        const prepare = (reservationId: string = crypto.randomUUID()) => {
            clearTimeout(retryTimer);
            retryPreparation.current = null;
            id = reservationId;
            const attemptId = id;
            const capacityAtStart = previousCapacity.current;
            void reserve({
                owner,
                id: attemptId,
                ...(starter && machineId && weightGrams && { starterDose: { machineId, weightGrams } }),
            })
                .then(() => {
                    if (!alive) {
                        release(attemptId);
                        return;
                    }
                    slot.current = { owner, id: attemptId, scope };
                    setReadyScope(scope);
                    setRefusal(null);
                    invalidate();
                })
                .catch((err) => {
                    if (alive && !isClientRefusal(err)) {
                        // The response may be lost after commit; retry the same reservation.
                        retryPreparation.current = () => prepare(attemptId);
                        retryTimer = setTimeout(() => retryPreparation.current?.(), 5000);
                        return;
                    }
                    release(attemptId);
                    if (alive) {
                        if (starter && err instanceof BatchLimitError) setRefusal({ scope, code: err.code });
                        if (
                            err instanceof BatchLimitError &&
                            [
                                'trial_event_batch_cap',
                                'trial_batch_cap',
                                'monthly_batch_cap',
                                'starter_batch_cap',
                            ].includes(err.code)
                        ) {
                            retryPreparation.current = prepare;
                            const current = previousCapacity.current;
                            // Capacity can return before the refusal reaches this device.
                            if (current.owner === owner && current.available > capacityAtStart.available) prepare();
                        }
                        useToastStore.getState().show(formatRoastSaveError(err));
                    }
                });
        };
        const retryOnline = () => retryPreparation.current?.();
        window.addEventListener('online', retryOnline);
        prepare();
        return () => {
            alive = false;
            clearTimeout(retryTimer);
            window.removeEventListener('online', retryOnline);
            setReadyScope(null);
            if (slot.current?.id === id || retryPreparation.current) {
                slot.current = null;
                release(id);
            }
            retryPreparation.current = null;
        };
    }, [eligible, workspaceOwnerId, scope, reserve, qc, machineId, weightGrams, starter]);

    useEffect(() => {
        const previous = previousCapacity.current;
        previousCapacity.current = { owner: workspaceOwnerId, available };
        // Retry only a refused preparation when capacity returns. Putting counters
        // in the reservation effect would release/re-reserve its own final slot.
        if (previous.owner === workspaceOwnerId && available > previous.available) {
            retryPreparation.current?.();
        }
    }, [workspaceOwnerId, available]);

    const take = useCallback(() => {
        const current = currentAdmission.current;
        if (
            !writable ||
            !current.writable ||
            scope !== current.scope ||
            (starter && (!doseReady || !current.waiting))
        ) {
            return null;
        }
        if (!limited) return crypto.randomUUID();
        const prepared = slot.current;
        if (!prepared || prepared.scope !== scope || Date.now() >= endsAt) return null;
        slot.current = null;
        setReadyScope(null);
        return prepared.id;
    }, [scope, endsAt, limited, writable, starter, doseReady]);

    const confirm = useCallback(
        (sessionId: string, chargedAt: number) => {
            enqueueRoastCharge({
                owner: workspaceOwnerId,
                id: sessionId,
                chargedAt: new Date(chargedAt).toISOString(),
            });
        },
        [workspaceOwnerId],
    );
    const ready = limited ? eligible && readyScope === scope : writable;
    return {
        ready,
        take,
        confirm,
        ...(ready && starter && weightGrams && { starterWeightGrams: weightGrams }),
        ...(starter && refusal?.scope === scope && { refusalCode: refusal.code }),
    };
}
