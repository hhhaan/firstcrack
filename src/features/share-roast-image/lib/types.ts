/** Everything on the card is already in display units and the active language. */
export type ShareCardPoint = { t: number; bt: number; et: number | null; ror: number | null };
export type ShareCardEvent = { label: string; timeSec: number; value: string };
export type ShareCardPhase = { name: string; startSec: number; endSec: number; pct: number; color: string };

export type ShareCardData = {
    title: string;
    subtitle: string;
    date: string;
    /** Charge to Drop, in time order. */
    points: ShareCardPoint[];
    events: ShareCardEvent[];
    phases: ShareCardPhase[];
    stats: { label: string; value: string }[];
    /** Any CSS color, including `var(--token)`. */
    curveColors: { bt: string; et: string; ror: string };
    /** `°C` or `°F`. */
    unitLabel: string;
};

export type ShareCardFormat = 'square' | 'story' | 'wide';
export type ShareCardTheme = 'light' | 'dark';
export type ShareCardOptions = {
    format: ShareCardFormat;
    theme: ShareCardTheme;
    showTitle: boolean;
    showEt: boolean;
    showRor: boolean;
};
