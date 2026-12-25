const smoothstep = (low: number, high: number, value: number): number => {
    const x = Math.min(1, Math.max(0, (value - low) / (high - low)));
    return x * x * (3 - 2 * x);
};

/** Small seeded generator, so the grain is the same in the preview and in every export. */
const randomFrom = (seed: number) => {
    let state = seed;
    return () => {
        state = (Math.imul(state, 1664525) + 1013904223) | 0;
        return (state >>> 0) / 4294967296;
    };
};

/**
 * Brightness of the backdrop, 0 to 1: soft folds of cloth, each rising slowly to a bright crest and
 * dropping off sharply. Coordinates are fractions of the width. A shadow keeps the white logo readable.
 */
const backdropTone = (x: number, y: number, logoY: number): number => {
    const u = x + 0.16 * Math.sin(2.3 * y + 1.1) + 0.07 * Math.sin(4.1 * x + 3.2 * y);
    const v = y + 0.18 * Math.sin(2.6 * x + 0.6) + 0.06 * Math.sin(5.2 * y - 2.4 * x);
    const turns = 1.55 * u + 0.62 * v + 0.1 * Math.sin(6 * v);
    const phase = turns - Math.floor(turns);
    const fold = phase < 0.82 ? (phase / 0.82) ** 1.7 : 1 - smoothstep(0.82, 1, phase);
    const weave = 0.05 * Math.sin((2.2 * u - 1.1 * v) * 150) * smoothstep(0.45, 0.9, fold);
    const shadow = 1 - 0.72 * (1 - smoothstep(0.1, 0.42, Math.hypot(x - 0.5, (y - logoY) * 2.1)));
    return (0.06 + 0.86 * fold + weave) * shadow;
};

const cache = new Map<string, HTMLCanvasElement>();

/** Grainy monochrome artwork behind the card. Drawn once per size; a pixel loop is too slow to repeat. */
export const backdrop = (width: number, height: number, logoY: number): HTMLCanvasElement => {
    const key = `${width}x${height}@${logoY}`;
    const cached = cache.get(key);
    if (cached) return cached;
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return canvas;
    const image = ctx.createImageData(width, height);
    const random = randomFrom(20);
    for (let y = 0, at = 0; y < height; y += 1) {
        for (let x = 0; x < width; x += 1, at += 4) {
            const grain = (random() + random() - 1) * 0.11;
            const tone = (backdropTone(x / width, y / width, logoY / width) + grain) * 255;
            image.data[at] = tone;
            image.data[at + 1] = tone;
            image.data[at + 2] = tone;
            image.data[at + 3] = 255;
        }
    }
    ctx.putImageData(image, 0, 0);
    cache.set(key, canvas);
    return canvas;
};
