import { i18n } from '@shared/i18n';
import { sidecarErrorText } from '@shared/lib/sidecarErrorText';
import { useToastStore } from '@shared/store/toast';
import { useRef, useState } from 'react';
import { useTemperatureSetpoint } from '../api/useTemperatureSetpoint';

/**
 * Air SV as a chip/scale channel. One write in flight; rapid ± clicks send only the last value after it lands.
 * Replay and the heater sender never touch it. The value shown comes from the machine's SV readback.
 */
export function useTemperatureSetpointChannel(connectionEpoch: number | null) {
    const mutation = useTemperatureSetpoint();
    const [sent, setSent] = useState<{ epoch: number; sv: number } | null>(null);
    const pick = useRef<number | null>(null);
    const queued = useRef<number | null>(null);
    const inFlight = useRef(false);

    const send = (sv: number, epoch: number) => {
        if (inFlight.current) {
            queued.current = sv;
            return;
        }
        inFlight.current = true;
        mutation
            .mutateAsync({ sv, connectionEpoch: epoch })
            .catch((err: unknown) => {
                useToastStore.getState().show(sidecarErrorText(err, i18n.t('machines.control.sendFailed')), 'error');
            })
            .finally(() => {
                inFlight.current = false;
                const next = queued.current;
                queued.current = null;
                if (next != null && next !== sv) send(next, epoch);
            });
    };

    return {
        value: sent != null && sent.epoch === connectionEpoch ? sent.sv : undefined,
        onChange: (sv: number) => {
            if (connectionEpoch == null) return;
            pick.current = sv;
            setSent({ epoch: connectionEpoch, sv });
        },
        onCommit: () => {
            if (connectionEpoch == null || pick.current == null) return;
            send(pick.current, connectionEpoch);
        },
    };
}
