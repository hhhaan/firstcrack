import { beforeEach, expect, it } from 'vitest';
import { useNavigationStore } from './navigation';

const nav = () => useNavigationStore.getState();

beforeEach(() => useNavigationStore.setState(useNavigationStore.getInitialState(), true));

it('opens a batch from a profile and returns to that profile', () => {
    nav().openHistoryBatch('s1', 'p1');
    expect(nav()).toMatchObject({
        view: 'history',
        historyFocus: { sessionId: 's1', profileId: 'p1' },
        profileReturnId: 'p1',
    });

    nav().returnToProfile();
    expect(nav()).toMatchObject({ view: 'profiles', historyFocus: null, profileReturnId: 'p1' });
});

it('keeps the History focus across Settings and drops it on ordinary navigation', () => {
    nav().openHistoryBatch('s1', 'p1');
    nav().setView('settings');
    nav().setView('history');
    expect(nav().historyFocus).toEqual({ sessionId: 's1', profileId: 'p1' });

    nav().showView('dashboard');
    expect(nav().historyFocus).toBeNull();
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
