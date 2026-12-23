export type ConfirmDialogOptions = {
    /** One-line question from an existing message. Split at the first question mark into title and description. */
    message?: string;
    /** Explicit title; `message` is then the description. */
    title?: string;
    confirmLabel?: string;
    cancelLabel?: string;
    tone?: 'danger' | 'default';
};

export type PendingConfirm = ConfirmDialogOptions & { resolve: (confirmed: boolean) => void };

let pending: PendingConfirm | null = null;
const listeners = new Set<() => void>();

const setPending = (next: PendingConfirm | null) => {
    pending = next;
    for (const listener of listeners) listener();
};

export const subscribeConfirm = (listener: () => void) => {
    listeners.add(listener);
    return () => listeners.delete(listener);
};

export const getPendingConfirm = () => pending;

/** Answers the open question once. Cancel, Escape, backdrop and host unmount all answer false. */
export const settleConfirm = (confirmed: boolean) => {
    const current = pending;
    if (!current) return;
    setPending(null);
    current.resolve(confirmed);
};

/**
 * In-app yes/no question. Resolves true only on the confirm button.
 * A new question while one is open answers the old one false. Needs `ConfirmDialogHost` mounted.
 */
export const confirmDialog = (options: ConfirmDialogOptions): Promise<boolean> =>
    new Promise((resolve) => {
        settleConfirm(false);
        setPending({ ...options, resolve });
    });

// Splits on ? / ？ only: names and dates interpolated into these messages can contain periods.
// ponytail: runtime split of one-line messages; add separate title/description keys if a message needs another shape.
const QUESTION_END = /^(.[^?？]*[?？])(.*)$/s;

export const splitConfirmMessage = (message: string): { title: string; description: string } => {
    const match = QUESTION_END.exec(message);
    return match ? { title: match[1], description: match[2].trimStart() } : { title: message, description: '' };
};
