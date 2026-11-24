import { describe, expect, it } from 'vitest';
import { mockChartColors } from './chart-colors.fixture';
import { buildPhaseSeries } from './series';

describe('buildPhaseSeries', () => {
    it('draws a thin color line on the bottom edge of the plot', () => {
        const [line, label] = buildPhaseSeries({
            phaseSegments: [{ name: 'Drying', startSec: 0, endSec: 180, durationSec: 180, pct: 100, color: '#old' }],
            tempMinC: 50,
            tempMaxC: 250,
            temperatureUnit: 'C',
            colors: mockChartColors,
        });
        const api = {
            value: (index: number) => [0, 180, 180, 'Drying'][index],
            coord: (point: number[]) => [32 + point[0], 110],
        };
        const coordSys = { coordSys: { x: 32, y: 10, width: 400, height: 200 } };
        const drawn = line.renderItem(coordSys, api) as {
            type: string;
            shape: { y: number; width: number; height: number; r: number };
            style: { fill: string };
        };
        const caption = label.renderItem(coordSys, api) as {
            style: { text: string; y: number; stroke: string; rich: { time: { fill: string } } };
        };

        expect(line.z).toBe(0);
        expect(drawn).toMatchObject({
            type: 'rect',
            shape: { y: 200, width: 179, height: 10, r: 1 },
            style: { fill: '#31' },
        });
        expect(label.z).toBe(10);
        expect(caption.style).toMatchObject({
            text: '{name|Drying}{time|3:00}',
            y: 196,
            stroke: '#12',
            rich: { time: { fill: '#14' } },
        });
    });

    it('scales both label tokens with the font setting', () => {
        const [, label] = buildPhaseSeries({
            phaseSegments: [{ name: 'Drying', startSec: 0, endSec: 400, durationSec: 400, pct: 100, color: '#old' }],
            tempMinC: 50,
            tempMaxC: 250,
            temperatureUnit: 'C',
            colors: mockChartColors,
            fontScale: 1.5,
        });
        const api = {
            value: (index: number) => [0, 400, 400, 'Drying'][index],
            coord: (point: number[]) => [32 + point[0], 110],
        };
        const caption = label.renderItem({ coordSys: { x: 32, y: 10, width: 400, height: 200 } }, api) as {
            style: { fontSize: number; rich: Record<'name' | 'time', { fontSize: number }> };
        };

        // Rich tokens do not inherit the parent size, so each one must carry it.
        expect(caption.style.rich.name.fontSize).toBe(caption.style.fontSize);
        expect(caption.style.rich.time.fontSize).toBe(caption.style.fontSize);
        expect(caption.style.fontSize).toBeCloseTo(13.2 * 1.5);
    });
});
