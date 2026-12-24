import { summarizeSessionEvents } from '@entities/roast-profile';
import type { LogEntry } from '@shared/types/roast';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildEventMarkers, buildRoastLogDisplayEntries, calcDevTime, calcTargetDelta } from './display-derivatives';

const target = [
    { t: 0, bt: 200 },
    { t: 60, bt: 180 },
];

describe('calcTargetDelta', () => {
    it('classifies within band (±2°C)', () => {
        const r = calcTargetDelta(191, target, 30, 'C');
        expect(r).toEqual({ deltaDisplay: 1, status: 'within' });
    });

    it('classifies over / under beyond band', () => {
        expect(calcTargetDelta(195, target, 30, 'C')?.status).toBe('over');
        expect(calcTargetDelta(185, target, 30, 'C')?.status).toBe('under');
    });

    it('interpolates target at elapsed time', () => {
        const r = calcTargetDelta(190, target, 15, 'C');
        expect(r?.deltaDisplay).toBeCloseTo(-5);
    });

    it('converts delta to display unit while banding in celsius', () => {
        const r = calcTargetDelta(203, target, 0, 'F');
        expect(r?.status).toBe('over');
        expect(r?.deltaDisplay).toBeCloseTo(5.4);
    });

    it('returns null without BT or target curve', () => {
        expect(calcTargetDelta(null, target, 30, 'C')).toBeNull();
        expect(calcTargetDelta(190, [], 30, 'C')).toBeNull();
    });
});

describe('buildEventMarkers', () => {
    afterEach(() => vi.unstubAllGlobals());

    it('keeps BBP markers before Charge and roast markers at their original times', () => {
        vi.stubGlobal('document', { documentElement: {} });
        vi.stubGlobal('getComputedStyle', () => ({ getPropertyValue: () => '#abc' }));
        const markers = buildEventMarkers([
            { id: 'heat-bbp', time: '-0:30', timeSec: -30.5, event: 'Heater', temp: '210°C', note: '90%' },
            { id: 'note-bbp', time: '-0:15', event: 'Note', temp: '', note: 'ready' },
            {
                id: 'control-bbp',
                time: '-0:05',
                timeSec: -5,
                event: 'Control',
                temp: '',
                note: '',
                appliedControl: { fan: 50, drum: 40 },
            },
            { id: 'charge', time: '0:00', timeSec: 0, event: 'Charge', temp: '210°C', note: '' },
            { id: 'heat-roast', time: '0:12', timeSec: 12.5, event: 'Heater', temp: '186°C', note: '80%' },
        ]);
        expect(markers.map(({ logId, timeSec, timeStr }) => [logId, timeSec, timeStr])).toEqual([
            ['heat-bbp', -30.5, '-0:30'],
            ['note-bbp', -15, '-0:15'],
            ['charge', 0, '0:00'],
            ['heat-roast', 12.5, '0:12'],
            ['control-bbp:fan', -5, '-0:05'],
            ['control-bbp:drum', -5, '-0:05'],
        ]);
    });

    it('carries Note/Heater and a custom name, and excludes TP/Now/Control', () => {
        vi.stubGlobal('document', { documentElement: {} });
        vi.stubGlobal('getComputedStyle', () => ({ getPropertyValue: () => '#abc' }));
        const entries: LogEntry[] = [
            { id: 'note', time: '1:00', timeSec: 60, event: 'Note', temp: '160.0°C', tempC: 160, note: 'aroma' },
            {
                id: 'heater',
                time: '2:00',
                timeSec: 120,
                event: 'Heater',
                temp: '180.0°C',
                tempC: 180,
                note: '50%',
            },
            { id: 'tp', time: '0:30', timeSec: 30, event: 'TP', temp: '90.0°C', tempC: 90, note: '' },
            { id: 'aroma', time: '3:00', timeSec: 180, event: 'Aroma', temp: '190.0°C', tempC: 190, note: '' },
            { time: '3:01', timeSec: 181, event: 'Now', temp: '', note: '', current: true },
            { id: 'control', time: '3:02', timeSec: 182, event: 'Control', temp: '', note: '' },
        ];

        entries.push({
            id: 'heater-again',
            time: '2:05',
            timeSec: 125,
            event: 'Heater',
            temp: '181.0°C',
            tempC: 181,
            note: '50%',
        });

        expect(buildEventMarkers(entries)).toEqual([
            {
                logId: 'note',
                timeSec: 60,
                event: 'Note',
                color: '#abc',
                timeStr: '1:00',
                temp: '160.0°C',
                tempC: 160,
                note: 'aroma',
            },
            {
                logId: 'heater',
                timeSec: 120,
                event: 'Heater',
                color: '#abc',
                timeStr: '2:00',
                temp: '180.0°C',
                tempC: 180,
                note: '50%',
            },
            {
                logId: 'aroma',
                timeSec: 180,
                event: 'Aroma',
                color: '#abc',
                timeStr: '3:00',
                temp: '190.0°C',
                tempC: 190,
                note: '',
            },
        ]);
    });

    it('adds fan and drum labels for a control write', () => {
        vi.stubGlobal('document', { documentElement: {} });
        vi.stubGlobal('getComputedStyle', () => ({ getPropertyValue: () => '#abc' }));
        const markers = buildEventMarkers([
            {
                id: 'control',
                time: '3:02',
                timeSec: 182,
                event: 'Control',
                temp: '',
                note: '',
                appliedControl: { fan: 50, drum: 40 },
            },
        ]);
        expect(markers.map((marker) => [marker.logId, marker.event, marker.note])).toEqual([
            ['control:fan', 'Fan', '50'],
            ['control:drum', 'Drum', '40'],
        ]);
    });
});

describe('calcDevTime', () => {
    const log = (event: string, timeSec: number): LogEntry => ({
        time: `${Math.floor(timeSec / 60)}:${String(timeSec % 60).padStart(2, '0')}`,
        timeSec,
        event,
        temp: '0',
        note: '',
    });

    it('freezes roast metrics at Drop while elapsed continues (480/600/660)', () => {
        const entries = [log('Charge', 0), log('FC Start', 480), log('Drop', 600)];
        const result = calcDevTime(entries, 660);
        expect(result.devTimeOnly).toBe('2:00');
        expect(result.dtrPct).toBe(20);
        expect(result.roastDurationSec).toBe(600);
    });

    it('uses live elapsed when Drop is missing', () => {
        const result = calcDevTime([log('FC Start', 480)], 660);
        expect(result.devTimeOnly).toBe('3:00');
        expect(result.dtrPct).toBeCloseTo(27.3, 1);
        expect(result.roastDurationSec).toBe(660);
    });

    it('recalculates after Drop undo', () => {
        const withDrop = calcDevTime([log('FC Start', 480), log('Drop', 600)], 630);
        expect(withDrop.roastDurationSec).toBe(600);
        const undone = calcDevTime([log('FC Start', 480)], 630);
        expect(undone.roastDurationSec).toBe(630);
        expect(undone.devTimeOnly).toBe('2:30');
    });

    it('agrees with profile-from-session summary on 480/600/660', () => {
        const entries = [log('Charge', 0), log('FC Start', 480), log('Drop', 600), log('End', 660)];
        const live = calcDevTime(entries, 660);
        const summary = summarizeSessionEvents(
            entries.map((e) => ({
                id: e.event,
                type: e.event,
                time_sec: e.timeSec ?? 0,
            })),
            { duration_seconds: 660, drop_temp_celsius: null },
        );
        expect(live.roastDurationSec).toBe(600);
        expect(summary.duration_sec).toBe(600);
        expect(summary.dev_time_sec).toBe(120);
        expect(summary.dev_pct).toBe(20);
        expect(live.devTimeOnly).toBe('2:00');
        expect(live.dtrPct).toBe(20);
    });
});

it('redisplays earlier events in the current unit without changing the live record', () => {
    const charge = { id: '1', event: 'Charge', time: '0:00', temp: '180°C', tempC: 180, note: '' };
    const entries = buildRoastLogDisplayEntries([charge], false, true, '0:02', 175, 'Drying', 'F');
    expect(entries.map((e) => e.temp)).toEqual(['356.0°F', '347.0°F']);
    expect(charge.temp).toBe('180°C');
});
