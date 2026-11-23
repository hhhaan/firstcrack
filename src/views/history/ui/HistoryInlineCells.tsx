import { useActiveWorkspace } from '@entities/organization';
import { ROAST_LEVELS } from '@entities/profile';
import { useSetRoastLevel, useUpdateRoastSession } from '@entities/roast';
import {
    isRoastColorTooLong,
    normalizeRoastColorText,
    parseRoastColorReadings,
    ROAST_COLOR_INPUT_MAX_LENGTH,
    roastColorDisplay,
} from '@features/active-roast/lib/roastColorText';
import { sessionRoastTitle } from '@shared/lib/sessionRoastTitle';
import type { RoastSessionWithRelations } from '@shared/types/database.types';
import { Badge } from '@shared/ui/Badge';
import { ChevronDown } from 'lucide-react';
import { type ReactNode, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

/** Editing a cell must not open the record (row click). */
const stopRowClick = (event: { stopPropagation: () => void }) => event.stopPropagation();

const useCanWrite = (session: RoastSessionWithRelations) => {
    const { workspaceOwnerId, isWorkspaceReady } = useActiveWorkspace();
    return {
        workspaceOwnerId,
        canWrite: isWorkspaceReady && !!workspaceOwnerId && session.user_id === workspaceOwnerId,
    };
};

type InlineTextCellProps = {
    /** Raw text the input starts from. */
    value: string;
    /** What the cell shows when not editing. */
    display: ReactNode;
    label: string;
    canWrite: boolean;
    mono?: boolean;
    maxLength?: number;
    placeholder?: string;
    /** Returns an error message to keep the input open, or null when saved. */
    onSave: (draft: string) => Promise<string | null>;
};

/** Click to edit in the table cell. Enter/blur saves, Escape cancels. */
const InlineTextCell = ({
    value,
    display,
    label,
    canWrite,
    mono,
    maxLength,
    placeholder,
    onSave,
}: InlineTextCellProps) => {
    const [editing, setEditing] = useState(false);
    const [draft, setDraft] = useState(value);
    const [error, setError] = useState<string | null>(null);
    const skipBlur = useRef(false);
    const saving = useRef(false);

    if (!canWrite) return <>{display}</>;

    const commit = async () => {
        if (skipBlur.current) {
            skipBlur.current = false;
            return;
        }
        if (saving.current) return;
        if (draft === value) {
            setEditing(false);
            return;
        }
        saving.current = true;
        const message = await onSave(draft);
        saving.current = false;
        setError(message);
        if (message == null) setEditing(false);
    };

    if (editing) {
        return (
            <input
                aria-label={label}
                value={draft}
                maxLength={maxLength}
                placeholder={placeholder}
                aria-invalid={error != null}
                title={error ?? undefined}
                autoFocus
                onClick={stopRowClick}
                onChange={(event) => {
                    setDraft(event.target.value);
                    setError(null);
                }}
                onBlur={() => void commit()}
                onKeyDown={(event) => {
                    if (event.key === 'Enter') event.currentTarget.blur();
                    if (event.key === 'Escape') {
                        skipBlur.current = true;
                        setError(null);
                        setEditing(false);
                    }
                }}
                className={`-my-1 w-full min-w-0 rounded-md border bg-main-bg px-1.5 py-1 text-[13px] text-primary outline-none ${mono ? 'font-mono' : ''} ${error ? 'border-red-500' : 'border-strong-border'}`}
            />
        );
    }

    return (
        <button
            type="button"
            title={label}
            onClick={(event) => {
                stopRowClick(event);
                setDraft(value);
                setError(null);
                setEditing(true);
            }}
            // Plain text at rest; row hover turns every editable cell into a field, cell hover darkens it.
            className="group/cell -mx-1.5 -my-1 flex w-[calc(100%+12px)] max-w-[calc(100%+12px)] cursor-text items-center gap-1 rounded-md border border-transparent bg-transparent px-1.5 py-1 text-start text-inherit transition group-hover:border-border group-hover:bg-input-bg hover:border-strong-border! focus-visible:border-strong-border focus-visible:outline-none"
        >
            <span className="min-w-0 flex-1 truncate">{display}</span>
        </button>
    );
};

export const TitleCell = ({ session }: { session: RoastSessionWithRelations }) => {
    const { t } = useTranslation();
    const { canWrite, workspaceOwnerId } = useCanWrite(session);
    const { mutateAsync } = useUpdateRoastSession(workspaceOwnerId);
    const shown = sessionRoastTitle(session);
    return (
        <InlineTextCell
            value={session.batch_name?.trim() || shown || ''}
            display={shown || '—'}
            label={t('history.recordText.title')}
            canWrite={canWrite}
            maxLength={120}
            onSave={async (draft) => {
                try {
                    // Same rule as the detail title: typed text verbatim, empty clears it.
                    await mutateAsync({ id: session.id, batch_name: draft.trim() || null });
                    return null;
                } catch {
                    return t('history.recordText.failed');
                }
            }}
        />
    );
};

export const ColorCell = ({
    session,
    column,
}: {
    session: RoastSessionWithRelations;
    column: 'color_whole' | 'color_ground';
}) => {
    const { t } = useTranslation();
    const { canWrite, workspaceOwnerId } = useCanWrite(session);
    const { mutateAsync } = useUpdateRoastSession(workspaceOwnerId);
    const stored = session[column];
    return (
        <InlineTextCell
            value={stored ?? ''}
            display={roastColorDisplay(stored)}
            label={t(column === 'color_whole' ? 'history.expanded.colorWhole' : 'history.expanded.colorGround')}
            canWrite={canWrite}
            mono
            maxLength={ROAST_COLOR_INPUT_MAX_LENGTH}
            placeholder="58.4, 59.1"
            onSave={async (draft) => {
                const next = normalizeRoastColorText(draft);
                if (next === (stored ?? null)) return null;
                if (isRoastColorTooLong(draft)) return t('history.expanded.colorTooLong');
                if (parseRoastColorReadings(draft) == null) return t('history.expanded.colorInvalidNumbers');
                try {
                    await mutateAsync({ id: session.id, [column]: next });
                    return null;
                } catch {
                    return t('history.recordText.failed');
                }
            }}
        />
    );
};

type LevelCellProps = {
    session: RoastSessionWithRelations;
    levelColor: Record<string, string>;
    levelBg: Record<string, string>;
};

/** Badge with a transparent native select over it: one click opens the OS picker. */
export const LevelCell = ({ session, levelColor, levelBg }: LevelCellProps) => {
    const { t } = useTranslation();
    const { canWrite, workspaceOwnerId } = useCanWrite(session);
    const { mutate, isPending } = useSetRoastLevel(workspaceOwnerId);
    const level = session.roast_level;
    const badge = level ? (
        <Badge color={levelColor[level] || 'var(--color-muted)'} bg={levelBg[level] || 'var(--color-surface)'}>
            {level}
        </Badge>
    ) : (
        <span className="text-muted">—</span>
    );
    if (!canWrite) return badge;
    const options: string[] = [...ROAST_LEVELS];
    if (level && !options.includes(level)) options.unshift(level);
    return (
        <span className="relative inline-flex min-w-8 items-center rounded-md px-1 -mx-1 transition hover:bg-surface-hover">
            {badge}
            <ChevronDown
                size={12}
                strokeWidth={2}
                aria-hidden
                className="ml-0.5 self-center text-muted opacity-0 transition group-hover:opacity-100"
            />
            <select
                aria-label={t('history.table.level')}
                value={level ?? ''}
                disabled={isPending}
                onClick={stopRowClick}
                onChange={(event) => {
                    const next = event.target.value || null;
                    if (next !== level) mutate({ sessionId: session.id, roastLevel: next });
                }}
                className="absolute inset-0 cursor-pointer opacity-0"
            >
                <option value="">—</option>
                {options.map((option) => (
                    <option key={option} value={option}>
                        {option}
                    </option>
                ))}
            </select>
        </span>
    );
};
