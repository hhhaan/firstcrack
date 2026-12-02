// @vitest-environment jsdom
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { describe, expect, it, vi } from 'vitest';
import { type NewProfileFormApi, useNewProfileForm } from './useNewProfileForm';

const state = vi.hoisted(() => ({ sessions: undefined as unknown[] | undefined }));
vi.mock('@entities/organization', () => ({ useActiveWorkspace: () => ({ workspaceOwnerId: 'owner' }) }));
vi.mock('@entities/roast', () => ({ useRoastSessions: () => ({ data: state.sessions }) }));
vi.mock('@entities/bean/queries', () => ({ useBeans: () => ({ data: undefined }) }));
vi.mock('@entities/blend', () => ({ useBlends: () => ({ data: undefined }) }));
(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const session = { id: 's1', roasted_at: '2026-11-30T09:00:00Z', roast_level: 'Light', beans: { name: 'Lot A' } };

describe('useNewProfileForm from History (initialSessionId)', () => {
    it('selects the promoted session once sessions arrive, and keeps the typed name after', () => {
        let api = {} as NewProfileFormApi;
        const Probe = () => {
            api = useNewProfileForm({ onClose: vi.fn(), onCreated: vi.fn(), initialSessionId: 's1' });
            return null;
        };
        const root = createRoot(document.createElement('div'));
        state.sessions = undefined;
        act(() => root.render(createElement(Probe)));
        expect(api.mode).toBe('session-list');

        state.sessions = [session];
        act(() => root.render(createElement(Probe)));
        expect(api.mode).toBe('from-session');
        expect(api.selectedSession?.id).toBe('s1');
        expect(api.form.name).toContain('Lot A');

        act(() => api.setField('name')({ target: { value: 'My profile' } } as React.ChangeEvent<HTMLInputElement>));
        state.sessions = [session, { ...session, id: 's2' }];
        act(() => root.render(createElement(Probe)));
        expect(api.form.name).toBe('My profile');
        act(() => root.unmount());
    });
});
