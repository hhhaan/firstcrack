/** Text is already in the active language. Curves are drawn without a scale, so units do not matter. */
export type ShareCardPoint = { t: number; bt: number; et: number | null; ror: number | null };

export type ShareCardData = {
    title: string;
    /** The one large number: roast time. */
    headline: string;
    /** Date, origin, level. */
    caption: string;
    /** Charge to Drop, in time order. */
    points: ShareCardPoint[];
    /** Any CSS color, including `var(--token)`. */
    curveColors: { bt: string; et: string; ror: string };
    showEt: boolean;
    showRor: boolean;
};

export type ShareCardFormat = 'card' | 'story';
