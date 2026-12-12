// @vitest-environment jsdom

import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { InventoryAlertBanner } from './InventoryAlertBanner';

let alerts: { id: string; reason: string; effective_grams: number; beans: { name: string } }[] = [];
vi.mock('@entities/inventory-alert', () => ({
    useInventoryAlerts: () => ({ data: alerts }),
    useDismissInventoryAlert: () => ({ mutate: vi.fn() }),
}));
vi.mock('react-i18next', () => ({
    useTranslation: () => ({ t: (key: string, values?: { kg: string }) => `${key}${values ? ` ${values.kg}` : ''}` }),
}));

describe('inventory alert banner', () => {
    it('matches dashboard severity and displays a schedule deficit once without negative remaining', () => {
        alerts = [
            { id: 'out', reason: 'out', effective_grams: 0, beans: { name: 'Out' } },
            { id: 'schedule', reason: 'schedule', effective_grams: -1200, beans: { name: 'Schedule' } },
            { id: 'low', reason: 'low', effective_grams: 2300, beans: { name: 'Low' } },
        ];
        const html = renderToStaticMarkup(<InventoryAlertBanner userId="owner" />);
        expect(html).toContain('text-danger-text bg-danger-bg');
        expect(html.match(/text-warning bg-warning-bg/g)).toHaveLength(2);
        expect(html).toContain('lucide-package-x');
        expect(html).toContain('lucide-calendar-clock');
        expect(html).toContain('lucide-triangle-alert');
        expect(html.match(/dashboard.scheduleReservedShortfall 1.20/g)).toHaveLength(1);
        expect(html).not.toContain('-1.20');
    });

    it.each(['future-reason', '__proto__'])('safely renders unknown reason %s', (reason) => {
        alerts = [{ id: 'unknown', reason, effective_grams: 2300, beans: { name: 'Unknown' } }];
        const html = renderToStaticMarkup(<InventoryAlertBanner userId="owner" />);
        expect(html).toContain('text-warning bg-warning-bg');
        expect(html).toContain('dashboard.lowStock');
    });

    it('does not describe a negative out-of-stock amount as scheduled reservations', () => {
        alerts = [{ id: 'out', reason: 'out', effective_grams: -1200, beans: { name: 'Out' } }];
        const html = renderToStaticMarkup(<InventoryAlertBanner userId="owner" />);
        expect(html).toContain('dashboard.kgShort 1.20');
        expect(html).toContain('dashboard.outOfStock');
        expect(html).not.toContain('scheduleReservedShortfall');
        expect(html).not.toContain('-1.20');
    });
});
