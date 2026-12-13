import { type InventoryAlert, useDismissInventoryAlert, useInventoryAlerts } from '@entities/inventory-alert';
import { EMPTY_ARRAY } from '@shared/lib/empty';
import { inventoryAlertStyle } from '@shared/lib/inventory-alert-styles';
import { useNavigationStore } from '@shared/store/navigation';
import { X } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';

const STORAGE_KEY = 'fc_dismissed_alerts';

const loadDismissed = (): Set<string> => {
    try {
        const raw = localStorage.getItem(STORAGE_KEY);
        return new Set<string>(raw ? JSON.parse(raw) : []);
    } catch {
        // Expected local storage/locale failure; the fallback covers it.
        return new Set<string>();
    }
};

const persistDismissed = (ids: Set<string>) => {
    localStorage.setItem(STORAGE_KEY, JSON.stringify([...ids]));
};

interface InventoryAlertBannerProps {
    userId: string;
}

export const InventoryAlertBanner = ({ userId }: InventoryAlertBannerProps) => {
    const { t } = useTranslation();
    const { data: alerts = EMPTY_ARRAY } = useInventoryAlerts(userId);
    const dismiss = useDismissInventoryAlert(userId);
    const [dismissedIds, setDismissedIds] = useState(() => loadDismissed());

    useEffect(() => {
        persistDismissed(dismissedIds);
    }, [dismissedIds]);

    const dismissAlert = useCallback(
        (id: string) => {
            setDismissedIds((prev) => new Set([...prev, id]));
            dismiss.mutate(id);
        },
        [dismiss],
    );

    const top = alerts
        .filter((a) => !dismissedIds.has(a.id))
        .sort((a, b) => {
            const rank: Record<InventoryAlert['reason'], number> = { out: 0, schedule: 1, low: 2 };
            return rank[a.reason] - rank[b.reason] || a.effective_grams - b.effective_grams;
        })
        .slice(0, 3);

    if (!top.length) return null;

    return (
        <div className="fixed bottom-6 right-6 z-[9999] min-w-[280px] max-w-[360px] space-y-1.5">
            {top.map((item) => {
                const { Icon, label, className } = inventoryAlertStyle(item.reason);
                const name = item.beans?.name ?? t('dashboard.inventoryAlerts');
                return (
                    <div
                        key={item.id}
                        className={`flex items-center gap-3 rounded-xl px-3 py-2.5 shadow-lg ${className}`}
                    >
                        <button
                            type="button"
                            onClick={() => {
                                dismissAlert(item.id);
                                useNavigationStore.getState().showView('beans');
                            }}
                            className="flex-1 min-w-0 text-left cursor-pointer rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-accent)]"
                        >
                            <div className="flex items-center gap-1.5">
                                <Icon size={14} aria-hidden="true" />
                                <span className="text-[13px] font-medium text-primary truncate leading-snug">
                                    {name}
                                </span>
                            </div>
                            <div className="text-xs leading-snug mt-0.5">
                                {item.effective_grams < 0 ? (
                                    <>
                                        {item.reason !== 'schedule' && <>{t(label)} · </>}
                                        {t(
                                            item.reason === 'schedule'
                                                ? 'dashboard.scheduleReservedShortfall'
                                                : 'dashboard.kgShort',
                                            {
                                                kg: (Math.abs(item.effective_grams) / 1000).toFixed(2),
                                            },
                                        )}
                                    </>
                                ) : (
                                    <>
                                        {t(label)}
                                        {' · '}
                                        {t('dashboard.kgRemaining', {
                                            kg: (item.effective_grams / 1000).toFixed(2),
                                        })}
                                    </>
                                )}
                            </div>
                        </button>
                        <button
                            type="button"
                            onClick={() => dismissAlert(item.id)}
                            className="shrink-0 p-1 rounded-full hover:bg-black/10 transition-colors"
                            aria-label={t('common.dismiss')}
                        >
                            <X size={14} aria-hidden="true" />
                        </button>
                    </div>
                );
            })}
        </div>
    );
};
