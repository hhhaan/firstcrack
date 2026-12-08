import {
    type ProfileReferenceBatch,
    type ProfileReferenceChange,
    REFERENCE_CHANGE_LIMIT,
} from '@entities/roast-profile';
import { formatDateTimeShort } from '@shared/lib/format';
import { sessionRoastTitle } from '@shared/lib/sessionRoastTitle';
import { Badge } from '@shared/ui/Badge';
import { SurfaceButton } from '@shared/ui/SurfaceButton';
import { Check } from 'lucide-react';
import { useTranslation } from 'react-i18next';

type Entry = { key: string; sessionId: string | null; changedAt: string | null };

/**
 * Which batch was the reference, newest first: one row per change, then the reference
 * before the first change. Any earlier row can be made the reference again.
 */
export const ProfileReferenceHistory = ({
    changes,
    batches,
    currentId,
    disabled,
    onRestore,
}: {
    changes: ProfileReferenceChange[];
    batches: ProfileReferenceBatch[];
    currentId: string | null;
    disabled: boolean;
    onRestore: (batch: ProfileReferenceBatch) => void;
}) => {
    const { t } = useTranslation();
    if (changes.length === 0) return null;
    const byId = new Map(batches.map((batch) => [batch.id, batch]));
    const entries: Entry[] = changes.map((change) => ({
        key: String(change.id),
        sessionId: change.to_session_id,
        changedAt: change.changed_at,
    }));
    const first = changes[changes.length - 1];
    // With a full page the oldest loaded change is not the first one, so its "from" is not the original.
    if (changes.length < REFERENCE_CHANGE_LIMIT && first.from_session_id) {
        entries.push({ key: 'original', sessionId: first.from_session_id, changedAt: null });
    }

    return (
        <ol className="visible-scrollbar max-h-80 divide-y divide-border overflow-y-auto">
            {entries.map((entry, index) => {
                const batch = entry.sessionId ? byId.get(entry.sessionId) : undefined;
                const current = index === 0 && entry.sessionId === currentId;
                return (
                    <li
                        key={entry.key}
                        data-testid="profile-reference-change"
                        data-current={current ? 'true' : 'false'}
                        className="flex items-center justify-between gap-3 px-4 py-3"
                    >
                        <div className="min-w-0 flex-1">
                            <p
                                className={`break-words text-sm leading-5 ${batch ? 'font-medium text-primary' : 'text-muted'}`}
                            >
                                {batch
                                    ? (sessionRoastTitle(batch) ?? t('profiles.detail.untitledBatch'))
                                    : t('profiles.detail.missingBatch')}
                            </p>
                            <p className="mt-1 text-xs text-muted">
                                {entry.changedAt ? (
                                    <time dateTime={entry.changedAt}>{formatDateTimeShort(entry.changedAt)}</time>
                                ) : (
                                    t('profiles.detail.originalReference')
                                )}
                            </p>
                        </div>
                        {current ? (
                            <Badge tone="good" icon={<Check size={12} strokeWidth={1.5} aria-hidden="true" />}>
                                {t('profiles.detail.currentReference')}
                            </Badge>
                        ) : (
                            batch &&
                            batch.id !== currentId && (
                                <SurfaceButton disabled={disabled} onClick={() => onRestore(batch)}>
                                    {t('profiles.detail.restoreReference')}
                                </SurfaceButton>
                            )
                        )}
                    </li>
                );
            })}
        </ol>
    );
};
