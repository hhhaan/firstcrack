// @vitest-environment jsdom

import { useNavigationStore } from '@shared/store/navigation';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Profiles } from './Profiles';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const profilesQuery = vi.hoisted(() => ({
    data: [
        {
            id: 'p1',
            name: 'Alpha',
            target_level: 'Medium',
            source_session_id: 's1',
            source_session: { tsv_path: 'a.tsv', events: null },
            drop_temp_celsius: 200,
            duration_sec: 600,
        },
        {
            id: 'p2',
            name: 'Beta',
            target_level: 'Light',
            source_session_id: 's2',
            source_session: { tsv_path: 'b.tsv', events: null },
            drop_temp_celsius: 200,
            duration_sec: 600,
        },
    ],
    batchCounters: { p1: 3, p2: 7 },
    isLoading: false,
    isError: false,
}));

const detailMounts = vi.hoisted(() => ({ ids: [] as string[] }));
const defaultProfile = vi.hoisted(() => ({ id: null as string | null }));

vi.mock('@entities/organization', () => ({
    useActiveWorkspace: () => ({ workspaceOwnerId: 'owner-1' }),
}));
vi.mock('@entities/profile', () => ({
    useProfile: () => ({ data: { default_roast_profile_id: defaultProfile.id } }),
    useUpdateProfile: () => ({ mutate: vi.fn() }),
}));
vi.mock('@shared/store/catalog-visibility', async () => {
    const { useState } = await import('react');
    return {
        useCatalogVisibility: () => {
            const [hidden, setHiddenIds] = useState(new Set<string>());
            return {
                hidden,
                setHidden: (id: string, next: boolean) =>
                    setHiddenIds((previous) => {
                        const updated = new Set(previous);
                        if (next) updated.add(id);
                        else updated.delete(id);
                        return updated;
                    }),
            };
        },
    };
});
vi.mock('@entities/roast', () => ({
    useRoastSessions: () => ({ data: [{ id: 's1' }, { id: 's2' }] }),
}));
vi.mock('@entities/roast-profile', () => ({
    useRoastProfiles: () => profilesQuery,
    useCreateRoastProfile: () => ({ mutateAsync: vi.fn() }),
    useDeleteRoastProfile: () => ({ mutate: vi.fn() }),
    useUpdateRoastProfile: () => ({ mutateAsync: vi.fn() }),
    useRoastProfileCurve: () => ({ data: [] }),
    resolveSourceSession: (session: unknown) => session,
    roastProfileCopyInsert: () => ({}),
}));
vi.mock('@widgets/new-profile-modal', () => ({ NewProfileModal: () => null }));
vi.mock('@widgets/session-compare/ui/SessionCompareModal', () => ({
    SessionCompareModal: (props: { sessions: { id: string; batch_name: string }[] }) =>
        createElement(
            'div',
            { 'data-testid': 'compare-report' },
            props.sessions.map((s) => `${s.id}:${s.batch_name}`).join(','),
        ),
}));
vi.mock('@widgets/profile-detail/ui/ProfileDetail', () => ({
    ProfileDetail: (props: { selected: { id: string } }) => {
        detailMounts.ids.push(props.selected.id);
        return createElement('div', { 'data-testid': 'profile-detail', 'data-profile-id': props.selected.id });
    },
}));
vi.mock('react-i18next', () => ({
    useTranslation: () => ({ t: (key: string) => key }),
}));

describe('Profiles preview switch', () => {
    let host: HTMLDivElement;
    let root: Root;

    afterEach(() => {
        act(() => root?.unmount());
        host?.remove();
        detailMounts.ids = [];
        defaultProfile.id = null;
        useNavigationStore.setState(useNavigationStore.getInitialState(), true);
    });

    const render = async () => {
        host = document.createElement('div');
        document.body.appendChild(host);
        root = createRoot(host);
        await act(async () => root.render(createElement(Profiles)));
    };
    const click = async (node: Element | null | undefined) => {
        expect(node).toBeTruthy();
        await act(async () => node?.dispatchEvent(new MouseEvent('click', { bubbles: true })));
    };
    const row = (id: string) => host.querySelector(`[data-testid="profile-list-item-${id}"]`);
    const search = async (value: string) => {
        const input = host.querySelector('input[type="search"]');
        await act(async () => {
            Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(input, value);
            input?.dispatchEvent(new Event('input', { bubbles: true }));
        });
    };

    it('filters by saved batch number and keeps the visible detail and selection aligned', async () => {
        await render();
        await search('#7');
        expect(row('p1')).toBeNull();
        expect(row('p2')?.querySelector('[aria-current="true"]')).not.toBeNull();
        expect(host.querySelector('[data-profile-id="p2"]')).not.toBeNull();
        await search('missing');
        expect(host.textContent).toContain('profiles.noResults');
        expect(host.querySelector('[data-testid="profile-detail"]')).toBeNull();
        await search('');
        expect(row('p1')?.querySelector('[aria-current="true"]')).not.toBeNull();
    });

    it('hides and restores profiles with a matching visible selection', async () => {
        await render();
        await click(row('p1')?.querySelector('button[title="catalog.hide"]'));
        expect(row('p1')).toBeNull();
        expect(row('p2')?.querySelector('[aria-current="true"]')).not.toBeNull();
        await click(host.querySelector('input[type="checkbox"]'));
        await click(row('p1')?.querySelector('button[title="catalog.restore"]'));
        expect(row('p1')?.querySelector('button[title="catalog.hide"]')).not.toBeNull();
    });

    it('selects the sorted default profile initially without inventing preview curves', async () => {
        defaultProfile.id = 'p2';
        await render();
        expect(row('p2')?.querySelector('[aria-current="true"]')).not.toBeNull();
        expect(row('p2')?.querySelector('[aria-label="profiles.detail.default"]')).not.toBeNull();
        expect(row('p2')?.querySelector('button[aria-labelledby]')?.getAttribute('title')).toBe('Beta');
        expect(host.querySelector('svg polyline')).toBeNull();
    });

    it('removes a hidden profile from the comparison selection', async () => {
        await render();
        const compareButton = [...host.querySelectorAll('button')].find((node) =>
            node.textContent?.includes('profiles.compare.enter'),
        );
        await click(compareButton);
        await click(row('p2')?.querySelector('button[aria-labelledby]'));
        await click(row('p1')?.querySelector('button[title="catalog.hide"]'));
        expect(row('p1')).toBeNull();
        expect(row('p2')?.querySelector('button[aria-pressed="true"]')).not.toBeNull();
        const open = [...host.querySelectorAll('button')].find((node) =>
            node.textContent?.includes('history.compare.open'),
        );
        expect(open?.disabled).toBe(true);
    });

    it('remounts ProfileDetail when the selected profile id changes', async () => {
        await render();
        await click(row('p2')?.querySelector('button[aria-labelledby]'));
        await click(row('p1')?.querySelector('button[aria-labelledby]'));

        expect(detailMounts.ids.filter((id) => id === 'p2').length).toBeGreaterThanOrEqual(1);
        expect(detailMounts.ids[detailMounts.ids.length - 1]).toBe('p1');
        expect(detailMounts.ids.filter((id) => id === 'p1').length).toBeGreaterThanOrEqual(2);
    });

    it('opens the compare report on the picked profiles, titled and keyed by profile', async () => {
        await render();
        const button = (label: string) =>
            [...host.querySelectorAll('button')].find((node) => node.textContent?.includes(label));

        await click(button('profiles.compare.enter'));
        expect(button('history.compare.open')?.disabled).toBe(true);
        await click(row('p2')?.querySelector('button[aria-labelledby]'));
        await click(button('history.compare.open'));

        expect(host.querySelector('[data-testid="compare-report"]')?.textContent).toBe('p1:Alpha,p2:Beta');
    });
});
