import type { User } from '@supabase/supabase-js';
import { beforeEach, expect, it } from 'vitest';
import { useAuthStore } from './auth';
import { bindNavigationIdentity, useNavigationStore } from './navigation';
import { useWorkspaceStore } from './workspace';

const nav = () => useNavigationStore.getState();

beforeEach(() => useNavigationStore.setState(useNavigationStore.getInitialState(), true));

it('opens a batch from a profile and returns to that profile', () => {
    nav().openHistoryBatch('s1', 'p1');
    expect(nav()).toMatchObject({
        view: 'history',
        historyFocus: { sessionId: 's1', profileId: 'p1' },
        selectedProfileId: 'p1',
        historySessionId: 's1',
    });

    nav().returnToProfile();
    expect(nav()).toMatchObject({
        view: 'profiles',
        historyFocus: null,
        selectedProfileId: 'p1',
        historySessionId: null,
    });
});

it('keeps the History focus across Settings and drops it on ordinary navigation', () => {
    nav().openHistoryBatch('s1', 'p1');
    nav().setView('settings');
    nav().setView('history');
    expect(nav().historyFocus).toEqual({ sessionId: 's1', profileId: 'p1' });

    nav().showView('dashboard');
    expect(nav().historyFocus).toBeNull();
    expect(nav().historySessionId).toBe('s1');
});

it('remembers the latest profile instead of the old profile return target', () => {
    nav().openHistoryBatch('s1', 'p1');
    nav().returnToProfile();
    nav().selectProfile('p2');
    nav().showView('dashboard');
    nav().showView('profiles');
    expect(nav().selectedProfileId).toBe('p2');
});

it('remembers ordinary History details across Settings and navigation until Back', () => {
    nav().selectHistorySession('s2');
    nav().setView('settings');
    nav().setView('history');
    expect(nav().historySessionId).toBe('s2');
    nav().showView('dashboard');
    nav().showView('history');
    expect(nav().historySessionId).toBe('s2');
    nav().selectHistorySession(null);
    nav().showView('dashboard');
    nav().showView('history');
    expect(nav().historySessionId).toBeNull();
});

it.each(['workspace', 'user', 'logout'] as const)('resets screen memory synchronously on %s changes', (change) => {
    useAuthStore.setState({ user: { id: 'u1' } as User });
    useWorkspaceStore.setState({ activeOwnerId: null });
    const stop = bindNavigationIdentity();
    try {
        nav().openHistoryBatch('s1', 'p1');
        nav().setScheduleDate(new Date(2020, 0, 5));
        nav().setScheduleView('month');
        useAuthStore.setState({ user: { id: 'u1' } as User });
        useWorkspaceStore.getState().setActiveOwner(null);
        expect(nav().historySessionId).toBe('s1');
        if (change === 'workspace') useWorkspaceStore.getState().setActiveOwner('team');
        else useAuthStore.setState({ user: change === 'user' ? ({ id: 'u2' } as User) : null });
        expect(nav()).toMatchObject({
            selectedProfileId: null,
            historySessionId: null,
            historyFocus: null,
            scheduleView: 'day',
            scheduleDate: null,
            roastSummaryRequest: null,
        });
    } finally {
        stop();
        useAuthStore.setState({ user: null });
        useWorkspaceStore.setState({ activeOwnerId: null });
    }
});

it('shows the roast screen with a summary request until the screen clears it', () => {
    nav().openHistoryBatch('s1', 'p1');
    nav().requestRoastSummary({ ownerId: 'owner', sessionId: 's2' });
    expect(nav()).toMatchObject({
        view: 'roast',
        historyFocus: null,
        roastSummaryRequest: { ownerId: 'owner', sessionId: 's2' },
    });

    nav().clearRoastSummaryRequest();
    expect(nav().roastSummaryRequest).toBeNull();
});
