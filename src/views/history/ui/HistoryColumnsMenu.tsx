import { Button } from '@shared/ui/Button';
import { IconButton } from '@shared/ui/IconButton';
import { MenuItem } from '@shared/ui/popover/MenuItem';
import { Popover, PopoverContent, PopoverTrigger } from '@shared/ui/popover/Popover';
import { Eye, EyeOff, GripVertical, RotateCcw, Settings } from 'lucide-react';
import { type PointerEvent, type ReactNode, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
    HISTORY_COLUMN_LABEL_KEYS,
    type HistoryColumnId,
    LOCKED_COLUMN,
    resetHistoryColumns,
    setHistoryColumnHidden,
    setHistoryColumnOrder,
    useHistoryColumns,
} from '../model/history-columns';

/** Column visibility and order for the History table. Saved per device. */
export const HistoryColumnsMenu = (): ReactNode => {
    const { t } = useTranslation();
    const { order, hidden } = useHistoryColumns();
    const [dragId, setDragId] = useState<HistoryColumnId | null>(null);

    // Pointer events, not HTML5 drag and drop: Tauri's file-drop handler swallows HTML5 drag events on Windows.
    const startDrag = (event: PointerEvent<HTMLDivElement>) => {
        const grip = (event.target as Element).closest<HTMLElement>('[data-grip]');
        if (!grip) return;
        event.preventDefault();
        event.currentTarget.setPointerCapture(event.pointerId);
        setDragId(grip.dataset.grip as HistoryColumnId);
    };
    const moveDrag = (event: PointerEvent<HTMLDivElement>) => {
        if (!dragId) return;
        // Target index = how many other rows sit above the pointer.
        const rows = [...event.currentTarget.querySelectorAll<HTMLElement>('[data-column]')];
        const to = rows.filter((row) => {
            if (row.dataset.column === dragId) return false;
            const box = row.getBoundingClientRect();
            return box.top + box.height / 2 < event.clientY;
        }).length;
        const from = order.indexOf(dragId);
        if (to === from) return;
        const next = order.filter((id) => id !== dragId);
        next.splice(to, 0, dragId);
        setHistoryColumnOrder(next);
    };
    const endDrag = () => setDragId(null);

    return (
        <Popover>
            <PopoverTrigger asChild>
                {/* Same look as the refresh button beside the filters. */}
                <Button
                    variant="outline"
                    className="w-10 rounded-xl border-border bg-input-bg px-0 text-muted shadow-xs enabled:hover:bg-input-bg enabled:hover:text-primary"
                    aria-label={t('history.columns.button')}
                    title={t('history.columns.button')}
                >
                    <Settings size={14} strokeWidth={2} />
                </Button>
            </PopoverTrigger>
            <PopoverContent align="end" className="w-66 p-2">
                <p className="m-0 px-2.5 pt-1 pb-1.5 text-xs font-medium text-muted">{t('history.columns.title')}</p>
                <div onPointerDown={startDrag} onPointerMove={moveDrag} onPointerUp={endDrag} onPointerCancel={endDrag}>
                    {order.map((id) => {
                        const name = t(HISTORY_COLUMN_LABEL_KEYS[id]);
                        const isHidden = hidden.includes(id);
                        const locked = id === LOCKED_COLUMN;
                        return (
                            <div
                                key={id}
                                data-column={id}
                                className={`flex h-8.5 items-center gap-1.5 rounded-lg pr-1 pl-1 select-none ${
                                    dragId === id ? 'bg-surface shadow-sm' : 'hover:bg-surface'
                                }`}
                            >
                                <span
                                    data-grip={id}
                                    className={`flex h-7 w-5 touch-none items-center justify-center text-muted ${
                                        dragId ? 'cursor-grabbing' : 'cursor-grab'
                                    }`}
                                >
                                    <GripVertical size={14} aria-hidden />
                                </span>
                                <span
                                    className={`flex-1 text-[13px] ${isHidden ? 'text-muted' : 'font-medium text-primary'}`}
                                >
                                    {name}
                                </span>
                                <IconButton
                                    size="sm"
                                    disabled={locked}
                                    aria-pressed={isHidden}
                                    title={locked ? t('history.columns.locked') : undefined}
                                    aria-label={t(isHidden ? 'history.columns.show' : 'history.columns.hide', {
                                        name,
                                    })}
                                    onClick={() => setHistoryColumnHidden(id, !isHidden)}
                                >
                                    {isHidden ? <EyeOff size={14} aria-hidden /> : <Eye size={14} aria-hidden />}
                                </IconButton>
                            </div>
                        );
                    })}
                </div>
                <div className="mx-1 my-1.5 h-px bg-divider" />
                <MenuItem onClick={resetHistoryColumns}>
                    <RotateCcw size={14} strokeWidth={2} />
                    {t('history.columns.reset')}
                </MenuItem>
            </PopoverContent>
        </Popover>
    );
};
