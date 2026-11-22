import { logger } from '@shared/lib/logger';
import { z } from 'zod';

const key = 'fc_roast_live_v1';
const markerSchema = z.object({
    owner: z.string().nullable(),
    sessionId: z.string().min(1),
    /** null = the stored marker could not be read. */
    chargedAtMs: z.number().finite().nullable(),
});

/** Present from Charge until Drop/End. A marker found at app start means a roast was cut off mid-way. */
export type RoastLiveMarker = z.infer<typeof markerSchema>;

// An unreadable marker still means a roast may have been cut off: hold rather than open the hopper.
const unreadable: RoastLiveMarker = { owner: null, sessionId: 'unreadable', chargedAtMs: null };

export function readRoastLiveMarker(): RoastLiveMarker | null {
    let raw: string | null;
    try {
        raw = localStorage.getItem(key);
    } catch {
        // Storage unavailable: no marker could have been written either.
        return null;
    }
    if (raw === null) return null;
    try {
        const parsed = markerSchema.safeParse(JSON.parse(raw));
        return parsed.success ? parsed.data : unreadable;
    } catch {
        return unreadable;
    }
}

// Broken storage fails on every Charge and Drop; one report says it all.
let reported = false;
const report = (error: unknown) => {
    if (reported) return;
    reported = true;
    logger.capture(error, { feature: 'roast-live-marker' });
};

export function writeRoastLiveMarker(marker: RoastLiveMarker) {
    try {
        localStorage.setItem(key, JSON.stringify(marker));
    } catch (error) {
        report(error);
    }
}

export function clearRoastLiveMarker() {
    try {
        localStorage.removeItem(key);
    } catch (error) {
        report(error);
    }
}
