// @vitest-environment jsdom
import { useBbpStore } from '@features/active-roast/model/bbp';
import { useRoastingStore } from '@features/active-roast/model/status';
import type { LogEntry } from '@shared/types/roast';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useCommandRecording } from './useCommandRecording';

vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
vi.mock('@shared/lib/settings-store', () => ({
    settingsGet: vi.fn().mockResolvedValue(null),
    settingsSet: vi.fn().mockResolvedValue(undefined),
}));

type Params = Parameters<typeof useCommandRecording>[0];

const heater = (note: string): LogEntry => ({
    id: `heater-${note}`,
    event: 'Heater',
    time: '0:10',
    timeSec: 10,
    temp: '',
    note,
});

describe('command recording', () => {
    let root: Root;
    let api: ReturnType<typeof useCommandRecording> | undefined;
    const markEvent = vi.fn();
    const setLogEntries = vi.fn();
    const bbpObservationNow = vi.fn(() => ({ timeSec: 7, tempC: 150 }));

    const render = (overrides: Partial<Params> = {}) => {
        const Probe = () => {
            api = useCommandRecording({
                unit: 'C',
                rawBT: 200,
                charged: true,
                roastEnded: false,
                bbpActive: false,
                sessionId: useRoastingStore.getState().sessionId,
                bbpObservationNow,
                log: { markEvent, setLogEntries } as unknown as Params['log'],
                ...overrides,
            });
            return null;
        };
        act(() => root.render(createElement(Probe)));
        if (!api) throw new Error('Missing recorder');
        return api;
    };
    /** A charged batch dropped and still undoable: the Drop wait. */
    const dropWait = () => {
        const state = useRoastingStore.getState();
        state.prepareWorkspace('owner');
        if (!state.startCharge(undefined, 'owner')) throw new Error('Missing batch');
        useRoastingStore.setState({ elapsed: 30, roastStartMs: Date.now() - 30_000 });
        useRoastingStore.getState().drop({ rawBT: 200, unit: 'C', replayActive: false });
    };

    beforeEach(() => {
        api = undefined;
        markEvent.mockReset();
        setLogEntries.mockReset();
        bbpObservationNow.mockClear();
        useRoastingStore.getState().reset();
        useBbpStore.setState({ active: false, recording: false, events: [], points: [] });
        root = createRoot(document.createElement('div'));
    });
    afterEach(() => {
        act(() => root.unmount());
        useRoastingStore.getState().reset();
        useBbpStore.setState({ active: false, recording: false, events: [], points: [] });
    });

    it('records a heat change in the live log once per value', () => {
        render().onHeaterCommitted(45, '%');
        expect(markEvent).toHaveBeenCalledWith('Heater', '45%');
        useRoastingStore.setState({ logEntries: [heater('45%')] });
        render().onHeaterCommitted(45, '%');
        expect(markEvent).toHaveBeenCalledTimes(1);
    });

    it('records nothing while PID holds the heat or after the roast ended', () => {
        useRoastingStore.setState({ pid: { state: 'running' } as never });
        render().onHeaterCommitted(45, '%');
        useRoastingStore.setState({ pid: null as never });
        render({ roastEnded: true }).onHeaterCommitted(45, '%');
        expect(markEvent).not.toHaveBeenCalled();
    });

    it('records heat and controls in the BBP log at the BBP clock, without repeating the heat', () => {
        useBbpStore.getState().begin(Date.now() - 7000, [], false);
        const recorder = render({ bbpActive: true, charged: false });
        recorder.onHeaterCommitted(45, '%');
        recorder.onHeaterCommitted(45, '%');
        recorder.onControlApplied({ heater: 45, fan: 30 });
        expect(useBbpStore.getState().events).toMatchObject([
            { event: 'Heater', note: '45%', timeSec: 7 },
            { event: 'Control', timeSec: 7, appliedControl: { fan: 30 } },
        ]);
        expect(markEvent).not.toHaveBeenCalled();
        expect(setLogEntries).not.toHaveBeenCalled();
    });

    it('keeps heat and controls in the undoable Drop wait, not the next batch', () => {
        dropWait();
        const before = useRoastingStore.getState().logEntries.length;
        const recorder = render({ charged: false, sessionId: useRoastingStore.getState().sessionId });
        recorder.onHeaterCommitted(45, '%');
        recorder.onControlApplied({ heater: 45, fan: 30 });
        const added = useRoastingStore.getState().logEntries.slice(before);
        expect(added).toMatchObject([
            { event: 'Heater', note: '45%' },
            { event: 'Control', appliedControl: { fan: 30 } },
        ]);
        expect(markEvent).not.toHaveBeenCalled();
        expect(setLogEntries).not.toHaveBeenCalled();
    });

    it('has no Drop wait to keep a mark in when nothing can be restored', () => {
        expect(render().recordDropWaitEvent('Note', 'n')).toBe(false);
    });

    it('records applied controls in the live log only for the roasting session it renders', () => {
        const state = useRoastingStore.getState();
        state.prepareWorkspace('owner');
        const sessionId = state.startCharge(undefined, 'owner');
        if (!sessionId) throw new Error('Missing batch');
        useRoastingStore.setState({ phase: 'roasting', roastStartMs: Date.now() - 12_000 });
        render({ sessionId: 'other' }).onControlApplied({ fan: 30 });
        expect(setLogEntries).not.toHaveBeenCalled();
        render({ sessionId }).onControlApplied({ fan: 30, drum: Number.NaN });
        const update = setLogEntries.mock.calls[0]?.[0] as (entries: LogEntry[]) => LogEntry[];
        const [control] = update([]);
        expect(control).toMatchObject({ event: 'Control', appliedControl: { fan: 30 } });
        expect(control?.timeSec).toBeGreaterThanOrEqual(12);
    });
});
