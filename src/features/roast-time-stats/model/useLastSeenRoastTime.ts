import { createDevicePreference } from '@shared/lib/device-preference';
import { useCallback, useState } from 'react';
import type { LastSeenRoastTime } from '../lib/roast-time-stats';

type Stored = Record<string, LastSeenRoastTime>;

const isLastSeen = (value: unknown): value is LastSeenRoastTime => {
    if (!value || typeof value !== 'object') return false;
    const { seconds, day } = value as Record<string, unknown>;
    return (
        typeof seconds === 'number' &&
        Number.isFinite(seconds) &&
        seconds >= 0 &&
        typeof day === 'string' &&
        /^\d{4}-\d{2}-\d{2}$/.test(day)
    );
};

const normalize = (raw: unknown): Stored =>
    raw && typeof raw === 'object' && !Array.isArray(raw)
        ? Object.fromEntries(
              Object.entries(raw).filter((entry): entry is [string, LastSeenRoastTime] => isLastSeen(entry[1])),
          )
        : {};

/** Per device and workspace. */
const preference = createDevicePreference<Stored>('roastStats.lastSeen', {}, normalize);

/** The total from the previous visit. It stays put while the screen is open, even after `remember`. */
export const useLastSeenRoastTime = (workspaceOwnerId: string) => {
    const [lastSeen] = useState<LastSeenRoastTime | null>(() => preference.get()[workspaceOwnerId] ?? null);
    const remember = useCallback(
        (next: LastSeenRoastTime) => preference.update({ ...preference.get(), [workspaceOwnerId]: next }),
        [workspaceOwnerId],
    );
    return { lastSeen, remember };
};
