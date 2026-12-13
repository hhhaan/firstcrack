import type { DashboardInventoryAlert } from '@features/dashboard-summary';
import { inventoryAlertStyle } from '@shared/lib/inventory-alert-styles';
import { Badge } from '@shared/ui/Badge';
import { LinkButton } from '@shared/ui/LinkButton';
import { CircleAlert } from 'lucide-react';
import { useTranslation } from 'react-i18next';

interface InventoryAlertsProps {
    data: DashboardInventoryAlert[];
    loading: boolean;
    error: boolean;
    refreshing: boolean;
    onRetry: () => void;
}

export const InventoryAlerts = ({ data, loading, error, refreshing, onRetry }: InventoryAlertsProps) => {
    const { t } = useTranslation();

    return (
        <section className="min-w-0 p-6 lg:p-8">
            <h2 className="text-sm font-medium text-primary tracking-[0.15px] mb-3.5">
                {t('dashboard.inventoryAlerts')}
            </h2>
            {error && (
                <div role="alert" className="flex items-center gap-2 py-2 text-danger-text">
                    <CircleAlert size={14} aria-hidden="true" />
                    <span className="text-[13px]">{t('dashboard.inventoryLoadFailed')}</span>
                    <LinkButton size="sm" onClick={onRetry} disabled={refreshing}>
                        {t('dashboard.retryInventory')}
                    </LinkButton>
                </div>
            )}
            {loading ? (
                <p className="text-[13px] text-muted py-2">{t('dashboard.loading')}</p>
            ) : data.length === 0 && !error ? (
                <p className="text-[13px] text-muted py-2">{t('dashboard.allStockOk')}</p>
            ) : (
                data.map((item, i) => {
                    const { tone, Icon, label } = inventoryAlertStyle(item.reason);
                    const shortfallColor = item.reason === 'out' ? 'text-danger-text' : 'text-warning';
                    return (
                        <div
                            key={item.id}
                            className={`flex items-center gap-3 py-2.5 ${i < data.length - 1 ? 'border-b border-divider' : ''}`}
                        >
                            <div className="flex-1">
                                <div className="text-[13px] font-medium text-primary tracking-[0.14px]">
                                    {item.name}
                                </div>
                                <div
                                    className={`text-xs tracking-[0.14px] ${item.effectiveGrams < 0 ? shortfallColor : 'text-muted'}`}
                                >
                                    {item.effectiveGrams < 0
                                        ? t(
                                              item.reason === 'schedule'
                                                  ? 'dashboard.scheduleReservedShortfall'
                                                  : 'dashboard.kgShort',
                                              {
                                                  kg: (Math.abs(item.effectiveGrams) / 1000).toFixed(2),
                                              },
                                          )
                                        : t('dashboard.kgRemaining', {
                                              kg: (item.effectiveGrams / 1000).toFixed(2),
                                          })}
                                    {item.reason === 'schedule' && item.effectiveGrams >= 0 && (
                                        <span className="block text-warning mt-0.5">
                                            {t('dashboard.upcomingStockShort')}
                                        </span>
                                    )}
                                </div>
                            </div>
                            <Badge tone={tone} icon={<Icon size={12} aria-hidden="true" />}>
                                {t(label)}
                            </Badge>
                        </div>
                    );
                })
            )}
        </section>
    );
};
