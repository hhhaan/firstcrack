import { FEATURE, useFeature } from '@shared/lib/features';
import type { View } from '@shared/types/view';
import { create } from 'zustand';

/** A History batch opened from a profile. Back returns to that profile. */
export type HistoryFocus = { sessionId: string; profileId: string };
export type RoastSummaryRequest = { ownerId: string; sessionId: string };

interface NavigationState {
    /** Requested view. Screens read `useActiveView`, which applies the plan gate. */
    view: View;
    historyFocus: HistoryFocus | null;
    /** Profile that Profiles selects when it next mounts. */
    profileReturnId: string | null;
    /** A completed roast whose summary the roast screen should reopen. The roast screen clears it. */
    roastSummaryRequest: RoastSummaryRequest | null;
    /** Ordinary navigation. Leaves any History focus. */
    showView: (view: View) => void;
    /** Settings open and close. Keeps the History focus so closing returns to the same batch. */
    setView: (view: View) => void;
    openHistoryBatch: (sessionId: string, profileId: string) => void;
    returnToProfile: () => void;
    requestRoastSummary: (request: RoastSummaryRequest) => void;
    clearRoastSummaryRequest: () => void;
}

export const useNavigationStore = create<NavigationState>((set) => ({
    view: 'dashboard',
    historyFocus: null,
    profileReturnId: null,
    roastSummaryRequest: null,
    showView: (view) => set({ view, historyFocus: null }),
    setView: (view) => set({ view }),
    openHistoryBatch: (sessionId, profileId) =>
        set({ view: 'history', historyFocus: { sessionId, profileId }, profileReturnId: profileId }),
    returnToProfile: () => set({ view: 'profiles', historyFocus: null }),
    requestRoastSummary: (request) => set({ view: 'roast', historyFocus: null, roastSummaryRequest: request }),
    clearRoastSummaryRequest: () => set({ roastSummaryRequest: null }),
}));

const PRODUCTION_VIEWS: readonly View[] = ['beans', 'schedule', 'pricing'];

/** The view on screen. A production view without the entitlement shows the dashboard. */
export const useActiveView = (): View => {
    const requested = useNavigationStore((state) => state.view);
    const canUseProductionTools = useFeature(FEATURE.productionTools);
    return canUseProductionTools || !PRODUCTION_VIEWS.includes(requested) ? requested : 'dashboard';
};
