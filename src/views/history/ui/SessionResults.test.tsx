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
    const row = (label: string) =>
        [...container.querySelectorAll('tbody tr')].find((tr) => tr.querySelector('th')?.textContent === label);
    return { container, row, unmount: () => act(async () => root.unmount()) };
};

describe('SessionResults', () => {
    it('compares Charge vs Charge (210/200), not Drop vs Drop (208/169) (#492)', async () => {
        expect(deltaOrNull(210, 200)).toBe(10);
        expect(deltaOrNull(208, 169)).toBe(39);
        const view = await mount(session);

        const charge = view.row('history.table.chargeTemp');
        expect([...(charge?.querySelectorAll('td') ?? [])].map((td) => td.textContent)).toEqual([
            '210.0°C',
            '200.0°C',
            '+10.0°C',
        ]);
        const drop = view.row('history.table.dropTemp');
        expect([...(drop?.querySelectorAll('td') ?? [])].map((td) => td.textContent)).toEqual([
            '208.0°C',
            '169.0°C',
            '+39.0°C',
        ]);
        expect([...view.container.querySelectorAll('thead th')].map((th) => th.textContent)).toEqual([
            'history.results.title',
            'history.results.thisBatch',
            'Testim',
            'history.results.delta',
        ]);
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

        const dropDelta = view.row('history.table.dropTemp')?.querySelector('td:last-child');
        const timeDelta = view.row('history.table.duration')?.querySelector('td:last-child');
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

        expect([...view.container.querySelectorAll('thead th')].map((th) => th.textContent)).toEqual([
            'history.results.title',
            'history.results.thisBatch',
        ]);
        expect(view.container.querySelectorAll('tbody tr')).toHaveLength(5);
        expect(view.row('history.table.duration')?.querySelectorAll('td')).toHaveLength(1);
        expect(view.row('history.table.duration')?.textContent).toContain('10:00');
        await view.unmount();
    });
});
