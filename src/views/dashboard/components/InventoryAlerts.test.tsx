// @vitest-environment jsdom

import type { DashboardInventoryAlert } from '@features/dashboard-summary';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { InventoryAlerts } from './InventoryAlerts';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
vi.mock('react-i18next', () => ({
    useTranslation: () => ({ t: (key: string, values?: { kg: string }) => `${key}${values ? ` ${values.kg}` : ''}` }),
}));

const alert = (reason: DashboardInventoryAlert['reason'], effectiveGrams = 0): DashboardInventoryAlert => ({
    id: reason,
    name: reason,
    reason,
    effectiveGrams,
    currentGrams: 0,
    availableGrams: 0,
    capacityGrams: 0,
    lowStockThresholdGrams: 0,
});
const defaults = { loading: false, error: false, refreshing: false, onRetry: vi.fn() };

describe('dashboard inventory alerts', () => {
    it('uses danger for out and warning for schedule and low, with icons and labels', () => {
        const html = renderToStaticMarkup(
            <InventoryAlerts {...defaults} data={[alert('out'), alert('schedule', -1200), alert('low', 2300)]} />,
        );
        expect(html).toContain('text-danger-text');
        expect(html.match(/text-warning bg-warning-bg/g)).toHaveLength(2);
        expect(html).toContain('lucide-package-x');
        expect(html).toContain('lucide-calendar-clock');
        expect(html.match(/lucide-triangle-alert/g)).toHaveLength(1);
        expect(html).toContain('dashboard.outOfStock');
        expect(html).toContain('dashboard.scheduleStockAlert');
        expect(html).toContain('dashboard.lowStock');
        expect(html.match(/dashboard.scheduleReservedShortfall 1.20/g)).toHaveLength(1);
        expect(html).not.toContain('-1.20');
    });

    it.each(['future-reason', '__proto__'])('safely renders unknown reason %s', (reason) => {
        const html = renderToStaticMarkup(<InventoryAlerts {...defaults} data={[alert(reason, 2300)]} />);
        expect(html).toContain('text-warning bg-warning-bg');
        expect(html).toContain('dashboard.lowStock');
    });

    it('keeps cached rows while reporting a failed refresh and never reports all stock OK on failure', () => {
        for (const data of [[], [alert('low', 2300)]]) {
            const html = renderToStaticMarkup(<InventoryAlerts {...defaults} error data={data} />);
            expect(html).toContain('dashboard.inventoryLoadFailed');
            expect(html).not.toContain('dashboard.allStockOk');
            if (data.length) expect(html).toContain('dashboard.lowStock');
        }
    });

    it('shows OK only for a successful empty result and connects retry with a disabled pending state', async () => {
        expect(renderToStaticMarkup(<InventoryAlerts {...defaults} data={[]} />)).toContain('dashboard.allStockOk');
        const host = document.createElement('div');
        const root = createRoot(host);
        const onRetry = vi.fn();
        try {
            await act(async () => root.render(<InventoryAlerts {...defaults} error data={[]} onRetry={onRetry} />));
            act(() => host.querySelector('button')?.click());
            expect(onRetry).toHaveBeenCalledOnce();
            await act(async () =>
                root.render(<InventoryAlerts {...defaults} error refreshing data={[]} onRetry={onRetry} />),
            );
            expect(host.querySelector('button')?.disabled).toBe(true);
        } finally {
            act(() => root.unmount());
        }
    });
});
