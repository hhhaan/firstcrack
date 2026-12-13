// @vitest-environment jsdom

import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Cupping } from './Cupping';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const workspace = vi.hoisted(() => ({ ownerId: 'team-owner' }));

vi.mock('@entities/organization', () => ({
    useActiveWorkspace: () => ({ workspaceOwnerId: workspace.ownerId }),
}));
vi.mock('@entities/cupping', () => ({
    useCuppingEvents: () => ({
        data: [{ id: 'event-1' }],
        isLoading: false,
        isError: false,
        error: null,
        refetch: vi.fn(),
    }),
}));
vi.mock('@shared/lib/features', () => ({ FEATURE: { cupping: 'cupping' }, useFeature: () => true }));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('./ui/CuppingEventList', () => ({
    CuppingEventList: ({ onSelect }: { onSelect: (id: string) => void }) =>
        createElement('button', { type: 'button', 'data-testid': 'event-list', onClick: () => onSelect('event-1') }),
}));
vi.mock('./ui/CuppingEventDetail', () => ({
    CuppingEventDetail: ({ userId }: { userId: string }) =>
        createElement('div', { 'data-testid': 'event-detail' }, userId),
}));
vi.mock('./ui/CuppingForms', () => ({ CuppingForms: () => null }));

describe('Cupping workspace switch', () => {
    let root: Root | null = null;
    let host: HTMLDivElement | null = null;

    afterEach(() => {
        act(() => root?.unmount());
        host?.remove();
        root = null;
        host = null;
        workspace.ownerId = 'team-owner';
    });

    const render = () => act(() => root?.render(createElement(Cupping)));
    const find = (id: string) => host?.querySelector(`[data-testid="${id}"]`) ?? null;

    it('closes the open event when the workspace changes and does not reopen it on return', () => {
        host = document.createElement('div');
        document.body.appendChild(host);
        root = createRoot(host);
        render();

        act(() => (find('event-list') as HTMLButtonElement).click());
        expect(find('event-detail')?.textContent).toBe('team-owner');

        workspace.ownerId = 'personal-owner';
        render();
        expect(find('event-detail')).toBeNull();
        expect(find('event-list')).not.toBeNull();

        workspace.ownerId = 'team-owner';
        render();
        expect(find('event-detail')).toBeNull();
        expect(find('event-list')).not.toBeNull();
    });
});
