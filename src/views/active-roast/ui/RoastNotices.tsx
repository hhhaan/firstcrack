import type { ConditionAlertKind, RoastAlertKind } from '@features/active-roast/lib/roastAlerts';
import { type LucideIcon, RefreshCw, TriangleAlert } from 'lucide-react';
import { useTranslation } from 'react-i18next';

/** Time alarms are toasts (`useRoastAlerts`), so they have no notice. */
const ALERT_KEYS: Partial<Record<RoastAlertKind, string>> = {
    'ror-crash': 'activeRoast.alerts.rorCrash',
    'bt-over': 'activeRoast.alerts.btOver',
    'charge-temp': 'activeRoast.alerts.chargeTemp',
} satisfies Record<ConditionAlertKind, string>;

const TONES = {
    danger: { text: 'text-danger-text', surface: 'bg-danger-bg' },
    warning: { text: 'text-warning', surface: 'bg-warning-bg' },
};

const Notice = ({ tone, icon: Icon, text }: { tone: keyof typeof TONES; icon: LucideIcon; text: string }) => (
    // The tint is translucent. The solid layer keeps a long title from showing through.
    <p role="status" aria-live="assertive" className={`rounded-md bg-main-bg ${TONES[tone].text}`}>
        <span
            className={`flex h-6 items-center gap-1.5 whitespace-nowrap rounded-md px-2 text-xs font-semibold ${TONES[tone].surface}`}
        >
            <Icon size={13} className="shrink-0" aria-hidden="true" />
            {text}
        </span>
    </p>
);

/**
 * Notices that last as long as their condition, right of the roast title.
 * Out of flow, so nothing moves when one appears. Two rows fit beside the title; more start a new column.
 */
export const RoastNotices = ({
    alerts,
    reconnecting,
    readingsHeld,
}: {
    alerts: readonly RoastAlertKind[];
    reconnecting: boolean;
    /** The readings are the last ones received. Reconnecting already says so. */
    readingsHeld: boolean;
}) => {
    const { t } = useTranslation();
    const alertKeys = alerts.flatMap((kind) => ALERT_KEYS[kind] ?? []);
    if (alertKeys.length === 0 && !reconnecting && !readingsHeld) return null;

    return (
        <div
            data-testid="roast-notices"
            className="pointer-events-none absolute top-0.5 right-3 z-10 grid grid-flow-col grid-rows-[auto_auto] justify-items-end gap-1"
        >
            {reconnecting ? (
                <Notice tone="warning" icon={RefreshCw} text={t('activeRoast.header.reconnecting')} />
            ) : (
                readingsHeld && (
                    <Notice tone="warning" icon={TriangleAlert} text={t('activeRoast.readings.lastReading')} />
                )
            )}
            {alertKeys.map((key) => (
                <Notice key={key} tone="danger" icon={TriangleAlert} text={t(key)} />
            ))}
        </div>
    );
};
