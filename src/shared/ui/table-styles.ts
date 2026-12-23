/** List-page table chrome (inventory, products, orders, cupping sessions). */
export const tableWrapCls = 'overflow-x-auto rounded-2xl border border-border bg-main-bg';

export const tableHeadCellCls = 'h-12 px-4 py-0 text-sm font-medium leading-5 text-muted';

export const tableRowCls = 'border-b border-divider last:border-0 transition-colors hover:bg-surface-elevated';

/** Borderless list table for dense inventory screens: 38px rows, faint inset hairlines. Screens add `grid-cols-*`. */
export const denseRowCls =
    'relative grid h-9.5 cursor-pointer items-center gap-x-4 px-3 text-[13px] tracking-[0.14px] tabular-nums text-primary transition-colors after:absolute after:inset-x-3 after:bottom-0 after:h-px after:bg-surface data-[selected=true]:bg-surface not-data-[selected=true]:hover:bg-surface-elevated';

export const denseHeadCls = 'grid h-9 shrink-0 items-center gap-x-4 px-3 text-xs text-muted';
