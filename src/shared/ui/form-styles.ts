import { cn } from '@shared/lib/cn';

/**
 * Shared form field tokens for modals and settings panels.
 * Prefer these over local inputCls/labelCls copies.
 */

export const inputCls =
    'w-full min-h-10 rounded-xl border border-border bg-input-bg px-3 py-2 text-sm font-[450] leading-5 text-primary shadow-xs outline-none transition-colors placeholder:text-muted focus-visible:border-secondary disabled:cursor-not-allowed disabled:opacity-50';

/** `inputCls` for `type="number"`: same box, no native stepper arrows. */
export const numberInputCls = cn(
    inputCls,
    '[appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none',
);

/** Compact field for dense rows and inline editors: 13px text, 6px corners. Same border and focus as `inputCls`. */
export const inputSmCls =
    'min-w-0 rounded-md border border-border bg-input-bg px-2 py-1.5 text-[13px] text-primary outline-none transition-colors placeholder:text-muted focus-visible:border-secondary disabled:cursor-not-allowed disabled:opacity-50';

/** The one checkbox look: 16px, action-colored when checked. */
export const checkboxCls = 'h-4 w-4 shrink-0 cursor-pointer disabled:cursor-not-allowed';

/** Login fields. Resting border matches the shared input; focus keeps the hairline ring. */
export const loginInputCls = cn(
    inputCls,
    'border-border outline-none focus:border-strong-border focus-visible:border-border focus-visible:ring-2 focus-visible:ring-strong-border/40',
);

/** Closed FormSelect trigger. The open list is the shared Select menu, not an OS popup. */
export const selectCls = cn(
    inputCls,
    'appearance-none cursor-pointer border-border pr-10 outline-none focus:border-strong-border focus-visible:border-border focus-visible:ring-2 focus-visible:ring-strong-border/40',
);

export const labelCls = 'mb-2 flex items-center gap-1.5 text-sm font-medium leading-5 text-primary';

/** Quiet 12px label for compact form modals. */
export const compactLabelCls = 'mb-1 block text-xs text-secondary';

/** Sticky header chrome for form modals (matches AddBeanModal). */
export const modalHeaderChrome = 'shrink-0 z-10 border-b border-border bg-main-bg';

/** Sticky footer chrome for form modals. */
export const modalFooterChrome = 'shrink-0 border-t border-border bg-main-bg px-8 pt-5 pb-8';

/** Borderless gray field used by the roast summary and heat editor modals. */
export const filledInputCls =
    'w-full min-h-9 rounded border border-transparent bg-surface px-3 py-2 text-[13px] text-primary outline-none box-border transition-colors placeholder:text-muted focus-visible:border-secondary disabled:cursor-not-allowed disabled:opacity-50';

/** Small uppercase section label paired with filledInputCls. */
/** The one small caps label: table heads, stat captions, group names. No margin. */
export const capsLabelCls = 'text-[11px] font-semibold uppercase tracking-[0.4px] text-muted';

/** A caps label above a form section. */
export const sectionLabelCls = `mb-1.5 ${capsLabelCls}`;

/** Title of a form modal that has no ModalHeader chrome. */
export const modalTitleCls = 'm-0 text-xl font-normal leading-[1.1] tracking-[-0.4px] text-primary';

/** Inline validation under form fields. */
export const formErrorCls = 'text-[11px] text-danger mt-1';

/** Form-level error banner (request failed, nothing saved). Field errors use formErrorCls. */
export const formErrorBoxCls =
    'rounded-lg bg-danger-bg px-3 py-2 text-xs leading-relaxed tracking-[0.14px] text-danger';
