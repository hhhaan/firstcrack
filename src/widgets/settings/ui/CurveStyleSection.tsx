import {
    CSS_CURVE_TOKENS,
    CURVE_CHANNELS,
    CURVE_LINE_TYPES,
    CURVE_WIDTH_MAX,
    CURVE_WIDTH_MIN,
    type CurveChannel,
    type CurveLineStyle,
    type CurveLineType,
    CurveSwatch,
    resetCurveStyles,
    TARGET_CURVE_TONES,
    updateCurveStyle,
    updateRoastSettings,
    useCurveStyles,
    useRoastSettings,
} from '@features/active-roast';
import { useThemeStore } from '@shared/store/theme';
import { SurfaceButton } from '@shared/ui/SurfaceButton';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@shared/ui/select/Select';
import { RotateCcw } from 'lucide-react';
import { useLayoutEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { CurveStyleColorInput } from './CurveStyleColorInput';
import { SettingsSection } from './SettingsSection';

const CHANNEL_LABEL_KEY: Record<CurveChannel, string> = {
    bt: 'curveStyleChannelBt',
    et: 'curveStyleChannelEt',
    ror: 'curveStyleChannelRor',
    etRor: 'curveStyleChannelEtRor',
    heat: 'controlHeat',
    fan: 'controlFan',
    drum: 'controlDrum',
};

/** `<input type="color">` only takes `#rrggbb`; theme tokens are oklch, so read them back through a canvas pixel. */
const readThemeHex = (cssVar: string): string => {
    const value = getComputedStyle(document.documentElement).getPropertyValue(cssVar.slice(4, -1)).trim();
    const ctx = value ? document.createElement('canvas').getContext('2d') : null;
    if (!ctx) return '#000000';
    ctx.fillStyle = value;
    ctx.fillRect(0, 0, 1, 1);
    const [r, g, b] = ctx.getImageData(0, 0, 1, 1).data;
    return `#${[r, g, b].map((v) => v.toString(16).padStart(2, '0')).join('')}`;
};

const readThemeHexForChannels = (): Record<CurveChannel, string> => {
    const map: Partial<Record<CurveChannel, string>> = {};
    for (const channel of CURVE_CHANNELS) {
        map[channel] = readThemeHex(CSS_CURVE_TOKENS[channel].current);
    }
    return map as Record<CurveChannel, string>;
};

/**
 * `useThemeStore.setTheme` calls `applyThemeToDOM` before updating `resolvedTheme`.
 * Re-read token hex in layout effect so the picker fallback always matches the class on `<html>`.
 */
const useThemeHexForChannels = (resolvedTheme: string) => {
    const [themeHexByChannel, setThemeHexByChannel] = useState(readThemeHexForChannels);
    useLayoutEffect(() => {
        void resolvedTheme;
        setThemeHexByChannel(readThemeHexForChannels());
    }, [resolvedTheme]);
    return themeHexByChannel;
};

const WidthInput = ({ value, label, onCommit }: { value: number; label: string; onCommit: (v: number) => void }) => {
    const [draft, setDraft] = useState<string | null>(null);
    const commit = () => {
        const next = Number(draft);
        if (draft?.trim() && Number.isFinite(next) && next >= CURVE_WIDTH_MIN && next <= CURVE_WIDTH_MAX) {
            onCommit(next);
        }
        setDraft(null);
    };
    return (
        <input
            type="number"
            min={CURVE_WIDTH_MIN}
            max={CURVE_WIDTH_MAX}
            step={0.1}
            value={draft ?? String(value)}
            aria-label={label}
            onChange={(event) => setDraft(event.currentTarget.value)}
            onBlur={commit}
            onKeyDown={(event) => {
                if (event.key === 'Enter') commit();
            }}
            className="h-7 w-14 rounded-md border border-transparent bg-surface px-2 text-right font-mono text-[13px] text-primary shadow-(--shadow-inset) outline-none focus-visible:border-secondary"
        />
    );
};

const LineTypeSelect = ({
    value,
    preview,
    label,
    onChange,
}: {
    value: CurveLineType;
    preview: CurveLineStyle;
    label: string;
    onChange: (v: CurveLineType) => void;
}) => {
    const { t } = useTranslation();
    return (
        <Select
            value={value}
            onValueChange={(next) => {
                const type = CURVE_LINE_TYPES.find((option) => option === next);
                if (type) onChange(type);
            }}
        >
            <SelectTrigger className="h-7 w-16 rounded-lg px-2" aria-label={label}>
                <SelectValue />
            </SelectTrigger>
            <SelectContent>
                {CURVE_LINE_TYPES.map((type) => (
                    <SelectItem key={type} value={type}>
                        <CurveSwatch style={{ ...preview, type }} className="w-8 align-middle" />
                        <span className="sr-only">{t(`settings.tabs.roast.curveLineType.${type}`)}</span>
                    </SelectItem>
                ))}
            </SelectContent>
        </Select>
    );
};

export const CurveStyleSection = () => {
    const { t } = useTranslation();
    const tk = (key: string) => t(`settings.tabs.roast.${key}`);
    const { curveStyles, targetCurveTone } = useRoastSettings();
    const curves = useCurveStyles();
    const resolvedTheme = useThemeStore((state) => state.resolvedTheme);
    const themeHexByChannel = useThemeHexForChannels(resolvedTheme);

    return (
        <SettingsSection group="display">
            <SettingsSection.Header title={tk('curveStyles')} description={tk('curveStylesDescription')} />
            <SettingsSection.Body className="grid gap-3">
                <div className="flex items-center justify-between gap-4">
                    <div className="min-w-0">
                        <p className="m-0 text-sm text-primary">{tk('targetCurveTone')}</p>
                        <p className="m-0 mt-0.5 text-xs leading-relaxed text-muted">
                            {tk('targetCurveToneDescription')}
                        </p>
                    </div>
                    <Select
                        value={targetCurveTone}
                        onValueChange={(next) => {
                            const tone = TARGET_CURVE_TONES.find((option) => option === next);
                            if (tone) updateRoastSettings({ targetCurveTone: tone });
                        }}
                    >
                        <SelectTrigger className="h-8 w-32 rounded-lg text-[13px]" aria-label={tk('targetCurveTone')}>
                            <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                            {TARGET_CURVE_TONES.map((tone) => (
                                <SelectItem key={tone} value={tone}>
                                    {tk(`targetCurveToneValue.${tone}`)}
                                </SelectItem>
                            ))}
                        </SelectContent>
                    </Select>
                </div>
                <ul className="m-0 grid list-none grid-cols-2 gap-x-6 gap-y-1 p-0">
                    {CURVE_CHANNELS.map((channel) => {
                        const style = curveStyles[channel];
                        const name = tk(CHANNEL_LABEL_KEY[channel]);
                        const part = (key: string) => `${name} ${tk(key)}`;
                        return (
                            <li
                                key={channel}
                                className="grid grid-cols-[minmax(0,1fr)_auto_auto_auto] items-center gap-2 border-t border-border-subtle py-1 text-[13px]"
                            >
                                <span className="flex min-w-0 items-center gap-2 font-medium text-primary">
                                    <span className="truncate">{name}</span>
                                </span>
                                <span className="flex items-center">
                                    <button
                                        type="button"
                                        title={tk('curveStyleThemeColor')}
                                        aria-label={part('curveStyleThemeColor')}
                                        onClick={() => updateCurveStyle(channel, { color: null })}
                                        className={`rounded p-1 text-muted hover:text-primary cursor-pointer ${style.color ? '' : 'invisible'}`}
                                    >
                                        <RotateCcw size={13} strokeWidth={2} />
                                    </button>
                                    <CurveStyleColorInput
                                        value={style.color}
                                        themeFallback={themeHexByChannel[channel]}
                                        label={part('curveStyleColor')}
                                        onCommit={(color) => updateCurveStyle(channel, { color })}
                                    />
                                </span>
                                <WidthInput
                                    value={style.width}
                                    label={part('curveStyleCurrentWidth')}
                                    onCommit={(width) => updateCurveStyle(channel, { width })}
                                />
                                <LineTypeSelect
                                    value={style.lineType}
                                    preview={curves[channel].current}
                                    label={part('curveStyleCurrentLine')}
                                    onChange={(lineType) => updateCurveStyle(channel, { lineType })}
                                />
                            </li>
                        );
                    })}
                </ul>
                <SurfaceButton
                    className="justify-self-start"
                    icon={<RotateCcw size={14} strokeWidth={2} />}
                    onClick={resetCurveStyles}
                >
                    {tk('curveStylesReset')}
                </SurfaceButton>
            </SettingsSection.Body>
        </SettingsSection>
    );
};
