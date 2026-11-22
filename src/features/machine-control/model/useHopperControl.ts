import { i18n } from '@shared/i18n';
import { SidecarHttpError, sidecar } from '@shared/lib/sidecar';
import type { DoorProbeResult } from '@shared/types/sidecar';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';

// An uncertain delivery still consumes this wait, including after view remount or reconnect.
const attemptedWaits = new Set<string>();
export const hopperAttempted = (waitId: string) => attemptedWaits.has(waitId);
export const consumeHopperAttempt = (waitId: string) => attemptedWaits.add(waitId);

export const useHopperControl = (input: {
    waitId?: string | null;
    allowed: boolean;
    connectionEpoch?: number;
    prepareCharge?: () => (() => void) | null;
    fillClose?: { enabled: boolean; sec: number };
}) => {
    const latest = useRef(input);
    useLayoutEffect(() => {
        latest.current = input;
    }, [input]);
    const busy = useRef(false);
    const generation = useRef(0);
    const openController = useRef<AbortController | null>(null);
    const [closeError, setCloseError] = useState<string | null>(null);
    const closeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
    const closeController = useRef<AbortController | null>(null);
    const clearClose = useCallback(() => {
        if (closeTimer.current != null) clearTimeout(closeTimer.current);
        closeTimer.current = null;
        closeController.current?.abort();
        closeController.current = null;
    }, []);
    // biome-ignore lint/correctness/useExhaustiveDependencies: wait and connection replacement invalidate pending physical delivery
    useLayoutEffect(
        () => () => {
            generation.current += 1;
            openController.current?.abort();
            clearClose();
        },
        [clearClose, input.connectionEpoch, input.waitId],
    );
    useEffect(() => {
        if (!input.fillClose?.enabled) clearClose();
    }, [input.fillClose?.enabled, clearClose]);

    const openHopper = useCallback(
        async (signal?: AbortSignal, canDispatch?: () => boolean): Promise<DoorProbeResult | null> => {
            const initial = latest.current;
            if (busy.current || !initial.allowed || initial.connectionEpoch == null || signal?.aborted) return null;
            busy.current = true;
            const gen = generation.current;
            const controller = new AbortController();
            openController.current = controller;
            const deliverySignal = signal ? AbortSignal.any([signal, controller.signal]) : controller.signal;
            let charge: (() => void) | null = null;
            try {
                const response = await sidecar.doorProbe('fill_open', {
                    connectionEpoch: initial.connectionEpoch,
                    // Automation passes its dispatch check; the Open button calls with no arguments.
                    automatic: canDispatch != null,
                    signal: deliverySignal,
                    beforeDispatch: () => {
                        const current = latest.current;
                        if (
                            deliverySignal.aborted ||
                            gen !== generation.current ||
                            !current.allowed ||
                            current.waitId !== initial.waitId ||
                            current.connectionEpoch !== initial.connectionEpoch ||
                            (canDispatch && !canDispatch())
                        )
                            throw new SidecarHttpError(
                                '/door-probe',
                                409,
                                i18n.t('machines.doorProbe.hopperOpenUnavailable'),
                            );
                        charge = current.prepareCharge?.() ?? null;
                        if (!charge)
                            throw new SidecarHttpError(
                                '/door-probe',
                                409,
                                i18n.t('machines.doorProbe.hopperOpenUnavailable'),
                            );
                        if (initial.waitId) consumeHopperAttempt(initial.waitId);
                        clearClose();
                        setCloseError(null);
                    },
                });
                if (
                    response.wrote !== 1 ||
                    deliverySignal.aborted ||
                    gen !== generation.current ||
                    latest.current.waitId !== initial.waitId ||
                    latest.current.connectionEpoch !== initial.connectionEpoch
                )
                    return null;
                // Charge uses the issuing BT/time captured after authentication, immediately before fetch.
                (charge as (() => void) | null)?.();
                const close = latest.current.fillClose;
                if (close?.enabled) {
                    const controller = new AbortController();
                    closeController.current = controller;
                    closeTimer.current = setTimeout(() => {
                        closeTimer.current = null;
                        if (
                            controller.signal.aborted ||
                            !latest.current.fillClose?.enabled ||
                            latest.current.connectionEpoch !== initial.connectionEpoch
                        )
                            return;
                        void sidecar
                            .doorProbe('fill_close', {
                                connectionEpoch: initial.connectionEpoch,
                                signal: controller.signal,
                            })
                            .catch((error: unknown) => {
                                if (gen === generation.current && !controller.signal.aborted)
                                    setCloseError(
                                        error instanceof Error ? error.message : i18n.t('machines.doorProbe.failed'),
                                    );
                            });
                    }, close.sec * 1000);
                }
                return response;
            } finally {
                if (openController.current === controller) openController.current = null;
                busy.current = false;
            }
        },
        [clearClose],
    );
    const cancel = useCallback(() => {
        generation.current += 1;
        openController.current?.abort();
        clearClose();
    }, [clearClose]);
    return { openHopper, clearClose, cancel, closeError };
};
