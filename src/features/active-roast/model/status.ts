import type { MachineSnapshot, PidRuntime } from '@entities/machine';
import { registerHopperOpenGuard } from '@shared/lib/hopperOpenGuard';
import type { LiveRoastPoint, LogEntry } from '@shared/types/roast';
import type { ExtraSensorReading, TemperatureProcessing } from '@shared/types/sidecar';
import { create } from 'zustand';
import { type BatchActions, type BatchState, createBatchActions, initialBatchState, type RoastPhase } from './batch';

export { isChargedPhase, type RoastPhase } from './batch';

import type { RawTemperatureSample } from '../lib/autoCharge';
import { hopperReading, hopperTargetReachedNow } from '../lib/hopper-gate';
import type { SensorObservation } from '../lib/sensorObservation';

type LiveData = {
    bt: number | null;
    bt_raw?: number | null;
    timestamp?: number;
    sensor_clock?: string;
    processing?: TemperatureProcessing;
    receivedAtMs?: number;
    stale?: boolean;
    et: number | null;
    /** Unsmoothed sensor ET. Archive only; display stays on `et`. */
    et_raw?: number | null;
    ror: number;
    ror_et: number;
    /** null = 이 머신에 화력 피드백 채널이 없다 */
    heater: number | null;
    fan: number;
    drum: number;
    extra_readings?: ExtraSensorReading[];
};

interface RoastLogState {
    entries: LogEntry[];
    unwind: boolean;
}

export interface RoastingState extends BatchState, BatchActions {
    setLivePoints: (action: LiveRoastPoint[] | ((prev: LiveRoastPoint[]) => LiveRoastPoint[])) => void;
    setLogState: (action: RoastLogState | ((prev: RoastLogState) => RoastLogState)) => void;
    sidecarError: string | null;
    machineCapabilities: string[];
    liveData: LiveData | null;
    rawTemperature: RawTemperatureSample | null;
    updateRawTemperature: (sample: RawTemperatureSample | null) => void;
    /** Raw BT control-path quality/freshness. Display consumers keep selecting `liveData`. */
    observation: SensorObservation | null;
    updateSensorObservation: (observation: SensorObservation | null) => void;
    /** Display-stream quality, independent of optional raw BT used for machine control. */
    displayObservation: SensorObservation | null;
    updateDisplayObservation: (observation: SensorObservation | null) => void;
    /** 사이드카 PID 런타임 상태 (/temperatures에 실려 온다). PID 미사용이면 null. */
    pid: PidRuntime | null;
    reconnecting: boolean;
    /** 선택한 프로파일의 투입 온도(°C). 대기 PID가 꺼져 있을 때 호퍼 BT 조건의 목표 */
    hopperProfileTargetC: number | null;
    /** 이 대기 구간에서 BT가 닿은 목표. 목표가 바뀌거나 구간이 바뀌면 지운다 */
    hopperReachedTarget: number | null;

    enterPreheating: (capabilities?: string[]) => void;
    enterStandby: () => void;
    endRoast: () => void;
    tick: () => void;
    setConnected: (connected: boolean, capabilities?: string[]) => void;
    setError: (error: string | null) => void;
    setReconnecting: (reconnecting: boolean) => void;
    updateLiveData: (data: LiveData) => void;
    setPid: (pid: PidRuntime | null) => void;
    setHopperProfileTarget: (targetC: number | null) => void;
    setPendingBean: (beanId: string | null, beanName?: string | null) => void;
    setPendingProfile: (profileId: string | null, source?: BatchState['pendingProfileSource']) => void;
    rememberMachineSnapshot: (snapshot: MachineSnapshot) => void;
    reset: () => void;
}

const initialState = {
    livePoints: [] as LiveRoastPoint[],
    bbpCapture: null,
    logState: { entries: [] as LogEntry[], unwind: false },
    phase: 'idle' as RoastPhase,
    elapsed: 0,
    roastStartMs: 0,
    sidecarConnected: false,
    sidecarError: null as string | null,
    machineCapabilities: [] as string[],
    liveData: null as LiveData | null,
    rawTemperature: null as RawTemperatureSample | null,
    observation: null as SensorObservation | null,
    displayObservation: null as SensorObservation | null,
    pid: null as PidRuntime | null,
    hopperProfileTargetC: null as number | null,
    hopperReachedTarget: null as number | null,
    pendingBeanId: null as string | null,
    pendingBeanName: null as string | null,
    pendingProfileId: null as string | null,
    pendingProfileSource: null as BatchState['pendingProfileSource'],
    sessionId: null as string | null,
    sessionOwnerId: null as string | null,
    reconnecting: false,
    machineSnapshot: null as MachineSnapshot | null,
    awaitingNextCharge: false,
    heatHoldAfterDrop: false,
};

export const useRoastingStore = create<RoastingState>((set, get) => ({
    ...initialState,
    ...initialBatchState,
    ...createBatchActions(set, get, (patch) => {
        const state = get();
        set({
            ...initialState,
            sidecarConnected: state.sidecarConnected,
            machineCapabilities: state.machineCapabilities,
            // Drop and end reset the batch. The connected machine id stays.
            machineSnapshot: state.machineSnapshot,
            pendingBeanId: state.pendingBeanId,
            pendingBeanName: state.pendingBeanName,
            pendingProfileId: state.pendingProfileId,
            pendingProfileSource: state.pendingProfileSource,
            hopperProfileTargetC: state.hopperProfileTargetC,
            ...patch,
        });
    }),
    setLivePoints: (action) => {
        const prev = get().livePoints;
        const livePoints = typeof action === 'function' ? action(prev) : action;
        if (livePoints !== prev) set({ livePoints });
    },
    setLogState: (action) => {
        const prev = get().logState;
        const logState = typeof action === 'function' ? action(prev) : action;
        if (logState !== prev) set({ logState });
    },

    enterPreheating: (capabilities?: string[]) => {
        set({
            phase: 'preheating',
            sidecarConnected: true,
            ...(capabilities && { machineCapabilities: capabilities }),
        });
    },

    enterStandby: () => {
        const { phase } = get();
        if (phase !== 'preheating') return;
        set({ phase: 'standby' });
    },

    endRoast: () => {
        set({ phase: 'ended', roastStartMs: 0 });
    },

    tick: () => {
        const { phase, roastStartMs } = get();
        if (phase !== 'roasting' || roastStartMs <= 0) return;
        set({ elapsed: Math.floor((Date.now() - roastStartMs) / 1000) });
    },

    setConnected: (connected: boolean, capabilities?: string[]) => {
        set({
            sidecarConnected: connected,
            ...(connected && { sidecarError: null }),
            ...(capabilities && { machineCapabilities: capabilities }),
            ...(!connected && { phase: get().phase === 'idle' ? 'idle' : get().phase }),
        });
    },

    setError: (error) => set({ sidecarError: error }),

    setReconnecting: (reconnecting) => set({ reconnecting }),

    setPendingBean: (beanId, beanName = null) => {
        set({ pendingBeanId: beanId, pendingBeanName: beanId ? (beanName ?? null) : null });
    },

    setPendingProfile: (profileId, source = null) =>
        set({ pendingProfileId: profileId, pendingProfileSource: profileId ? source : null }),

    rememberMachineSnapshot: (snapshot) => {
        const current = get().machineSnapshot;
        if (
            current?.machine_id === snapshot.machine_id &&
            current?.machine_name === snapshot.machine_name &&
            current?.machine_roaster_key === snapshot.machine_roaster_key &&
            current?.machine_brand === snapshot.machine_brand &&
            current?.machine_protocol === snapshot.machine_protocol
        )
            return;
        set({ machineSnapshot: snapshot, rawTemperature: null, observation: null, displayObservation: null });
    },

    updateRawTemperature: (rawTemperature) => set({ rawTemperature }),

    updateSensorObservation: (observation) => {
        if (get().observation === observation) return;
        set({ observation });
    },
    updateDisplayObservation: (displayObservation) => {
        if (get().displayObservation === displayObservation) return;
        set({ displayObservation });
    },

    updateLiveData: (data) => {
        const current = get().liveData;
        if (
            current &&
            current.bt === data.bt &&
            current.et === data.et &&
            current.ror === data.ror &&
            current.ror_et === data.ror_et &&
            current.heater === data.heater &&
            current.fan === data.fan &&
            current.drum === data.drum &&
            current.extra_readings === data.extra_readings &&
            current.processing?.read_units?.heater === data.processing?.read_units?.heater &&
            current.processing?.read_units?.fan === data.processing?.read_units?.fan &&
            current.processing?.read_units?.drum === data.processing?.read_units?.drum
        )
            return;
        set({ liveData: data });
        latchHopperTarget();
    },

    setPid: (pid) => {
        const current = get().pid;
        // 폴링마다 새 객체가 오므로 값이 같으면 리렌더를 막는다
        if (
            current?.state === pid?.state &&
            current?.until === pid?.until &&
            current?.sv === pid?.sv &&
            current?.duty === pid?.duty &&
            current?.pv === pid?.pv &&
            current?.p === pid?.p &&
            current?.i === pid?.i &&
            current?.d === pid?.d &&
            current?.error === pid?.error
        )
            return;
        set({ pid });
        latchHopperTarget();
    },

    setHopperProfileTarget: (targetC) => {
        if (get().hopperProfileTargetC === targetC) return;
        set({ hopperProfileTargetC: targetC });
        latchHopperTarget();
    },

    reset: () => {
        const { sidecarConnected, machineCapabilities, hopperProfileTargetC } = get();
        set({ ...initialState, ...initialBatchState, sidecarConnected, machineCapabilities, hopperProfileTargetC });
    },
}));

const isHopperWaitPhase = (phase: RoastPhase) => phase === 'preheating' || phase === 'standby';

const hopperReadingOf = (state: RoastingState) =>
    hopperReading(state.pid, state.liveData?.bt ?? null, state.hopperProfileTargetC);

/** 한 번 닿은 목표는 그 대기 구간 동안 유지한다. BT가 목표 근처에서 출렁여도 호퍼가 깜빡이지 않는다. */
function latchHopperTarget() {
    const state = useRoastingStore.getState();
    if (!isHopperWaitPhase(state.phase)) return;
    const reading = hopperReadingOf(state);
    if (reading == null || state.hopperReachedTarget === reading.target) return;
    if (hopperTargetReachedNow(reading)) useRoastingStore.setState({ hopperReachedTarget: reading.target });
}

useRoastingStore.subscribe((state, prev) => {
    if (state.phase !== prev.phase && state.hopperReachedTarget != null) {
        useRoastingStore.setState({ hopperReachedTarget: null });
    }
});

export const selectHopperOpenAllowed = (state: RoastingState) => {
    if (!state.sidecarConnected || state.reconnecting || !isHopperWaitPhase(state.phase)) return false;
    const reading = hopperReadingOf(state);
    return reading == null || state.hopperReachedTarget === reading.target || hopperTargetReachedNow(reading);
};

registerHopperOpenGuard(() => selectHopperOpenAllowed(useRoastingStore.getState()));
