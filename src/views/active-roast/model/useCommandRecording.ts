import { useBbpStore } from '@features/active-roast';
import { makeBbpLogEntry } from '@features/active-roast/lib/bbp-events';
import { controlValuesWithoutRepeatHeater, isRepeatHeaterCommit } from '@features/active-roast/lib/repeat-heater';
import { selectDropCancelable } from '@features/active-roast/model/batch';
import type { TemperatureUnit } from '@features/active-roast/model/settings';
import { useRoastingStore } from '@features/active-roast/model/status';
import type { useRoastLog } from '@features/active-roast/model/useRoastLog';
import { formatElapsed } from '@shared/lib/format';
import type { AppliedRoastControl, RoastNoteControls } from '@shared/types/roast';
import { useCallback } from 'react';
import type { DisplayedRoastTimeline } from './useDisplayedRoastTimeline';

type Params = {
    unit: TemperatureUnit;
    rawBT: number | null;
    charged: boolean;
    roastEnded: boolean;
    bbpActive: boolean;
    sessionId: string | null;
    bbpObservationNow: DisplayedRoastTimeline['bbpObservationNow'];
    log: Pick<ReturnType<typeof useRoastLog>, 'markEvent' | 'setLogEntries'>;
};

/**
 * Where a command the application issued, or a mark made while waiting after Drop, is recorded:
 * the BBP log while BBP runs, the undoable Drop wait while the last batch can still be restored,
 * otherwise the live roast log.
 */
export const useCommandRecording = ({
    unit,
    rawBT,
    charged,
    roastEnded,
    bbpActive,
    sessionId,
    bbpObservationNow,
    log,
}: Params) => {
    const { markEvent, setLogEntries } = log;

    /** Keeps an event on the restorable batch's clock. false = no undoable Drop wait to keep it in. */
    const recordDropWaitEvent = useCallback(
        (
            event: string,
            note: string,
            controls?: RoastNoteControls & { appliedControl?: AppliedRoastControl },
            historical?: { timeSec: number; tempC: number | null },
        ) => {
            const state = useRoastingStore.getState();
            const restore = state.completed?.restore;
            if (!restore || !selectDropCancelable(state)) return false;
            const origin = historical ? state.livePoints.find((point) => point.observedAtMs != null) : null;
            const originMs =
                origin?.observedAtMs != null
                    ? origin.observedAtMs - origin.time * 1000
                    : historical
                      ? restore.roastStartMs + restore.elapsed * 1000
                      : Date.now();
            if (event === 'Control' && Object.keys(controls?.appliedControl ?? {}).length === 0) return true;
            const entry = makeBbpLogEntry(
                event,
                note,
                historical?.timeSec ?? 0,
                historical ? historical.tempC : rawBT,
                unit,
                controls,
            );
            if (entry) state.retainDropWaitEvents([entry], originMs);
            return true;
        },
        [rawBT, unit],
    );

    const onHeaterCommitted = useCallback(
        (value: number, heaterUnit: string) => {
            if (!Number.isFinite(value) || roastEnded) return;
            // PID가 화력을 잡는 동안은 Heater 라벨을 남기지 않는다. FAULT는 사람이 다시 잡으므로 남긴다.
            const pidState = useRoastingStore.getState().pid?.state;
            if (pidState === 'running' || pidState === 'holding') return;
            if (bbpActive) {
                const events = useBbpStore.getState().events;
                if (isRepeatHeaterCommit(events, value)) return;
                const observation = bbpObservationNow();
                const entry = makeBbpLogEntry(
                    'Heater',
                    `${value}${heaterUnit}`,
                    observation.timeSec,
                    observation.tempC,
                    unit,
                );
                if (entry) useBbpStore.getState().setEvents((prev) => [...prev, entry]);
                return;
            }
            if (!charged) {
                if (!isRepeatHeaterCommit(useRoastingStore.getState().logEntries, value))
                    recordDropWaitEvent('Heater', `${value}${heaterUnit}`);
                return;
            }
            const entries = useRoastingStore.getState().logEntries;
            if (isRepeatHeaterCommit(entries, value)) return;
            markEvent('Heater', `${value}${heaterUnit}`);
        },
        [bbpActive, charged, recordDropWaitEvent, bbpObservationNow, markEvent, roastEnded, unit],
    );

    const onControlApplied = useCallback(
        (applied: AppliedRoastControl) => {
            const commanded: AppliedRoastControl = {};
            for (const role of ['heater', 'fan', 'drum'] as const) {
                const value = applied[role];
                if (value !== undefined && Number.isFinite(value)) commanded[role] = value;
            }
            if (Object.keys(commanded).length === 0) return;
            if (bbpActive) {
                const events = useBbpStore.getState().events;
                const values = controlValuesWithoutRepeatHeater(events, commanded);
                if (Object.keys(values).length === 0) return;
                const entry = makeBbpLogEntry('Control', '', bbpObservationNow().timeSec, null, unit, {
                    appliedControl: values,
                });
                if (entry) useBbpStore.getState().setEvents((prev) => [...prev, entry]);
                return;
            }
            const state = useRoastingStore.getState();
            const waitValues = controlValuesWithoutRepeatHeater(state.logEntries, commanded);
            if (recordDropWaitEvent('Control', '', { appliedControl: waitValues })) return;
            if (state.sessionId !== sessionId || state.phase !== 'roasting') return;
            const timeSec =
                state.roastStartMs > 0 ? Math.max(0, (Date.now() - state.roastStartMs) / 1000) : state.elapsed;
            setLogEntries((entries) => {
                const values = controlValuesWithoutRepeatHeater(entries, commanded);
                if (Object.keys(values).length === 0) return entries;
                return [
                    ...entries,
                    {
                        id: crypto.randomUUID(),
                        event: 'Control',
                        time: formatElapsed(timeSec),
                        timeSec,
                        temp: '',
                        tempC: null,
                        note: '',
                        appliedControl: values,
                    },
                ];
            });
        },
        [bbpActive, bbpObservationNow, sessionId, setLogEntries, unit, recordDropWaitEvent],
    );

    return { recordDropWaitEvent, onHeaterCommitted, onControlApplied };
};
