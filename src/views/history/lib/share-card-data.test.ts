import type { TsvPoint } from '@shared/lib/tsv';
import type { RoastSessionWithRelations } from '@shared/types/database.types';
import { describe, expect, it } from 'vitest';
import { shareCardData } from './share-card-data';

const point = (t: number, bt: number) => ({ t, bt, et: null, ror: 10 }) as TsvPoint;
const session = {
    batch_name: 'Guji #12',
    roasted_at: '2026-12-22T03:00:00Z',
    duration_seconds: 640,
    drop_temp_celsius: 210,
    roast_level: 'Medium',
    beans: { name: 'Guji', origin: 'Ethiopia' },
    events: [
        { id: 'c', type: 'Charge', time_sec: 0, temp_c: 200 },
        { id: 'n', type: 'Note', time_sec: 100, note: 'private memo' },
        { id: 'f', type: 'FC Start', time_sec: 480, temp_c: 199 },
        { id: 'd', type: 'Drop', time_sec: 600, temp_c: 210 },
        { id: 'e', type: 'End', time_sec: 640, temp_c: 180 },
    ],
} as unknown as RoastSessionWithRelations;

const card = (unit: 'C' | 'F') =>
    shareCardData({
        session,
        points: [point(-60, 180), point(0, 200), point(600, 210), point(640, 180)],
        unit,
        curveColors: { bt: 'blue', et: 'red', ror: 'yellow' },
        showEt: true,
        showRor: true,
        language: 'en',
        t: (key) => key,
    });

describe('shareCardData', () => {
    it('shares Charge to Drop only, without BBP, cooling or notes', () => {
        const data = card('C');
        expect(data.points.map((p) => p.t)).toEqual([0, 600]);
        expect(data.events.map((event) => event.timeSec)).toEqual([480, 600]);
        expect(JSON.stringify(data)).not.toContain('private memo');
        expect(data.headline).toBe('10:00');
        expect(data.stats.map((stat) => stat.value)).toEqual(['200.0°C', '20.0%']);
    });

    it('converts temperatures and rates to the chosen unit', () => {
        const data = card('F');
        expect(data.points[0]).toMatchObject({ bt: 392, ror: 18 });
        expect(data.stats[0].value).toBe('392.0°F');
    });

    it('leaves ET out when the roast has none', () => {
        expect(card('C')).toMatchObject({ showEt: false, showRor: true });
    });
});
