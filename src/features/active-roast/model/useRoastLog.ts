import { formatElapsed } from '@shared/lib/format';
import type { LogEntry, RoastNoteControls } from '@shared/types/roast';
import { useCallback, useState } from 'react';
import { isRemovableLogEvent, isToggleableLogEvent, withoutLogEvent } from '../lib/constants';
import { hasNoteControl, noteControlFields } from '../lib/manual-controls';
import { logEntryTimeSec } from '../lib/serialize-roast-events';
import { formatTemp } from '../lib/temperature';
import type { TemperatureUnit } from './settings';
import { useRoastingStore } from './status';

export const useRoastLog = (unit: TemperatureUnit, rawBT: number | null, elapsed: number) => {
    const logEntries = useRoastingStore((s) => s.logEntries);
    const setLogEntries = useRoastingStore((s) => s.setLogEntries);
    const [pressedButtons, setPressedButtons] = useState<Set<string>>(new Set());

    const flashButton = useCallback((label: string) => {
        setPressedButtons((prev) => new Set(prev).add(label));
        setTimeout(() => {
            setPressedButtons((prev) => {
                const n = new Set(prev);
                n.delete(label);
                return n;
            });
        }, 600);
    }, []);

    const markEvent = useCallback(
        (
            event: string,
            note: string,
            buttonLabel?: string,
            historical?: { timeSec: number; tempC: number | null },
            controls?: RoastNoteControls,
        ) => {
            const body = note.trim();
            const fields = event === 'Note' ? noteControlFields(controls) : {};
            if (event === 'Note' && !body && !hasNoteControl(fields)) return;
            if (
                historical &&
                (!Number.isFinite(historical.timeSec) ||
                    (historical.tempC !== null && !Number.isFinite(historical.tempC)) ||
                    !Number.isFinite(elapsed) ||
                    elapsed < 0)
            )
                return;

            const isRemoval = !historical && isToggleableLogEvent(event) && logEntries.some((e) => e.event === event);
            const rounded = historical ? Math.max(Math.round(historical.timeSec), 0) : elapsed;
            // Notes can be placed ahead of the live curve. Other events stay at or before now.
            const timeSec = historical && event !== 'Note' ? Math.min(rounded, Math.floor(elapsed)) : rounded;
            const tempC = historical ? historical.tempC : rawBT;
            const timeStr = formatElapsed(timeSec);
            const id = crypto.randomUUID();

            setLogEntries((prev) => {
                if (isToggleableLogEvent(event) && prev.some((e) => e.event === event)) {
                    return historical ? prev : withoutLogEvent(prev, event);
                }

                const newEntry: LogEntry = {
                    id,
                    time: timeStr,
                    timeSec,
                    event,
                    temp: tempC !== null ? formatTemp(tempC, unit) : '',
                    tempC,
                    note: event === 'Note' ? body : note,
                    ...fields,
                };

                return [...prev, newEntry].sort((a, b) => (logEntryTimeSec(a) ?? 0) - (logEntryTimeSec(b) ?? 0));
            });

            if (!isRemoval && buttonLabel) {
                flashButton(buttonLabel);
            }
        },
        [logEntries, elapsed, rawBT, unit, flashButton, setLogEntries],
    );

    const handleDrop = useCallback(() => {
        markEvent('Drop', 'Coffee dropped', 'Drop');
    }, [markEvent]);

    const removeLogEntry = useCallback(
        (id: string) => {
            setLogEntries((prev) => {
                const target = prev.find((entry) => entry.id === id);
                if (!target || !isRemovableLogEvent(target.event)) return prev;
                return isToggleableLogEvent(target.event)
                    ? withoutLogEvent(prev, target.event)
                    : prev.filter((entry) => entry.id !== id);
            });
        },
        [setLogEntries],
    );

    return {
        logEntries,
        pressedButtons,
        markEvent,
        flashButton,
        handleDrop,
        setLogEntries, // reset할 때 필요
        removeLogEntry,
    };
};
