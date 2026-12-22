import { formatElapsed } from '@shared/lib/format';
import { backdrop } from './backdrop';
import { type Box, btAt, type Range, rorRange, temperatureRange } from './scale';
import type { ShareCardData, ShareCardFormat, ShareCardPoint } from './types';

type Layout = {
    width: number;
    height: number;
    panel: Box;
    radius: number;
    pad: number;
    text: number;
    logoY: number;
    /** Give the legend its own line when the caption needs the full width. */
    legendBelow: boolean;
};

/**
 * Instagram covers about 250px at the top of a story (progress bar, account) and 340px at the bottom
 * (reply field), so everything but the artwork stays between them. A phone shows the 1080px at roughly
 * a third of its size, hence the larger text.
 */
const LAYOUTS: Record<ShareCardFormat, Layout> = {
    card: {
        width: 1600,
        height: 1324,
        panel: { x: 108, y: 106, w: 1384, h: 936 },
        radius: 52,
        pad: 72,
        text: 30,
        logoY: 1183,
        legendBelow: false,
    },
    story: {
        width: 1080,
        height: 1920,
        panel: { x: 60, y: 270, w: 960, h: 1140 },
        radius: 56,
        pad: 60,
        text: 37,
        logoY: 1500,
        legendBelow: true,
    },
};

const FONT = '"Inter", "SUIT", system-ui, sans-serif';
const font = (size: number, weight = 400) => `${weight} ${size}px ${FONT}`;

/** Canvas does not resolve CSS variables. */
const cssColor = (value: string): string => {
    const token = /^var\((--[\w-]+)\)$/.exec(value)?.[1];
    return token ? getComputedStyle(document.documentElement).getPropertyValue(token).trim() : value;
};

type Palette = { panel: string; ink: string; muted: string; line: string };

const readPalette = (): Palette => ({
    panel: cssColor('var(--color-palette-black)'),
    ink: cssColor('var(--color-on-action)'),
    muted: cssColor('var(--color-palette-gray)'),
    line: cssColor('var(--color-palette-gray-dark)'),
});

const ellipsize = (ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string => {
    if (ctx.measureText(text).width <= maxWidth) return text;
    const chars = [...text];
    while (chars.length && ctx.measureText(`${chars.join('')}…`).width > maxWidth) chars.pop();
    return `${chars.join('').trimEnd()}…`;
};

/** Ink bounds of the mark inside the square logo file. */
const LOGO_CROP = { x: 0.105, y: 0.214, w: 0.808, h: 0.518 };

const drawLogo = (
    ctx: CanvasRenderingContext2D,
    logo: HTMLImageElement,
    x: number,
    y: number,
    h: number,
    ink: string,
) => {
    const w = (h * LOGO_CROP.w) / LOGO_CROP.h;
    const mark = document.createElement('canvas');
    mark.width = Math.round(w * 2);
    mark.height = Math.round(h * 2);
    const markCtx = mark.getContext('2d');
    if (!markCtx) return w;
    const { naturalWidth: nw, naturalHeight: nh } = logo;
    markCtx.imageSmoothingQuality = 'high';
    markCtx.drawImage(
        logo,
        LOGO_CROP.x * nw,
        LOGO_CROP.y * nh,
        LOGO_CROP.w * nw,
        LOGO_CROP.h * nh,
        0,
        0,
        mark.width,
        mark.height,
    );
    // The file is black on transparent; recolor it for the dark card.
    markCtx.globalCompositeOperation = 'source-in';
    markCtx.fillStyle = ink;
    markCtx.fillRect(0, 0, mark.width, mark.height);
    ctx.drawImage(mark, x, y, w, h);
    return w;
};

type Frame = { ctx: CanvasRenderingContext2D; data: ShareCardData; layout: Layout; palette: Palette; inner: Box };

const drawBrand = ({ ctx, layout, palette }: Frame, logo: HTMLImageElement | null) => {
    const size = layout.text * 2;
    const logoH = size * 0.86;
    const gap = size * 0.42;
    ctx.font = font(size, 500);
    const logoW = logo ? (logoH * LOGO_CROP.w) / LOGO_CROP.h + gap : 0;
    const x = (layout.width - logoW - ctx.measureText('First Crack').width) / 2;
    if (logo) drawLogo(ctx, logo, x, layout.logoY - logoH / 2, logoH, palette.ink);
    ctx.fillStyle = palette.ink;
    ctx.textBaseline = 'middle';
    ctx.fillText('First Crack', x + logoW, layout.logoY);
    ctx.textBaseline = 'alphabetic';
};

/** Name, roast time, caption. Returns the y where the header ends. */
const drawHeader = ({ ctx, data, layout, palette, inner }: Frame): number => {
    const { text } = layout;
    const right = inner.x + inner.w;
    let y = inner.y + text * 1.1;
    ctx.fillStyle = palette.ink;
    ctx.font = font(text * 1.3);
    ctx.fillText(ellipsize(ctx, data.title, inner.w), inner.x, y);

    y += text * 4.1;
    ctx.font = font(text * 3.6, 300);
    ctx.fillText(data.headline, inner.x - text * 0.12, y);

    // Secondary numbers share the headline's baseline, from the right edge inward.
    let x = right;
    ctx.textAlign = 'right';
    for (const stat of [...data.stats].reverse()) {
        ctx.font = font(text * 0.86);
        const labelW = ctx.measureText(stat.label).width;
        ctx.fillStyle = palette.muted;
        ctx.fillText(stat.label, x, y - text * 1.6);
        ctx.font = font(text * 1.3);
        const valueW = ctx.measureText(stat.value).width;
        ctx.fillStyle = palette.ink;
        ctx.fillText(stat.value, x, y);
        x -= Math.max(labelW, valueW) + text * 1.5;
    }
    ctx.textAlign = 'left';

    y += text * 2.2;
    const captionY = y;
    if (layout.legendBelow) y += text * 1.8;
    const legend = [
        { label: 'BT', color: data.curveColors.bt },
        ...(data.showEt ? [{ label: 'ET', color: data.curveColors.et }] : []),
        ...(data.showRor ? [{ label: 'RoR', color: data.curveColors.ror }] : []),
    ];
    ctx.font = font(text * 0.95);
    const dash = text * 1.15;
    const gap = text * 0.9;
    const legendW = legend.reduce((sum, item) => sum + dash + ctx.measureText(item.label).width + gap, 0);
    x = layout.legendBelow ? inner.x : right - legendW + gap;
    const captionW = layout.legendBelow ? inner.w : x - gap - inner.x;
    for (const item of legend) {
        ctx.fillStyle = cssColor(item.color);
        ctx.fillRect(x, y - text * 0.4, text * 0.8, text * 0.12);
        ctx.fillStyle = palette.muted;
        ctx.fillText(item.label, x + dash, y);
        x += dash + ctx.measureText(item.label).width + gap;
    }
    ctx.fillText(ellipsize(ctx, data.caption, captionW), inner.x, captionY);
    return y;
};

const drawCurve = (
    ctx: CanvasRenderingContext2D,
    points: readonly ShareCardPoint[],
    read: (point: ShareCardPoint) => number | null,
    toX: (t: number) => number,
    toY: (value: number) => number,
    color: string,
    width: number,
) => {
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.beginPath();
    let pen = false;
    for (const point of points) {
        const value = read(point);
        if (value == null || !Number.isFinite(value)) {
            pen = false;
            continue;
        }
        if (pen) ctx.lineTo(toX(point.t), toY(value));
        else ctx.moveTo(toX(point.t), toY(value));
        pen = true;
    }
    ctx.stroke();
};

/**
 * One column per event under the chart, in the order of the dots. Labels beside the dots would
 * collide whenever first crack and Drop are close.
 */
const drawEvents = ({ ctx, data, layout, palette, inner }: Frame): number => {
    const { text } = layout;
    const bottom = inner.y + inner.h;
    if (!data.events.length) return bottom;
    const column = inner.w / Math.max(3, data.events.length);
    data.events.forEach((event, index) => {
        const x = inner.x + index * column;
        const write = (line: string, size: number, color: string, baseline: number) => {
            ctx.font = font(size);
            ctx.fillStyle = color;
            ctx.fillText(ellipsize(ctx, line, column - text * 0.6), x, baseline);
        };
        write(event.label, text * 0.86, palette.muted, bottom - text * 2.9);
        write(event.value, text * 1.15, palette.ink, bottom - text * 1.45);
        write(formatElapsed(event.timeSec), text * 0.86, palette.muted, bottom - text * 0.2);
    });
    return bottom - text * 4.7;
};

const drawChart = (frame: Frame, top: number) => {
    const { ctx, data, layout, palette, inner } = frame;
    const { text } = layout;
    const { points } = data;
    const endSec = points[points.length - 1]?.t ?? 0;
    if (points.length < 2 || endSec <= 0) return;

    const plot: Box = { x: inner.x, y: top, w: inner.w, h: drawEvents(frame) - top };
    const ror = data.showRor ? rorRange(points) : null;
    const toX = (t: number) => plot.x + (t / endSec) * plot.w;
    const yOf = (range: Range) => (value: number) =>
        plot.y + plot.h - ((value - range.min) / (range.max - range.min)) * plot.h;
    const toY = yOf(temperatureRange(points, data.showEt));

    ctx.fillStyle = palette.line;
    ctx.fillRect(plot.x, plot.y + plot.h, plot.w, 2);

    ctx.save();
    ctx.beginPath();
    ctx.rect(plot.x, plot.y, plot.w, plot.h);
    ctx.clip();
    const thin = text * 0.09;
    if (ror) drawCurve(ctx, points, (point) => point.ror, toX, yOf(ror), cssColor(data.curveColors.ror), thin);
    if (data.showEt) drawCurve(ctx, points, (point) => point.et, toX, toY, cssColor(data.curveColors.et), thin);
    drawCurve(ctx, points, (point) => point.bt, toX, toY, cssColor(data.curveColors.bt), text * 0.16);
    ctx.restore();

    ctx.fillStyle = palette.ink;
    ctx.strokeStyle = palette.panel;
    ctx.lineWidth = text * 0.2;
    for (const event of data.events) {
        const bt = btAt(points, event.timeSec);
        if (bt == null) continue;
        ctx.beginPath();
        ctx.arc(toX(event.timeSec), toY(bt), text * 0.32, 0, Math.PI * 2);
        ctx.stroke();
        ctx.fill();
    }
};

/** Text drawn before its web font arrives would stay in the fallback font. */
export const loadCardFonts = (text: string): Promise<unknown> =>
    Promise.all([300, 400, 500].map((weight) => document.fonts.load(font(24, weight), `First Crack 0123${text}`)));

export const drawShareCard = (
    canvas: HTMLCanvasElement,
    data: ShareCardData,
    format: ShareCardFormat,
    logo: HTMLImageElement | null,
): void => {
    const layout = LAYOUTS[format];
    canvas.width = layout.width;
    canvas.height = layout.height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const { panel, pad, radius, text } = layout;
    const palette = readPalette();
    ctx.lineJoin = 'round';
    ctx.drawImage(backdrop(layout.width, layout.height, layout.logoY), 0, 0);
    ctx.fillStyle = palette.panel;
    ctx.beginPath();
    ctx.roundRect(panel.x, panel.y, panel.w, panel.h, radius);
    ctx.fill();
    const inner: Box = { x: panel.x + pad, y: panel.y + pad, w: panel.w - pad * 2, h: panel.h - pad * 1.75 };
    const frame: Frame = { ctx, data, layout, palette, inner };
    drawBrand(frame, logo);
    drawChart(frame, drawHeader(frame) + text * 1.2);
};
