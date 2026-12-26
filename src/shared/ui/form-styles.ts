import { cn } from '@shared/lib/cn';

/**
 * Shared form field tokens for modals and settings panels.
 * Prefer these over local inputCls/labelCls copies.
 */

export const inputCls =
    'w-full min-h-10 rounded-xl border border-border bg-input-bg px-3 py-2 text-sm font-[450] leading-5 text-primary shadow-xs outline-none transition-colors placeholder:text-muted focus-visible:border-focus focus-visible:ring-3 focus-visible:ring-focus-ring data-[state=open]:border-focus data-[state=open]:ring-3 data-[state=open]:ring-focus-ring aria-invalid:border-danger aria-invalid:ring-danger/12 disabled:cursor-not-allowed disabled:opacity-50';

export const numberInputCls = cn(
    inputCls,
    '[appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none',
);

export const inputSmCls =
    'min-w-0 rounded-md border border-border bg-input-bg px-2 py-1.5 text-[13px] text-primary outline-none transition-colors placeholder:text-muted focus-visible:border-focus focus-visible:ring-3 focus-visible:ring-focus-ring disabled:cursor-not-allowed disabled:opacity-50';

export const checkboxCls = 'h-4 w-4 shrink-0 cursor-pointer disabled:cursor-not-allowed';

export const selectCls = cn(inputCls, 'appearance-none cursor-pointer pr-10');

export const labelCls = 'mb-2 flex items-center gap-1.5 text-sm font-medium leading-5 text-primary';

export const compactLabelCls = 'mb-1 block text-xs text-secondary';

export const modalHeaderChrome = 'shrink-0 z-10 border-b border-border bg-main-bg';

export const modalFooterChrome = 'shrink-0 border-t border-border bg-main-bg px-8 pt-5 pb-8';

export const filledInputCls =
    'w-full min-h-9 rounded border border-transparent bg-surface px-3 py-2 text-[13px] text-primary outline-none box-border transition-colors placeholder:text-muted focus-visible:border-focus focus-visible:ring-3 focus-visible:ring-focus-ring disabled:cursor-not-allowed disabled:opacity-50';

export const capsLabelCls = 'text-[11px] font-semibold uppercase tracking-[0.4px] text-muted';

export const sectionLabelCls = `mb-1.5 ${capsLabelCls}`;

export const modalTitleCls = 'm-0 text-xl font-normal leading-[1.1] tracking-[-0.4px] text-primary';

export const formErrorCls = 'text-[11px] text-danger mt-1';

export const formErrorBoxCls =
    'rounded-lg bg-danger-bg px-3 py-2 text-xs leading-relaxed tracking-[0.14px] text-danger';
