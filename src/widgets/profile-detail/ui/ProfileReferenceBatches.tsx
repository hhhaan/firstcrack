import { useActiveWorkspace } from '@entities/organization';
import {
    type ProfileReferenceBatch,
    useProfileReferenceBatches,
    useProfileReferenceChanges,
    useSetProfileReference,
} from '@entities/roast-profile';
import { useRoastSettings } from '@features/active-roast';
import { EMPTY_ARRAY } from '@shared/lib/empty';
import { formatDateShort } from '@shared/lib/format';
import { sessionBatchNumberLabel, sessionRoastTitle } from '@shared/lib/sessionRoastTitle';
import { useToastStore } from '@shared/store/toast';
import { Badge } from '@shared/ui/Badge';
import { SegmentedControl } from '@shared/ui/SegmentedControl';
import { SurfaceButton } from '@shared/ui/SurfaceButton';
import { Check, ChevronRight } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { previewBatchRowClass } from '../lib/resolve-profile-batch-preview';
import { profileBatchSourceSession } from '../lib/source-session';
import { ProfileReferenceHistory } from './ProfileReferenceHistory';

export const ProfileReferenceBatches = ({
    profileId,
    sourceSessionId,
    profileCreatedAt,
    previewSessionId,
    onPreviewSession,
    onOpenDetail,
}: {
    profileId: string;
    sourceSessionId: string;
    profileCreatedAt: string;
    previewSessionId: string;
    onPreviewSession: (sessionId: string) => void;
    onOpenDetail?: (sessionId: string) => void;
}) => {
    const { t } = useTranslation();
    const { workspaceOwnerId } = useActiveWorkspace();
    const { totalBatchPrefix, batchTitleDaily } = useRoastSettings();
    const { data: batches = EMPTY_ARRAY } = useProfileReferenceBatches(profileId);
    const { data: changes = EMPTY_ARRAY } = useProfileReferenceChanges(workspaceOwnerId, profileId);
    const { mutateAsync, isPending } = useSetProfileReference(workspaceOwnerId);
    const resolvedId = batches.some((batch) => batch.id === sourceSessionId)
        ? sourceSessionId
        : (batches[0]?.id ?? null);
    const attempted = useRef<string | null>(null);
    const [tab, setTab] = useState<'batches' | 'history'>('batches');
    // The history tab exists only once something was recorded.
    const shownTab = changes.length > 0 ? tab : 'batches';

    useEffect(() => {
        const batch = batches.find((item) => item.id === resolvedId);
        if (!batch || !workspaceOwnerId || batch.id === sourceSessionId) return;
        const key = `${profileId}:${batch.id}`;
        if (attempted.current === key) return;
        attempted.current = key;
        void mutateAsync({
            id: profileId,
            sourceSessionId: batch.id,
            sourceSession: profileBatchSourceSession(batch),
        }).catch(() => {
            useToastStore.getState().show(t('profiles.detail.referenceFailed'));
        });
    }, [batches, mutateAsync, profileId, resolvedId, sourceSessionId, t, workspaceOwnerId]);

    if (batches.length === 0) return null;

    const select = (batch: ProfileReferenceBatch) => {
        if (isPending || batch.id === resolvedId) return;
        void mutateAsync({
            id: profileId,
            sourceSessionId: batch.id,
            sourceSession: profileBatchSourceSession(batch),
        }).catch(() => {
            useToastStore.getState().show(t('profiles.detail.referenceFailed'));
        });
    };

    return (
        <section className="mb-3 overflow-hidden rounded-xl border border-border bg-main-bg">
            <SegmentedControl
                variant="underline"
                className="px-2"
                aria-label={t('profiles.detail.batches')}
                value={shownTab}
                onValueChange={setTab}
                options={[
                    {
                        value: 'batches',
                        label: (
                            <span className="flex items-center gap-2">
                                {t('profiles.detail.batches')}
                                <Badge size="sm">{batches.length}</Badge>
                            </span>
                        ),
                    },
                    ...(changes.length > 0
                        ? [
                              {
                                  value: 'history' as const,
                                  label: (
                                      <span className="flex items-center gap-2">
                                          {t('profiles.detail.referenceHistory')}
                                          <Badge size="sm">{changes.length}</Badge>
                                      </span>
                                  ),
                              },
                          ]
                        : []),
                ]}
            />
            {shownTab === 'batches' ? (
                <div className="@container visible-scrollbar max-h-80 overflow-y-auto" aria-busy={isPending}>
                    <ul className="divide-y divide-border" aria-label={t('profiles.detail.batches')}>
                        {batches.map((batch) => {
                            const current = batch.id === resolvedId;
                            const preview = batch.id === previewSessionId;
                            const title = sessionRoastTitle(batch) ?? t('profiles.detail.untitledBatch');
                            return (
                                <li
                                    key={batch.id}
                                    data-testid="profile-reference-row"
                                    data-current={current ? 'true' : 'false'}
                                    data-preview={preview ? 'true' : 'false'}
                                    className={`flex flex-col gap-3 px-4 py-3 transition-colors @lg:flex-row @lg:items-center @lg:justify-between ${previewBatchRowClass(current, preview)}`}
                                >
                                    <button
                                        type="button"
                                        data-testid="profile-reference-preview"
                                        aria-current={preview ? 'true' : undefined}
                                        onClick={() => onPreviewSession(batch.id)}
                                        className="min-w-0 flex-1 cursor-pointer rounded-md border-none bg-transparent p-0 text-left outline-none focus-visible:ring-2 focus-visible:ring-strong-border"
                                    >
                                        <p className="break-words text-sm font-medium leading-5 text-primary">
                                            {title}
                                        </p>
                                        <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted">
                                            <time dateTime={batch.roasted_at ?? undefined}>
                                                {formatDateShort(batch.roasted_at)}
                                            </time>
                                            <span aria-hidden="true">·</span>
                                            <span className="break-all">
                                                {sessionBatchNumberLabel(batch, totalBatchPrefix, batchTitleDaily) ??
                                                    '—'}
                                            </span>
                                        </div>
                                    </button>
                                    <div className="flex shrink-0 items-center justify-end gap-2">
                                        {onOpenDetail && (
                                            <SurfaceButton
                                                data-testid="profile-reference-detail"
                                                className="border-transparent bg-transparent px-2 text-muted hover:bg-transparent hover:text-primary"
                                                onClick={(e) => {
                                                    e.stopPropagation();
                                                    onOpenDetail(batch.id);
                                                }}
                                            >
                                                {t('history.expanded.show')}
                                                <ChevronRight size={13} strokeWidth={1.5} aria-hidden="true" />
                                            </SurfaceButton>
                                        )}
                                        <div className="flex w-24 shrink-0 justify-center">
                                            {current ? (
                                                <Badge
                                                    tone="good"
                                                    icon={<Check size={12} strokeWidth={1.5} aria-hidden="true" />}
                                                    className="h-7 w-full justify-center gap-1 border border-transparent px-2.5 text-[11px] text-success"
                                                >
                                                    {t('profiles.detail.currentReference')}
                                                </Badge>
                                            ) : (
                                                <SurfaceButton
                                                    data-testid="profile-reference-set"
                                                    disabled={isPending}
                                                    className="h-7 w-full border-border bg-main-bg px-2.5 text-[11px] text-secondary hover:border-strong-border hover:text-primary"
                                                    onClick={(e) => {
                                                        e.stopPropagation();
                                                        select(batch);
                                                    }}
                                                >
                                                    {t('profiles.detail.setReference')}
                                                </SurfaceButton>
                                            )}
                                        </div>
                                    </div>
                                </li>
                            );
                        })}
                    </ul>
                </div>
            ) : (
                <ProfileReferenceHistory
                    changes={changes}
                    batches={batches}
                    currentId={resolvedId}
                    profileCreatedAt={profileCreatedAt}
                    disabled={isPending}
                    onRestore={select}
                />
            )}
        </section>
    );
};
