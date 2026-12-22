import { downloadBlob } from '@shared/lib/download';
import { logger } from '@shared/lib/logger';
import { useToastStore } from '@shared/store/toast';
import { Button } from '@shared/ui/Button';
import { ModalHeader } from '@shared/ui/modal-shell/ModalHeader';
import { ModalShell } from '@shared/ui/modal-shell/ModalShell';
import { modalPanel } from '@shared/ui/modal-shell/modalPanel';
import { SegmentedControl } from '@shared/ui/SegmentedControl';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { drawShareCard, loadCardFonts } from '../lib/draw-card';
import type { ShareCardData, ShareCardFormat } from '../lib/types';

const FORMATS: readonly ShareCardFormat[] = ['story', 'card'];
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

type ShareRoastImageModalProps = { data: ShareCardData; filename: string; onClose: () => void };

/** Mount only while open. The preview canvas is the exported image, at full size. */
export const ShareRoastImageModal = ({ data, filename, onClose }: ShareRoastImageModalProps) => {
    const { t } = useTranslation();
    const canvasRef = useRef<HTMLCanvasElement>(null);
    const [format, setFormat] = useState<ShareCardFormat>('story');
    /** Undefined until the fonts and logo are in; null when the logo could not load. */
    const [logo, setLogo] = useState<HTMLImageElement | null>();
    const [copied, setCopied] = useState(false);
    const ready = logo !== undefined;
    const glyphs = [
        data.title,
        data.caption,
        ...data.events.map((event) => event.label),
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
        if (canvasRef.current && logo !== undefined) drawShareCard(canvasRef.current, data, format, logo);
    }, [data, format, logo]);

    useEffect(() => {
        if (!copied) return;
        const timer = setTimeout(() => setCopied(false), COPIED_MS);
        return () => clearTimeout(timer);
    }, [copied]);

    const run = async (action: (canvas: HTMLCanvasElement) => Promise<void>, failedKey: string) => {
        if (!canvasRef.current) return;
        try {
            await action(canvasRef.current);
        } catch (error) {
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

    return (
        <ModalShell
            onClose={onClose}
            labelledBy="share-roast-title"
            contentClassName={modalPanel.formLg}
            data-testid="share-roast-modal"
        >
            <ModalHeader
                title={t('history.share.title')}
                titleId="share-roast-title"
                onClose={onClose}
                className="px-6 pt-5 pb-4"
                titleClassName="m-0 text-sm font-medium text-secondary"
            />
            <div className="flex h-[min(600px,calc(100vh-220px))] items-center justify-center px-6">
                <canvas
                    ref={canvasRef}
                    role="img"
                    aria-label={t('history.share.preview')}
                    data-testid="share-roast-canvas"
                    data-ready={ready}
                    className={`max-h-full max-w-full rounded-3xl normal-nums [font-feature-settings:normal] ${ready ? '' : 'invisible'}`}
                />
            </div>
            <div className="flex items-center gap-2 px-6 pt-5 pb-6">
                <SegmentedControl
                    aria-label={t('history.share.format')}
                    value={format}
                    onValueChange={(next) => {
                        setCopied(false);
                        setFormat(next);
                    }}
                    options={FORMATS.map((value) => ({ value, label: t(`history.share.formats.${value}`) }))}
                    className="me-auto"
                />
                <Button variant="outline" disabled={!ready} onClick={() => void copy()} data-testid="share-roast-copy">
                    {copied ? t('history.share.copied') : t('history.share.copy')}
                </Button>
                <Button disabled={!ready} onClick={() => void save()} data-testid="share-roast-save">
                    {t('history.share.save')}
                </Button>
            </div>
        </ModalShell>
    );
};
