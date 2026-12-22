/** Everything on the card is already in display units and the active language. */
export type ShareCardPoint = { t: number; bt: number; et: number | null; ror: number | null };
export type ShareCardEvent = { label: string; timeSec: number; value: string };

export type ShareCardData = {
    title: string;
    /** The one large number: roast time. */
    headline: string;
    /** Date, origin, level. */
    caption: string;
    stats: { label: string; value: string }[];
    /** Charge to Drop, in time order. */
    points: ShareCardPoint[];
    events: ShareCardEvent[];
    /** Any CSS color, including `var(--token)`. */
    curveColors: { bt: string; et: string; ror: string };
    showEt: boolean;
    showRor: boolean;
};

export type ShareCardFormat = 'card' | 'story';
