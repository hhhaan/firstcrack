/**
 * Daily environment report: one Sentry info event per device per local day, so rendering
 * reports (thin titles, odd fonts) can be matched to the user's OS, WebView engine and display.
 * Native values come from the `environment_snapshot` command; the rest is what the webview sees.
 * No identifying values: no hostname, no window title, no user text.
 */
import * as Sentry from '@sentry/react';
import { invoke } from '@tauri-apps/api/core';
import { arch, locale, version } from '@tauri-apps/plugin-os';

const STORAGE_KEY = 'fc_environment_report_day';

interface NativeSnapshot {
    webview_version: string;
    font_smoothing: number | null;
    monitors: { name: string | null; width: number; height: number; scale: number }[];
}

const localDay = () => new Date().toLocaleDateString('sv-SE');

const media = (query: string) => window.matchMedia(query).matches;

/** Layout width of one word, per font setup. Equal widths mean the engine resolves Inter's opsz axis like ours. */
const measureTitleWidths = async () => {
    const setups = {
        inter_auto: { fontFamily: 'Inter', fontOpticalSizing: 'auto' },
        inter_opsz_off: { fontFamily: 'Inter', fontOpticalSizing: 'none' },
        fc_title: { fontFamily: '"FC Title"', fontOpticalSizing: 'auto' },
    } as const;
    await Promise.all([document.fonts.load('400 36px Inter'), document.fonts.load('400 36px "FC Title"')]);
    const widths: Record<string, number> = {};
    for (const [key, style] of Object.entries(setups)) {
        const span = document.createElement('span');
        Object.assign(span.style, style, {
            position: 'absolute',
            visibility: 'hidden',
            whiteSpace: 'nowrap',
            fontSize: '36px',
            fontWeight: '400',
            letterSpacing: '0.24px',
        });
        span.textContent = 'Machines';
        document.body.append(span);
        widths[key] = Math.round(span.getBoundingClientRect().width * 1000) / 1000;
        span.remove();
    }
    return widths;
};

const collect = async () => {
    const [native, osLocale, titleWidths] = await Promise.all([
        invoke<NativeSnapshot>('environment_snapshot'),
        locale(),
        measureTitleWidths(),
    ]);
    const osVersion = version();
    const osArch = arch();
    // Sentry normalizes to depth 3, so each context stays one level deep.
    return {
        native: {
            webview_version: native.webview_version,
            font_smoothing: native.font_smoothing ?? 'default',
            monitors: native.monitors.map((m) => `${m.name ?? '?'} ${m.width}x${m.height}@${m.scale}`).join(' | '),
        },
        os_env: { version: osVersion, arch: osArch, locale: osLocale ?? 'unknown' },
        display: {
            device_pixel_ratio: window.devicePixelRatio,
            screen: `${screen.width}x${screen.height}`,
            available: `${screen.availWidth}x${screen.availHeight}`,
            viewport: `${window.innerWidth}x${window.innerHeight}`,
            color_depth: screen.colorDepth,
            color_gamut_p3: media('(color-gamut: p3)'),
            cpu_cores: navigator.hardwareConcurrency,
        },
        preferences: {
            languages: navigator.languages.join(','),
            time_zone: Intl.DateTimeFormat().resolvedOptions().timeZone,
            dark: media('(prefers-color-scheme: dark)'),
            more_contrast: media('(prefers-contrast: more)'),
            reduced_motion: media('(prefers-reduced-motion: reduce)'),
            reduced_transparency: media('(prefers-reduced-transparency: reduce)'),
            user_agent: navigator.userAgent,
        },
        fonts: {
            faces: [...document.fonts].map((face) => `${face.family} ${face.weight}: ${face.status}`).join(' | '),
        },
        title_widths: titleWidths,
    };
};

/** Call once the user is known. Sends at most once per local day; a failed send retries next launch. */
export const reportEnvironmentDaily = async () => {
    if (!('__TAURI_INTERNALS__' in window)) return;
    const today = localDay();
    if (localStorage.getItem(STORAGE_KEY) === today) return;
    try {
        const snapshot = await collect();
        Sentry.captureMessage('environment snapshot', {
            level: 'info',
            fingerprint: ['environment-snapshot'],
            tags: {
                event: 'environment_snapshot',
                'os.release': snapshot.os_env.version,
                'display.dpr': String(snapshot.display.device_pixel_ratio),
                'font.smoothing': String(snapshot.native.font_smoothing),
            },
            contexts: snapshot,
        });
        localStorage.setItem(STORAGE_KEY, today);
    } catch {
        // Diagnostics only: a missing command or plugin must never surface to the user.
    }
};
