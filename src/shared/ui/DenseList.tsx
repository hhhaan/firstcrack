import type { KeyboardEvent, ReactNode } from 'react';

interface DenseListProps {
    label: string;
    head: ReactNode;
    /** Row ids in the order shown. Each row carries the same id in `data-row-id`. */
    ids: string[];
    selectedId: string | null;
    onSelect: (id: string) => void;
    children: ReactNode;
}

/** The inventory list: a head that stays and rows that scroll. Arrow keys move the selection. */
export const DenseList = ({ label, head, ids, selectedId, onSelect, children }: DenseListProps) => {
    const moveSelection = (event: KeyboardEvent<HTMLDivElement>) => {
        if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
        if (event.target !== event.currentTarget || ids.length === 0) return;
        event.preventDefault();
        const step = event.key === 'ArrowDown' ? 1 : -1;
        const index = selectedId == null ? -1 : ids.indexOf(selectedId);
        const next = ids[Math.max(0, Math.min(ids.length - 1, index + step))];
        onSelect(next);
        event.currentTarget.querySelector(`[data-row-id="${next}"]`)?.scrollIntoView({ block: 'nearest' });
    };

    return (
        <div
            role="grid"
            aria-label={label}
            tabIndex={0}
            onKeyDown={moveSelection}
            className="@container flex min-h-0 flex-1 flex-col outline-none"
        >
            {head}
            <div className="min-h-0 overflow-y-auto pb-2">{children}</div>
        </div>
    );
};
