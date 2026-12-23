import { useRef } from 'react';

/**
 * A failed submit can still have committed. Retrying the same action reuses its reference_id, which the
 * ledger dedupes per item; a changed action gets a new one. Call `done` once the action is over.
 */
export const useActionReference = () => {
    const pending = useRef<{ signature: string; referenceId: string } | null>(null);
    return {
        referenceIdFor: (signature: string): string => {
            if (pending.current?.signature !== signature) {
                pending.current = { signature, referenceId: crypto.randomUUID() };
            }
            return pending.current.referenceId;
        },
        done: () => {
            pending.current = null;
        },
    };
};
