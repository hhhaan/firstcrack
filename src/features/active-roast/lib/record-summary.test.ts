import { expect, it } from 'vitest';
import { recordSummary } from './record-summary';

it('reads the Drop mark behind more events than a chart loads', () => {
    const notes = Array.from({ length: 5500 }, (_, i) => ({ id: `n${i}`, type: 'Note', time_sec: 1, note: 'x' }));
    const events = (drop: number) => [
        { id: 'c', type: 'Charge', time_sec: 0, temp_c: 180 },
        ...notes,
        { id: 'd', type: 'Drop', time_sec: drop, temp_c: 210 },
    ];
    const summary = recordSummary(
        { events: events(600), duration_seconds: 600, drop_temp_celsius: 205, charge_temp_celsius: 180 },
        events(620),
    );
    expect(summary).toMatchObject({ dropTempCelsius: 210, durationSeconds: 620 });
});
