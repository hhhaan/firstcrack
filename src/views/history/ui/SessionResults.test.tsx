// @vitest-environment jsdom
import { deltaOrNull } from '@shared/lib/roast-delta';
import type { RoastProfile } from '@shared/types/database.types';
import { act, type ComponentProps } from 'react';
import { createRoot } from 'react-dom/client';
import { describe, expect, it, vi } from 'vitest';
import { SessionResults } from './SessionResults';

const profile = {
    id: 'profile-1',
    name: 'Testim',
    charge_temp_celsius: 200,
    drop_temp_celsius: 169,
    duration_sec: 480,
    dev_time_sec: 90,
    dev_pct: 18,
} as RoastProfile;

vi.mock('@entities/roast-profile', async () => {
    const actual = await vi.importActual<typeof import('@entities/roast-profile')>('@entities/roast-profile');
    return {
        ...actual,
        useRoastProfiles: () => ({ data: [profile] }),
    };
});
vi.mock('@features/active-roast', async () => ({
    ...(await vi.importActual('@features/active-roast/lib/temperature')),
    useRoastSettings: () => ({ temperatureUnit: 'C' }),
}));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const session = {
    id: 's1',
    user_id: 'owner',
    profile_id: 'profile-1',
    duration_seconds: 660,
    charge_temp_celsius: 208,
    drop_temp_celsius: 208,
    events: [
        { id: 'c', type: 'Charge', time_sec: 0, temp_c: 210 },
        { id: 'd', type: 'Drop', time_sec: 600, temp_c: 208 },
        { id: 'e', type: 'End', time_sec: 660, temp_c: 208 },
    ],
} as unknown as ComponentProps<typeof SessionResults>['session'];

const mount = async (testSession: typeof session) => {
    const container = document.createElement('div');
    const root = createRoot(container);
    await act(async () => root.render(<SessionResults session={testSession} />));
    const cells = () => [...container.querySelectorAll('[data-testid^="history-result-"]')];
    /** The values under one result label, top to bottom: this batch, profile, difference. */
    const column = (label: string) => {
        const cell = cells().find((el) => el.querySelector('[data-part="label"]')?.textContent === label);
        return ['actual', 'target', 'delta'].flatMap((part) => {
            const el = cell?.querySelector(`[data-part="${part}"]`);
            return el ? [el] : [];
        });
    };
    return { container, cells, column, unmount: () => act(async () => root.unmount()) };
};

describe('SessionResults', () => {
    it('compares Charge vs Charge (210/200), not Drop vs Drop (208/169) (#492)', async () => {
        expect(deltaOrNull(210, 200)).toBe(10);
        expect(deltaOrNull(208, 169)).toBe(39);
        const view = await mount(session);

        expect(view.column('history.table.chargeTemp').map((td) => td.textContent)).toEqual([
            '210.0°C',
            '200.0°C',
            '+10.0°C',
        ]);
        expect(view.column('history.table.dropTemp').map((td) => td.textContent)).toEqual([
            '208.0°C',
            '169.0°C',
            '+39.0°C',
        ]);
        expect(view.container.querySelector('[data-testid="history-results-profile"]')?.textContent).toContain(
            'Testim',
        );
        await view.unmount();
    });

    it.each([
        { temp: 170, duration: 525, delta: '+1.0°C', timeDelta: '+0:45', zero: false },
        { temp: 168, duration: 435, delta: '−1.0°C', timeDelta: '−0:45', zero: false },
        { temp: 169, duration: 480, delta: '+0.0°C', timeDelta: '+0:00', zero: true },
        { temp: null, duration: 480, delta: '—', timeDelta: '+0:00', zero: true },
        { temp: 168.96, duration: 479.6, delta: '−0.0°C', timeDelta: '−0:00', zero: true },
    ])('shows signed deltas without direction colors at $delta and $timeDelta', async (example) => {
        const view = await mount({
            ...session,
            drop_temp_celsius: example.temp,
            events: [
                { id: 'c', type: 'Charge', time_sec: 0, temp_c: 199 },
                { id: 'd', type: 'Drop', time_sec: example.duration, temp_c: example.temp },
            ],
        } as typeof session);

        const dropDelta = view.column('history.table.dropTemp').slice(-1)[0];
        const timeDelta = view.column('history.table.duration').slice(-1)[0];
        expect(dropDelta?.textContent).toBe(example.delta);
        expect(timeDelta?.textContent).toBe(example.timeDelta);
        for (const delta of [dropDelta, timeDelta]) {
            expect(delta?.classList.contains(example.zero ? 'text-muted' : 'text-primary')).toBe(true);
        }
        // A larger or smaller value is not good or bad by itself: no badge, no success or danger color.
        expect(view.container.querySelector('.rounded-full, .text-success-text, .text-danger-text')).toBeNull();
        await view.unmount();
    });

    it('shows only this batch when the roast has no saved profile', async () => {
        const view = await mount({ ...session, profile_id: null } as typeof session);

        expect(view.container.querySelector('[data-testid="history-results-profile"]')).toBeNull();
        expect(view.container.querySelector('[data-part="target"], [data-part="delta"]')).toBeNull();
        expect(view.cells()).toHaveLength(5);
        expect(view.column('history.table.duration').map((td) => td.textContent)).toEqual(['10:00']);
        await view.unmount();
    });
});
