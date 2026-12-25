// @vitest-environment jsdom
import { getRoastSettings, updateRoastSettings } from '@features/active-roast/model/settings';
import type { RoastSessionWithRelations } from '@shared/types/database.types';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { HistoryTable } from './HistoryTable';

vi.mock('@shared/lib/features', async (original) => ({
    ...(await original<typeof import('@shared/lib/features')>()),
    useWriteAccess: () => true,
}));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('@shared/lib/settings-store', () => ({
    settingsGet: vi.fn(async () => null),
    settingsSet: vi.fn(async () => undefined),
}));
vi.mock('@entities/organization', () => ({
    useActiveWorkspace: () => ({ workspaceOwnerId: 'owner', isWorkspaceReady: true }),
}));
vi.mock('@entities/roast', () => ({
    useUpdateRoastSession: () => ({ mutateAsync: vi.fn() }),
    useSetRoastLevel: () => ({ mutate: vi.fn(), isPending: false }),
}));
(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const session = (patch: Record<string, unknown>) =>
    ({
        id: 'with-charge',
        batch_name: 'Batch',
        beans: { name: 'Bean' },
        roast_profiles: null,
        roasted_at: '2026-10-19T14:35:47',
        weight_grams: 1000,
        duration_seconds: 600,
        drop_temp_celsius: 205,
        charge_temp_celsius: 200,
        events: [
            { type: 'Charge', time_sec: 0, temp_c: 200.4 },
            { type: 'Drop', time_sec: 600, temp_c: 205 },
        ],
        roast_level: null,
        ...patch,
    }) as unknown as RoastSessionWithRelations;

const renderChargeCells = (sessions: RoastSessionWithRelations[]) => {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);
    try {
        act(() =>
            root.render(
                createElement(HistoryTable, {
                    sessions,
                    total: sessions.length,
                    filteredTotal: sessions.length,
                    compareMode: false,
                    compareIds: [],
                    onRowClick: vi.fn(),
                    selectedIds: [],
                    onToggleSelect: vi.fn(),
                    onToggleSelectAll: vi.fn(),
                    sortKey: 'date',
                    sortAsc: false,
                    onSort: vi.fn(),
                    page: 1,
                    totalPages: 1,
                    pageSize: 10,
                    onPageSizeChange: vi.fn(),
                    onPageChange: vi.fn(),
                }),
            ),
        );
        const headers = [...host.querySelectorAll('thead th')].map((cell) => cell.textContent);
        const index = headers.indexOf('history.table.chargeTemp');
        expect(index).toBeGreaterThanOrEqual(0);
        return [...host.querySelectorAll('tbody tr')].map((row) => row.querySelectorAll('td')[index].textContent);
    } finally {
        act(() => root.unmount());
        host.remove();
    }
};

it('shows the recorded Charge temperature instead of the whole-degree summary', () => {
    const cells = renderChargeCells([
        session({}),
        session({ id: 'no-charge-event', events: [{ type: 'Drop', time_sec: 600, temp_c: 205 }] }),
    ]);
    expect(cells).toEqual(['200.4°C', '200.0°C']);
});

it('converts the recorded Charge temperature for °F display', () => {
    const previous = getRoastSettings().temperatureUnit;
    try {
        updateRoastSettings({ temperatureUnit: 'F' });
        expect(renderChargeCells([session({})])).toEqual(['392.7°F']);
    } finally {
        updateRoastSettings({ temperatureUnit: previous });
    }
});
