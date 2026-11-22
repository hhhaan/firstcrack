import { SurfaceButton } from '@shared/ui/SurfaceButton';
import { TriangleAlert } from 'lucide-react';
import { useTranslation } from 'react-i18next';

interface InterruptedRoastNoticeProps {
    /** null = the marker was unreadable, so the time is unknown. */
    chargedAtMs: number | null;
    onAcknowledge: () => void;
}

export const InterruptedRoastNotice = ({ chargedAtMs, onAcknowledge }: InterruptedRoastNoticeProps) => {
    const { t, i18n } = useTranslation();
    // With the date: a marker left from another day must not read as a roast from this morning.
    const chargedAt =
        chargedAtMs == null
            ? '?'
            : new Date(chargedAtMs).toLocaleString(i18n.language, {
                  month: 'numeric',
                  day: 'numeric',
                  hour: '2-digit',
                  minute: '2-digit',
                  hour12: false,
              });
    return (
        <div role="status" className="flex items-center gap-3 text-sm text-muted-foreground">
            <TriangleAlert size={16} className="shrink-0 text-amber-400" />
            <p>{t('activeRoast.interrupted.message', { time: chargedAt })}</p>
            <SurfaceButton onClick={onAcknowledge}>{t('activeRoast.interrupted.acknowledge')}</SurfaceButton>
        </div>
    );
};
