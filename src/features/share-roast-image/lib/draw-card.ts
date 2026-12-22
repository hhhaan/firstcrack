import { formatElapsed } from '@shared/lib/format';
import {
    type Box,
    btAt,
    curveBoxes,
    placeLabel,
    type Range,
    rorRange,
    temperatureRange,
    ticksIn,
    timeTicks,
} from './scale';
import type { ShareCardData, ShareCardFormat, ShareCardOptions, ShareCardPoint, ShareCardTheme } from './types';

type Layout = {
    width: number;
    height: number;
    padX: number;
    padTop: number;
    padBottom: number;
    title: number;
    text: number;
    stat: number;
    statColumns: number;
};

/** Story keeps clear of the strips where Instagram draws its own controls. */
export const CARD_LAYOUTS: Record<ShareCardFormat, Layout> = {
    square: {
        width: 1080,
        height: 1080,
        padX: 64,
        padTop: 60,
        padBottom: 60,
        title: 52,
        text: 22,
        stat: 44,
        statColumns: 4,
    },
    story: {
        width: 1080,
        height: 1920,
        padX: 72,
        padTop: 250,
        padBottom: 260,
        title: 68,
        text: 26,
        stat: 60,
        statColumns: 2,
    },
    wide: {
        width: 1600,
        height: 900,
        padX: 72,
        padTop: 56,
        padBottom: 52,
        title: 48,
        text: 22,
        stat: 44,
        statColumns: 4,
    },
};

const FONT = '"Inter", "SUIT", system-ui, sans-serif';
const font = (size: number, weight = 400) => `${weight} ${size}px ${FONT}`;

const THEME_TOKENS = {
    light: { bg: '--color-main-bg', ink: '--color-primary', muted: '--color-muted', line: '--color-border' },
    dark: {
        bg: '--color-palette-black',
        ink: '--color-on-action',
        muted: '--color-palette-gray',
        line: '--color-palette-gray-dark',
    },
} as const satisfies Record<ShareCardTheme, Record<string, string>>;

type Palette = Record<keyof (typeof THEME_TOKENS)['light'], string> & { phaseInk: string };

/** Canvas does not resolve CSS variables. */
const cssColor = (value: string): string => {
    const token = /^var\((--[\w-]+)\)$/.exec(value)?.[1];
    return token ? getComputedStyle(document.documentElement).getPropertyValue(token).trim() : value;
};

const readPalette = (theme: ShareCardTheme): Palette => {
    const token = (name: string) => cssColor(`var(${name})`);
    const tokens = THEME_TOKENS[theme];
    return {
        bg: token(tokens.bg),
        ink: token(tokens.ink),
        muted: token(tokens.muted),
        line: token(tokens.line),
        phaseInk: token('--color-primary'),
    };
};

const ellipsize = (ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string => {
    if (ctx.measureText(text).width <= maxWidth) return text;
    const chars = [...text];
    while (chars.length && ctx.measureText(`${chars.join('')}…`).width > maxWidth) chars.pop();
    return `${chars.join('').trimEnd()}…`;
};

/** Up to `maxLines`; breaks at spaces, or inside a word that is wider than the line. */
const wrap = (ctx: CanvasRenderingContext2D, text: string, maxWidth: number, maxLines: number): string[] => {
    const lines: string[] = [];
    let rest = text.trim();
    while (rest && lines.length < maxLines - 1 && ctx.measureText(rest).width > maxWidth) {
        const chars = [...rest];
        let fit = chars.length;
        while (fit > 1 && ctx.measureText(chars.slice(0, fit).join('')).width > maxWidth) fit -= 1;
        const head = chars.slice(0, fit).join('');
        const space = chars[fit] === ' ' ? head.length : head.lastIndexOf(' ');
        const cut = space > 0 ? space : head.length;
        lines.push(rest.slice(0, cut).trimEnd());
        rest = rest.slice(cut).trimStart();
    }
    if (rest) lines.push(ellipsize(ctx, rest, maxWidth));
    return lines;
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

type Frame = {
    ctx: CanvasRenderingContext2D;
    data: ShareCardData;
    options: ShareCardOptions;
    layout: Layout;
    palette: Palette;
};

/** Brand, date, title. Returns the y where the header ends. */
const drawHeader = ({ ctx, data, options, layout, palette }: Frame, logo: HTMLImageElement | null): number => {
    const { padX, padTop, width, text, title } = layout;
    const inner = width - padX * 2;
    const logoH = text * 1.25;
    const mid = padTop + logoH / 2;
    const logoW = logo ? drawLogo(ctx, logo, padX, padTop, logoH, palette.ink) + text * 0.6 : 0;
    ctx.textBaseline = 'middle';
    ctx.fillStyle = palette.ink;
    ctx.font = font(text, 600);
    ctx.fillText('First Crack', padX + logoW, mid);
    ctx.fillStyle = palette.muted;
    ctx.font = font(text);
    ctx.textAlign = 'right';
    ctx.fillText(data.date, width - padX, mid);
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';

    let y = padTop + logoH;
    if (!options.showTitle) return y;
    y += title * 0.7;
    ctx.fillStyle = palette.ink;
    ctx.font = font(title, 600);
    for (const line of wrap(ctx, data.title, inner, options.format === 'wide' ? 1 : 2)) {
        y += title * 1.15;
        ctx.fillText(line, padX, y - title * 0.2);
    }
    if (data.subtitle) {
        ctx.fillStyle = palette.muted;
        ctx.font = font(text * 1.1);
        y += text * 1.7;
        ctx.fillText(ellipsize(ctx, data.subtitle, inner), padX, y - text * 0.35);
    }
    return y;
};

/** Result numbers along the bottom edge. Returns the y where they start. */
const drawStats = ({ ctx, data, layout, palette }: Frame): number => {
    const { padX, padBottom, width, height, text, stat, statColumns } = layout;
    const rowH = text * 1.5 + stat * 1.1;
    const rowGap = stat * 0.7;
    const rows = Math.ceil(data.stats.length / statColumns);
    const top = height - padBottom - rows * rowH - (rows - 1) * rowGap;
    const column = (width - padX * 2) / statColumns;
    data.stats.forEach((item, index) => {
        const x = padX + (index % statColumns) * column;
        const y = top + Math.floor(index / statColumns) * (rowH + rowGap);
        ctx.fillStyle = palette.muted;
        ctx.font = font(text);
        ctx.fillText(ellipsize(ctx, item.label, column - text), x, y + text);
        ctx.fillStyle = palette.ink;
        ctx.font = font(stat, 600);
        ctx.fillText(ellipsize(ctx, item.value, column - text), x, y + rowH - stat * 0.12);
    });
    return top;
};

const drawLegend = ({ ctx, layout, palette }: Frame, items: { label: string; color: string }[], y: number) => {
    const { padX, text } = layout;
    ctx.font = font(text * 0.9, 500);
    let x = padX;
    for (const item of items) {
        ctx.fillStyle = item.color;
        ctx.beginPath();
        ctx.roundRect(x, y - text * 0.42, text, text * 0.22, text * 0.11);
        ctx.fill();
        x += text * 1.4;
        ctx.fillStyle = palette.muted;
        ctx.fillText(item.label, x, y);
        x += ctx.measureText(item.label).width + text * 1.2;
    }
};

const drawPhases = ({ ctx, data, layout, palette }: Frame, box: Box, toX: (t: number) => number) => {
    const gap = 4;
    const { text } = layout;
    ctx.textBaseline = 'middle';
    data.phases.forEach((phase, index) => {
        const x = toX(phase.startSec) + (index ? gap / 2 : 0);
        const w = toX(phase.endSec) - x - (index < data.phases.length - 1 ? gap / 2 : 0);
        if (w <= 0) return;
        ctx.fillStyle = cssColor(phase.color);
        ctx.beginPath();
        ctx.roundRect(x, box.y, w, box.h, Math.min(10, w / 2));
        ctx.fill();
        const time = formatElapsed(phase.endSec - phase.startSec);
        // The fullest label that fits; a sliver of a phase stays unlabeled.
        ctx.font = font(text * 0.86, 600);
        const label = [`${phase.name}  ${time} · ${phase.pct}%`, `${time} · ${phase.pct}%`, `${phase.pct}%`].find(
            (candidate) => ctx.measureText(candidate).width <= w - text,
        );
        if (!label) return;
        ctx.fillStyle = palette.phaseInk;
        ctx.textAlign = 'center';
        ctx.fillText(label, x + w / 2, box.y + box.h / 2);
        ctx.textAlign = 'left';
    });
    ctx.textBaseline = 'alphabetic';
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

const drawEvents = (
    { ctx, data, layout, palette }: Frame,
    plot: Box,
    toX: (t: number) => number,
    toY: (value: number) => number,
    btColor: string,
    curves: readonly Box[],
) => {
    const { text } = layout;
    const nameSize = text * 0.82;
    const dots = data.events.flatMap((event) => {
        const bt = btAt(data.points, event.timeSec);
        return bt == null ? [] : [{ event, x: toX(event.timeSec), y: toY(bt) }];
    });
    const r = text * 0.36;
    const taken: Box[] = dots.map(({ x, y }) => ({ x: x - r, y: y - r, w: r * 2, h: r * 2 }));
    for (const { event, x, y } of dots) {
        ctx.fillStyle = palette.bg;
        ctx.strokeStyle = btColor;
        ctx.lineWidth = text * 0.18;
        ctx.beginPath();
        ctx.arc(x, y, r, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();

        ctx.font = font(nameSize);
        const nameW = ctx.measureText(event.label).width;
        ctx.font = font(text, 600);
        const w = Math.max(nameW, ctx.measureText(event.value).width);
        const size = { w, h: nameSize + text * 1.15 };
        // Clear of the curves when there is room; over a curve is still better than unlabeled.
        const box =
            placeLabel({ x, y }, size, text * 0.6, plot, [...taken, ...curves]) ??
            placeLabel({ x, y }, size, text * 0.6, plot, taken);
        if (!box) continue;
        taken.push(box);
        // A background outline keeps the text readable where a curve passes behind it.
        ctx.strokeStyle = palette.bg;
        ctx.lineWidth = text * 0.35;
        const write = (line: string, lineFont: string, color: string, baseline: number) => {
            ctx.font = lineFont;
            ctx.strokeText(line, box.x, baseline);
            ctx.fillStyle = color;
            ctx.fillText(line, box.x, baseline);
        };
        write(event.label, font(nameSize), palette.muted, box.y + nameSize * 0.85);
        write(event.value, font(text, 600), palette.ink, box.y + box.h - text * 0.15);
    }
};

const drawChart = (frame: Frame, top: number, bottom: number) => {
    const { ctx, data, options, layout, palette } = frame;
    const { padX, width, text } = layout;
    const { points } = data;
    const endSec = points[points.length - 1]?.t ?? 0;
    if (points.length < 2 || endSec <= 0) return;

    const colors = {
        bt: cssColor(data.curveColors.bt),
        et: cssColor(data.curveColors.et),
        ror: cssColor(data.curveColors.ror),
    };
    const ror = options.showRor ? rorRange(points) : null;
    const showEt = options.showEt && points.some((point) => point.et != null);
    drawLegend(
        frame,
        [
            { label: `BT ${data.unitLabel}`, color: colors.bt },
            ...(showEt ? [{ label: `ET ${data.unitLabel}`, color: colors.et }] : []),
            ...(ror ? [{ label: `RoR ${data.unitLabel}/min`, color: colors.ror }] : []),
        ],
        top + text,
    );

    const phaseH = data.phases.length ? text * 1.9 : 0;
    const axisLeft = text * 2.3;
    const axisRight = ror ? text * 1.9 : 0;
    const plot: Box = { x: padX + axisLeft, y: top + text * 2, w: width - padX * 2 - axisLeft - axisRight, h: 0 };
    plot.h = bottom - phaseH - text * 2 - plot.y;
    const temp = temperatureRange(points, showEt);
    const toX = (t: number) => plot.x + (t / endSec) * plot.w;
    const yOf = (range: Range) => (value: number) =>
        plot.y + plot.h - ((value - range.min) / (range.max - range.min)) * plot.h;
    const toY = yOf(temp);

    ctx.font = font(text * 0.82);
    ctx.textBaseline = 'middle';
    for (const tick of ticksIn(temp, options.format === 'story' ? 6 : 5)) {
        ctx.save();
        ctx.globalAlpha = options.theme === 'dark' ? 0.4 : 1;
        ctx.fillStyle = palette.line;
        ctx.fillRect(plot.x, Math.round(toY(tick)), plot.w, 1.5);
        ctx.restore();
        ctx.fillStyle = palette.muted;
        ctx.fillText(String(tick), padX, toY(tick));
    }
    if (ror) {
        ctx.textAlign = 'right';
        ctx.fillStyle = palette.muted;
        for (const tick of ticksIn({ min: 0, max: ror.max / 2 }, 3))
            ctx.fillText(String(tick), width - padX, yOf(ror)(tick));
        ctx.textAlign = 'left';
    }
    ctx.textBaseline = 'alphabetic';
    ctx.textAlign = 'center';
    ctx.fillStyle = palette.muted;
    for (const tick of timeTicks(endSec)) ctx.fillText(formatElapsed(tick), toX(tick), plot.y + plot.h + text * 1.3);
    ctx.textAlign = 'left';

    ctx.save();
    ctx.beginPath();
    ctx.rect(plot.x, plot.y, plot.w, plot.h);
    ctx.clip();
    if (ror) drawCurve(ctx, points, (point) => point.ror, toX, yOf(ror), colors.ror, text * 0.14);
    if (showEt) drawCurve(ctx, points, (point) => point.et, toX, toY, colors.et, text * 0.14);
    drawCurve(ctx, points, (point) => point.bt, toX, toY, colors.bt, text * 0.28);
    ctx.restore();

    const line = (read: (point: ShareCardPoint) => number | null) =>
        curveBoxes(
            points.flatMap((point) => {
                const value = read(point);
                return value == null ? [] : [{ x: toX(point.t), y: toY(value) }];
            }),
        );
    drawEvents(frame, plot, toX, toY, colors.bt, [
        ...line((point) => point.bt),
        ...(showEt ? line((point) => point.et) : []),
    ]);
    drawPhases(frame, { x: plot.x, y: bottom - phaseH, w: plot.w, h: phaseH }, toX);
};

/** Text drawn before its web font arrives would stay in the fallback font. */
export const loadCardFonts = (text: string): Promise<unknown> =>
    Promise.all([400, 500, 600].map((weight) => document.fonts.load(font(24, weight), `First Crack 0123${text}`)));

export const drawShareCard = (
    canvas: HTMLCanvasElement,
    data: ShareCardData,
    options: ShareCardOptions,
    logo: HTMLImageElement | null,
): void => {
    const layout = CARD_LAYOUTS[options.format];
    canvas.width = layout.width;
    canvas.height = layout.height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const palette = readPalette(options.theme);
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    ctx.fillStyle = palette.bg;
    ctx.fillRect(0, 0, layout.width, layout.height);
    const frame: Frame = { ctx, data, options, layout, palette };
    const headerEnd = drawHeader(frame, logo);
    const statsStart = drawStats(frame);
    drawChart(frame, headerEnd + layout.text * 1.6, statsStart - layout.text * 1.8);
};
