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
    const chargedAt = chargedAtMs == null ? null : new Date(chargedAtMs);
    const hasChargeTime = chargedAt != null && Number.isFinite(chargedAt.getTime());

    return (
        <div
            role="status"
            className="flex flex-wrap items-center gap-x-4 gap-y-3 rounded-xl border border-border bg-surface-elevated px-4 py-3"
        >
            <div className="flex min-w-0 flex-1 items-start gap-3">
                <TriangleAlert size={18} aria-hidden="true" className="mt-0.5 shrink-0 text-secondary" />
                <div className="space-y-1">
                    <h2 className="text-sm font-medium text-primary">{t('activeRoast.interrupted.title')}</h2>
                    <p className="text-sm leading-relaxed text-secondary">{t('activeRoast.interrupted.message')}</p>
                    {hasChargeTime && (
                        <time dateTime={chargedAt.toISOString()} className="block text-xs text-muted">
                            {t('activeRoast.interrupted.previousCharge', {
                                time: chargedAt.toLocaleString(i18n.language, {
                                    year: 'numeric',
                                    month: 'numeric',
                                    day: 'numeric',
                                    hour: '2-digit',
                                    minute: '2-digit',
                                    hour12: false,
                                }),
                            })}
                        </time>
                    )}
                </div>
            </div>
            <SurfaceButton onClick={onAcknowledge} className="shrink-0">
                {t('activeRoast.interrupted.acknowledge')}
            </SurfaceButton>
        </div>
    );
};
