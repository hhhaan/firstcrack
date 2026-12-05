import { describe, expect, it } from 'vitest';
import { fcButtonStage, nextFcMark, withoutLogEvent } from './constants';

describe('nextFcMark', () => {
    it('cycles one button through FC Start, FC End, then clears both', () => {
        let entries: { event: string }[] = [{ event: 'Charge' }];
        const click = () => {
            const { event } = nextFcMark(entries);
            // Same toggle rule as markEvent: an existing toggleable mark is removed.
            entries = entries.some((e) => e.event === event)
                ? withoutLogEvent(entries, event)
                : [...entries, { event }];
            return event;
        };

        expect(fcButtonStage(entries)).toBe(0);
        expect(click()).toBe('FC Start');
        expect(fcButtonStage(entries)).toBe(1);
        expect(nextFcMark(entries).event).toBe('FC End');
        expect(click()).toBe('FC End');
        expect(fcButtonStage(entries)).toBe(2);
        expect(click()).toBe('FC Start');
        expect(fcButtonStage(entries)).toBe(0);
        expect(entries).toEqual([{ event: 'Charge' }]);
    });

    it('clears an orphan FC End before starting again', () => {
        expect(nextFcMark([{ event: 'FC End' }]).event).toBe('FC End');
        expect(fcButtonStage([{ event: 'FC End' }])).toBe(0);
    });
});
