import { sidecar } from '@shared/lib/sidecar';
import { useMutation } from '@tanstack/react-query';

/** A manual write only: no retries or replay ownership. Live SV arrives through temperature polling. */
export const useTemperatureSetpoint = () =>
    useMutation({
        mutationFn: ({ sv, connectionEpoch }: { sv: number; connectionEpoch: number }) =>
            sidecar.setTemperatureSetpoint(sv, connectionEpoch),
        retry: false,
        networkMode: 'always',
        meta: { feature: 'machine-temperature-setpoint', silentError: true },
    });
