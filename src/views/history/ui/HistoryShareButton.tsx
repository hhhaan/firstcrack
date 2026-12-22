import { useCurveStyles, useRoastSettings } from '@features/active-roast';
import { ShareRoastImageModal } from '@features/share-roast-image';
import { roastGraphFilename } from '@shared/lib/roast-graph-filename';
import { sessionRoastTitle } from '@shared/lib/sessionRoastTitle';
import type { TsvPoint } from '@shared/lib/tsv';
import type { RoastSessionWithRelations } from '@shared/types/database.types';
import { Button } from '@shared/ui/Button';
import { Share2 } from 'lucide-react';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { shareCardData } from '../lib/share-card-data';

type Props = { session: RoastSessionWithRelations; points: TsvPoint[] };

const ShareDialog = ({ session, points, onClose }: Props & { onClose: () => void }) => {
    const { t, i18n } = useTranslation();
    const { temperatureUnit: unit, showET, showRoRChart } = useRoastSettings();
    const curves = useCurveStyles();
    const data = useMemo(
        () =>
            shareCardData({
                session,
                points,
                unit,
                curveColors: {
                    bt: curves.bt.current.color,
                    et: curves.et.current.color,
                    ror: curves.ror.current.color,
                },
                showEt: showET,
                showRor: showRoRChart,
                language: i18n.language,
                t,
            }),
        [session, points, unit, curves, showET, showRoRChart, i18n.language, t],
    );
    return (
        <ShareRoastImageModal
            data={data}
            filename={roastGraphFilename(sessionRoastTitle(session), session.roasted_at, 'png')}
            onClose={onClose}
        />
    );
};

export const HistoryShareButton = ({ session, points, disabled }: Props & { disabled: boolean }) => {
    const { t } = useTranslation();
    const [open, setOpen] = useState(false);
    return (
        <>
            <Button
                data-testid="history-share"
                variant="outline"
                size="sm"
                onClick={() => setOpen(true)}
                disabled={disabled}
                icon={<Share2 size={14} strokeWidth={2} aria-hidden="true" />}
            >
                {t('history.share.button')}
            </Button>
            {open && <ShareDialog session={session} points={points} onClose={() => setOpen(false)} />}
        </>
    );
};
