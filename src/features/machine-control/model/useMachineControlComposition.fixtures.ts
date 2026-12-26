import type { sidecar } from '@shared/lib/sidecar';
import type { ReplayPoint } from '../lib/replay';
import type { MachineControlCompositionInput } from './useMachineControlComposition';

export const replayPoints: ReplayPoint[] = [
    { t: 0, bt: 180, heaterSet: 60 },
    { t: 60, bt: 95, heaterSet: 60 },
    { t: 120, bt: 110, heaterSet: 40 },
];

export const writableHeaterStatus = {
    connected: true,
    roaster: 'giesen_w6a',
    display_name: 'Giesen',
    brand: 'Giesen',
    capabilities: [],
    uptime: 0,
    error: null,
    control: {
        writable: true,
        limits: { heater: { min: 0, max: 100, unit: '%' } },
    },
} satisfies Awaited<ReturnType<typeof sidecar.getStatus>>;

export const applyControl = async (cmd: Parameters<typeof sidecar.setControl>[0]) =>
    ({ applied: cmd }) as Awaited<ReturnType<typeof sidecar.setControl>>;

export const baseMachineControlInput = (): MachineControlCompositionInput => ({
    sidecarConnected: true,
    reconnecting: false,
    liveData: { heater: 40, fan: 0, drum: 0 },
    roastFinished: false,
    pidDropBehavior: 'hold',
    replayPoints,
    replayMachineMismatch: false,
    replayMachineConfirmed: true,
    replayDropTime: null,
    liveBt: 180,
    elapsed: 30,
    roasting: true,
    dischargeAssist: { enabled: true, closeEnabled: true, closeSec: 10, leadC: 1 },
    confirmedTurningPoint: null,
    observationQuality: 'valid',
});
