import type { DashboardInventoryAlert } from '@features/dashboard-summary';

export { alertBg, alertColor } from '@shared/lib/inventory-alert-styles';

/** 알림 이유 → 번역 키 매핑 */
export const alertReasonLabels: Record<DashboardInventoryAlert['reason'], string> = {
    out: 'dashboard.outOfStock',
    schedule: 'dashboard.scheduleStockAlert',
    low: 'dashboard.lowStock',
};
