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

/** Fine rings around a point outside the picture; they fade in only near that edge. */
const rings = (x: number, y: number, cx: number, cy: number, near: number, far: number): number => {
    const distance = Math.hypot(x - cx, (y - cy) * 1.15) + 0.025 * Math.sin(y * 7 + x * 3);
    return Math.sin(distance * 210) * (1 - smoothstep(near, far, distance));
};

/**
 * Brightness of the backdrop, 0 to 1. `x`, `y` and `logoY` run 0 to 1. A dark fold crosses from the
 * top to the bottom, and a shadow keeps the white logo readable.
 */
const backdropTone = (x: number, y: number, logoY: number): number => {
    const fold = x - (0.33 + 0.26 * y + 0.1 * Math.sin(y * 5.2 + 0.4));
    const width = 0.2 + 0.07 * Math.sin(y * 4 + 1);
    const light = smoothstep(width * 0.55, width * 1.5, Math.abs(fold));
    const shade = 0.1 * Math.sin(x * 4.5 - y * 3.2) + 0.06 * Math.sin(y * 9 + x * 2);
    const texture = 0.17 * rings(x, y, -0.35, 0.12, 0.34, 0.6) + 0.17 * rings(x, y, 1.4, 0.92, 0.36, 0.72);
    const logoShadow = 1 - 0.8 * (1 - smoothstep(0.16, 0.44, Math.hypot(x - 0.5, (y - logoY) * 2.2)));
    return Math.min(0.94, Math.max(0.1, (0.15 + 0.68 * light + shade * light + texture) * logoShadow));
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
            const grain = (random() + random() - 1) * 0.13;
            const tone = (backdropTone(x / width, y / height, logoY / height) + grain) * 255;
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
