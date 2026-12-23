import { useState } from 'react';

/**
 * State of the form an empty list shows in place of itself.
 * `hold` keeps it up while a save is running: an optimistic row must not take the form away before the save
 * is known to have worked.
 */
export const useFirstEntry = (empty: boolean) => {
    const [held, setHeld] = useState(false);
    return {
        shown: empty || held,
        hold: () => setHeld(true),
        close: () => setHeld(false),
    };
};

export type FirstEntryState = ReturnType<typeof useFirstEntry>;
