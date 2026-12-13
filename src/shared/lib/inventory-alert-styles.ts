import { CalendarClock, PackageX, TriangleAlert } from 'lucide-react';

const inventoryAlertStyles = {
    out: { tone: 'bad', Icon: PackageX, label: 'dashboard.outOfStock', className: 'text-danger-text bg-danger-bg' },
    schedule: {
        tone: 'warn',
        Icon: CalendarClock,
        label: 'dashboard.scheduleStockAlert',
        className: 'text-warning bg-warning-bg',
    },
    low: { tone: 'warn', Icon: TriangleAlert, label: 'dashboard.lowStock', className: 'text-warning bg-warning-bg' },
} as const;

export const inventoryAlertStyle = (reason: string) =>
    inventoryAlertStyles[reason === 'out' || reason === 'schedule' ? reason : 'low'];
