import { create } from 'zustand';

export type ToastTone = 'error' | 'success' | 'info';

/** One follow-up on the message, such as Undo. Pressing it closes the toast. */
export interface ToastAction {
    label: string;
    onSelect: () => void;
}

export interface ToastItem {
    id: string;
    message: string;
    tone: ToastTone;
    action?: ToastAction;
}

const AUTO_DISMISS_MS = 6_000;
const MAX_VISIBLE = 3;
const timers = new Map<
    string,
    { timeout: ReturnType<typeof setTimeout>; remaining: number; startedAt: number | null }
>();

const startTimer = (id: string, remaining: number) => {
    timers.set(id, {
        timeout: setTimeout(() => useToastStore.getState().dismiss(id), remaining),
        remaining,
        startedAt: Date.now(),
    });
};

interface ToastState {
    toasts: ToastItem[];
    /** Session-only feedback — never persisted. Defaults to 'error' since most callers report failures. */
    show: (message: string, tone?: ToastTone, action?: ToastAction) => void;
    dismiss: (id: string) => void;
    pause: (id: string) => void;
    resume: (id: string) => void;
}

export const useToastStore = create<ToastState>((set, get) => ({
    toasts: [],
    show: (message, tone = 'error', action) => {
        // A retried write failing the same way should not stack identical rows.
        const same = get().toasts.find((toast) => toast.message === message);
        // The same words with an action belong to a newer write: its Undo must replace the old one.
        if (same && !action) return;
        if (same) get().dismiss(same.id);
        const id = crypto.randomUUID();
        const { toasts } = get();
        if (toasts.length >= MAX_VISIBLE) {
            // A failure must not be pushed out by a passing message. Only another failure replaces one.
            const evicted =
                toasts.find((toast) => toast.tone !== 'error') ?? (tone === 'error' ? toasts[0] : undefined);
            if (evicted) get().dismiss(evicted.id);
        }
        set((state) => ({ toasts: [...state.toasts, { id, message, tone, action }] }));
        startTimer(id, AUTO_DISMISS_MS);
    },
    dismiss: (id) => {
        const timer = timers.get(id);
        if (timer) clearTimeout(timer.timeout);
        timers.delete(id);
        set((state) => ({ toasts: state.toasts.filter((toast) => toast.id !== id) }));
    },
    pause: (id) => {
        const timer = timers.get(id);
        if (!timer || timer.startedAt === null) return;
        clearTimeout(timer.timeout);
        timers.set(id, {
            ...timer,
            remaining: Math.max(0, timer.remaining - (Date.now() - timer.startedAt)),
            startedAt: null,
        });
    },
    resume: (id) => {
        const timer = timers.get(id);
        if (timer && timer.startedAt === null) startTimer(id, timer.remaining);
    },
}));
