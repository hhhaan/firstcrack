import { downloadBlob } from '@shared/lib/download';
import { logger } from '@shared/lib/logger';
import { useToastStore } from '@shared/store/toast';
import { Button } from '@shared/ui/Button';
import { ModalHeader } from '@shared/ui/modal-shell/ModalHeader';
import { ModalShell } from '@shared/ui/modal-shell/ModalShell';
import { modalPanel } from '@shared/ui/modal-shell/modalPanel';
import { SegmentedControl } from '@shared/ui/SegmentedControl';
import { Switch } from '@shared/ui/Switch';
import { Check, Copy, Download, Share } from 'lucide-react';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { drawShareCard, loadCardFonts } from '../lib/draw-card';
import type { ShareCardData, ShareCardFormat, ShareCardOptions, ShareCardTheme } from '../lib/types';

const FORMATS: readonly ShareCardFormat[] = ['square', 'story', 'wide'];
const THEMES: readonly ShareCardTheme[] = ['light', 'dark'];
const COPIED_MS = 1500;

const loadLogo = async (): Promise<HTMLImageElement | null> => {
    const image = new Image();
    image.src = `${import.meta.env.BASE_URL}logo.png`;
    try {
        await image.decode();
        return image;
    } catch {
        // The wordmark still names the app.
        return null;
    }
};

const toPng = (canvas: HTMLCanvasElement): Promise<Blob> =>
    new Promise((resolve, reject) =>
        canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('share image encoding failed'))), 'image/png'),
    );

/** Not every desktop webview has a share sheet that takes files. */
const canShareFiles = (): boolean =>
    typeof navigator.canShare === 'function' &&
    navigator.canShare({ files: [new File([], 'roast.png', { type: 'image/png' })] });

const Field = ({ label, children }: { label: string; children: ReactNode }) => (
    <div>
        <div className="mb-2 text-xs font-medium text-muted">{label}</div>
        {children}
    </div>
);

type ShareRoastImageModalProps = {
    data: ShareCardData;
    filename: string;
    initialShowEt: boolean;
    initialShowRor: boolean;
    onClose: () => void;
};

/** Mount only while open. The preview canvas is the exported image, at full size. */
export const ShareRoastImageModal = ({
    data,
    filename,
    initialShowEt,
    initialShowRor,
    onClose,
}: ShareRoastImageModalProps) => {
    const { t } = useTranslation();
    const canvasRef = useRef<HTMLCanvasElement>(null);
    const [options, setOptions] = useState<ShareCardOptions>({
        format: 'square',
        theme: 'light',
        showTitle: true,
        showEt: initialShowEt,
        showRor: initialShowRor,
    });
    /** Undefined until the fonts and logo are in; null when the logo could not load. */
    const [logo, setLogo] = useState<HTMLImageElement | null>();
    const [copied, setCopied] = useState(false);
    const [shareable] = useState(canShareFiles);
    const ready = logo !== undefined;
    const glyphs = [
        data.title,
        data.subtitle,
        data.date,
        ...data.events.map((event) => event.label),
        ...data.phases.map((phase) => phase.name),
        ...data.stats.map((stat) => stat.label),
    ].join('');

    useEffect(() => {
        let active = true;
        // A font that fails to load falls back to the system font.
        void Promise.all([loadLogo(), loadCardFonts(glyphs).catch(() => undefined)]).then(([image]) => {
            if (active) setLogo(image);
        });
        return () => {
            active = false;
        };
    }, [glyphs]);

    useEffect(() => {
        if (canvasRef.current && logo !== undefined) drawShareCard(canvasRef.current, data, options, logo);
    }, [data, options, logo]);

    useEffect(() => {
        if (!copied) return;
        const timer = setTimeout(() => setCopied(false), COPIED_MS);
        return () => clearTimeout(timer);
    }, [copied]);

    const set = (patch: Partial<ShareCardOptions>) => {
        setCopied(false);
        setOptions((current) => ({ ...current, ...patch }));
    };

    const run = async (action: (canvas: HTMLCanvasElement) => Promise<void>, failedKey: string) => {
        if (!canvasRef.current) return;
        try {
            await action(canvasRef.current);
        } catch (error) {
            // Closing the share sheet is not a failure.
            if (error instanceof DOMException && error.name === 'AbortError') return;
            logger.capture(error, { feature: 'share-roast-image' });
            useToastStore.getState().show(t(failedKey), 'error');
        }
    };

    const copy = () =>
        run(async (canvas) => {
            // WebKit accepts the write only when it starts inside the click, so pass the pending PNG.
            await navigator.clipboard.write([new ClipboardItem({ 'image/png': toPng(canvas) })]);
            setCopied(true);
        }, 'history.share.copyFailed');

    const save = () =>
        run(async (canvas) => {
            downloadBlob(await toPng(canvas), filename);
            useToastStore.getState().show(t('history.share.saved', { filename }), 'success');
        }, 'history.share.saveFailed');

    const share = () =>
        run(async (canvas) => {
            await navigator.share({ files: [new File([await toPng(canvas)], filename, { type: 'image/png' })] });
        }, 'history.share.shareFailed');

    const toggles = [
        { key: 'showTitle', label: t('history.share.showTitle') },
        { key: 'showEt', label: 'ET' },
        { key: 'showRor', label: 'RoR' },
    ] as const;

    return (
        <ModalShell
            onClose={onClose}
            labelledBy="share-roast-title"
            contentClassName={modalPanel.formXl}
            data-testid="share-roast-modal"
        >
            <ModalHeader
                title={t('history.share.title')}
                titleId="share-roast-title"
                onClose={onClose}
                className="px-7 pt-6 pb-4"
                titleClassName="font-(--font-display) text-xl text-primary tracking-[-0.02em] m-0"
            />
            <div className="grid min-h-0 grid-cols-[minmax(0,1fr)_260px] gap-7 px-7 pb-7">
                <div className="flex h-[min(560px,calc(100vh-180px))] items-center justify-center rounded-xl bg-surface p-5">
                    <canvas
                        ref={canvasRef}
                        role="img"
                        aria-label={t('history.share.preview')}
                        data-testid="share-roast-canvas"
                        data-ready={ready}
                        className={`max-h-full max-w-full rounded-lg shadow-(--shadow-card) ${ready ? '' : 'invisible'}`}
                    />
                </div>
                <div className="flex min-w-0 flex-col gap-6">
                    <Field label={t('history.share.format')}>
                        <SegmentedControl
                            fill
                            aria-label={t('history.share.format')}
                            value={options.format}
                            onValueChange={(format) => set({ format })}
                            options={FORMATS.map((value) => ({ value, label: t(`history.share.formats.${value}`) }))}
                        />
                    </Field>
                    <Field label={t('history.share.background')}>
                        <SegmentedControl
                            fill
                            aria-label={t('history.share.background')}
                            value={options.theme}
                            onValueChange={(theme) => set({ theme })}
                            options={THEMES.map((value) => ({ value, label: t(`history.share.themes.${value}`) }))}
                        />
                    </Field>
                    <Field label={t('history.share.include')}>
                        <div className="grid gap-3">
                            {toggles.map(({ key, label }) => (
                                <label
                                    key={key}
                                    className="flex cursor-pointer items-center justify-between gap-3 text-[13px] text-primary"
                                >
                                    {label}
                                    <Switch
                                        checked={options[key]}
                                        onCheckedChange={(checked) => set({ [key]: checked })}
                                    />
                                </label>
                            ))}
                        </div>
                    </Field>
                    <div className="mt-auto grid gap-2.5">
                        {shareable && (
                            <Button
                                variant="outline"
                                disabled={!ready}
                                onClick={() => void share()}
                                icon={<Share size={14} strokeWidth={2} aria-hidden="true" />}
                            >
                                {t('history.share.shareTo')}
                            </Button>
                        )}
                        <Button
                            variant="outline"
                            disabled={!ready}
                            onClick={() => void copy()}
                            data-testid="share-roast-copy"
                            icon={
                                copied ? (
                                    <Check size={14} strokeWidth={2} aria-hidden="true" />
                                ) : (
                                    <Copy size={14} strokeWidth={2} aria-hidden="true" />
                                )
                            }
                        >
                            {copied ? t('history.share.copied') : t('history.share.copy')}
                        </Button>
                        <Button
                            disabled={!ready}
                            onClick={() => void save()}
                            data-testid="share-roast-save"
                            icon={<Download size={14} strokeWidth={2} aria-hidden="true" />}
                        >
                            {t('history.share.save')}
                        </Button>
                    </div>
                </div>
            </div>
        </ModalShell>
    );
};
