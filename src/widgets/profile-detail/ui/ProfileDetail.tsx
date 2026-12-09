import { ROASTER_REGISTRY, useMachines } from '@entities/machine';
import type { RoastProfileWithSource } from '@entities/roast-profile';
import {
    ProfileDefaultBadge,
    resolveSourceSession,
    useProfileBeanHistory,
    useProfileReferenceBatches,
    useSourceSessionEvents,
} from '@entities/roast-profile';
import { useRoastSettings } from '@features/active-roast';
import { storedEventsToLogEntries } from '@features/active-roast/lib/serialize-roast-events';
import { RoastLog } from '@features/active-roast/ui/RoastLog';
import { useCsvFileExport } from '@features/export-csv';
import { profileHeaterBounds } from '@features/machine-control/lib/heater-events';
import { generateProfileCurve } from '@shared/data/roast-profiles';
import { EMPTY_ARRAY } from '@shared/lib/empty';
import { logger } from '@shared/lib/logger';
import type { TsvPoint } from '@shared/lib/tsv';
import type { View } from '@shared/types/view';
import { Badge } from '@shared/ui/Badge';
import { Card } from '@shared/ui/Card';
import { IconButton } from '@shared/ui/IconButton';
import { MenuItem } from '@shared/ui/popover/MenuItem';
import { Popover, PopoverContent, PopoverTrigger } from '@shared/ui/popover/Popover';
import { savedRoastCurve, savedRoastEvents } from '@widgets/saved-roast-curve';
import { Copy, Download, MoreHorizontal, Pencil, Trash2 } from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { profileExportBasename, profileToCsv } from '../lib/export-profile-csv';
import { useProfileBatchPreview } from '../model/useProfileBatchPreview';
import { CollapsibleSection } from './CollapsibleSection';
import { ConsistencyCard } from './ConsistencyCard';
import { ProfileReferenceBatches } from './ProfileReferenceBatches';
import { ProfileRoastChart } from './ProfileRoastChart';
import { ProfileRoastMeta, ProfileRoastSummary } from './ProfileRoastSummary';
import { ProfileStartButton } from './ProfileStartButton';

interface ProfileDetailProps {
    selected: RoastProfileWithSource;
    batchNumber?: number;
    selectedRealCurve: TsvPoint[];
    selectedHasReal: boolean;
    defaultId: string | null;
    onSetDefault: (id: string | null) => void;
    onEdit: () => void;
    onDuplicate: (profile: RoastProfileWithSource) => void;
    onDelete: (id: string) => void;
    onNavigate: (view: View) => void;
    onOpenHistoryBatch?: (sessionId: string, profileId: string) => void;
}

export const ProfileDetail = ({
    selected,
    batchNumber,
    selectedRealCurve,
    selectedHasReal,
    defaultId,
    onSetDefault,
    onEdit,
    onDuplicate,
    onDelete,
    onNavigate,
    onOpenHistoryBatch,
}: ProfileDetailProps) => {
    const { t } = useTranslation();
    const [moreOpen, setMoreOpen] = useState(false);
    const [previewSessionId, setPreviewSessionId] = useState(selected.source_session_id);
    const { data: batches = EMPTY_ARRAY, isLoading: batchesLoading } = useProfileReferenceBatches(selected.id);
    const batchPreview = useProfileBatchPreview(selected, previewSessionId, batches, batchesLoading);
    useEffect(() => {
        setPreviewSessionId(selected.source_session_id);
    }, [selected.source_session_id]);
    const { data: beanHistory = EMPTY_ARRAY } = useProfileBeanHistory(selected.id ?? '');
    const { data: sourceEvents = null } = useSourceSessionEvents(selected.source_session_id);
    const exportFile = useCsvFileExport();
    const unit = useRoastSettings().temperatureUnit;
    const machines = useMachines((s) => s.machines);
    const source = resolveSourceSession(selected.source_session);
    const heaterUnit = profileHeaterBounds(
        source?.machine_id || source?.machine_roaster_key ? source : selected,
        machines,
        ROASTER_REGISTRY,
    ).unit;
    const sourceHeaterEvents = source?.heater_events;
    const roastLogEntries = useMemo(
        () =>
            storedEventsToLogEntries(
                savedRoastEvents({ events: sourceEvents, heater_events: sourceHeaterEvents }, heaterUnit),
                unit,
            ),
        [sourceEvents, sourceHeaterEvents, heaterUnit, unit],
    );

    const handleExport = useCallback(async () => {
        setMoreOpen(false);
        try {
            const curve = selectedHasReal
                ? savedRoastCurve({ points: selectedRealCurve, record: { events: sourceEvents } }).points
                : generateProfileCurve(selected.drop_temp_celsius ?? 200, selected.duration_sec ?? 720).map((p) => ({
                      t: p.t,
                      bt: p.bt,
                  }));
            const csv = profileToCsv(selected, curve, selectedHasReal ? 'session' : 'synthetic');

            await exportFile(csv, `${profileExportBasename(selected.name)}.csv`, {
                title: t('profiles.detail.exportTitle'),
                okLabel: t('profiles.detail.exportOkLabel'),
                cancelLabel: t('profiles.detail.exportCancelLabel'),
                confirmMessage: (path) => t('profiles.detail.exportConfirm', { path }),
            });
        } catch (err) {
            logger.capture(err, { context: 'export profile csv' });
        }
    }, [selected, selectedHasReal, selectedRealCurve, sourceEvents, t, exportFile]);

    return (
        <Card padding="lg" className="flex h-full min-h-0 min-w-0 flex-col">
            <div className="mb-5 flex shrink-0 items-start justify-between gap-3">
                <div className="min-w-0 flex-1">
                    <h2 className="break-words font-display text-3xl font-normal leading-9 tracking-[0.24px] text-primary">
                        {selected.name}
                        {batchNumber !== undefined && (
                            <Badge
                                size="sm"
                                className="ml-2 align-middle font-body leading-4 tabular-nums"
                                title={t('history.batchNumbers.label')}
                                data-testid="profile-detail-batch-number"
                            >
                                #{batchNumber}
                            </Badge>
                        )}
                    </h2>
                    <ProfileRoastMeta profile={selected} />
                </div>
                <div className="flex shrink-0 items-center gap-1.5">
                    <ProfileDefaultBadge id={selected.id} defaultId={defaultId} onSetDefault={onSetDefault} />
                    <IconButton
                        variant="surface"
                        title={t('profiles.detail.edit')}
                        aria-label={t('profiles.detail.edit')}
                        onClick={onEdit}
                    >
                        <Pencil size={14} strokeWidth={1.5} color="var(--color-secondary)" />
                    </IconButton>
                    <Popover open={moreOpen} onOpenChange={setMoreOpen}>
                        <PopoverTrigger asChild>
                            <IconButton
                                variant="surface"
                                title={t('profiles.detail.more')}
                                aria-label={t('profiles.detail.more')}
                            >
                                <MoreHorizontal size={14} strokeWidth={1.5} color="var(--color-secondary)" />
                            </IconButton>
                        </PopoverTrigger>
                        <PopoverContent className="w-44 p-1.5" align="end" side="bottom">
                            <MenuItem
                                onClick={() => {
                                    setMoreOpen(false);
                                    onDuplicate(selected);
                                }}
                            >
                                <Copy size={14} strokeWidth={2} />
                                {t('profiles.detail.duplicate')}
                            </MenuItem>
                            <MenuItem onClick={() => void handleExport()}>
                                <Download size={14} strokeWidth={2} />
                                {t('profiles.detail.export')}
                            </MenuItem>
                            <MenuItem
                                onClick={() => {
                                    setMoreOpen(false);
                                    onDelete(selected.id);
                                }}
                                tone="danger"
                            >
                                <Trash2 size={14} strokeWidth={2} />
                                {t('profiles.detail.delete')}
                            </MenuItem>
                        </PopoverContent>
                    </Popover>
                </div>
            </div>

            <div className="visible-scrollbar -mx-1 flex min-h-0 flex-1 flex-col overflow-y-auto px-1 [&>*]:shrink-0">
                <ProfileRoastSummary profile={selected} />

                <ProfileRoastChart
                    key={`${selected.id}:${previewSessionId}`}
                    profile={batchPreview.chartProfile}
                    points={batchPreview.points}
                    events={batchPreview.events}
                    isLoading={batchPreview.isLoading}
                    isError={batchPreview.isError}
                    sessionTitle={batchPreview.batchTitle}
                />

                <ProfileReferenceBatches
                    profileId={selected.id}
                    sourceSessionId={selected.source_session_id}
                    profileCreatedAt={selected.created_at}
                    previewSessionId={previewSessionId}
                    onPreviewSession={setPreviewSessionId}
                    onOpenDetail={
                        onOpenHistoryBatch ? (sessionId) => onOpenHistoryBatch(sessionId, selected.id) : undefined
                    }
                />

                <ConsistencyCard profileId={selected.id} />

                {roastLogEntries.length > 0 && (
                    <CollapsibleSection title={t('profiles.detail.roastLog')}>
                        <div className="px-4 py-3">
                            <RoastLog
                                entries={roastLogEntries}
                                variant="main"
                                machineId={resolveSourceSession(selected.source_session)?.machine_id}
                            />
                        </div>
                    </CollapsibleSection>
                )}

                {beanHistory.length > 0 && (
                    <CollapsibleSection title={t('profiles.detail.beansRoasted')}>
                        <div className="space-y-1 px-4 py-3">
                            {beanHistory.map((item) => (
                                <div
                                    key={item.name}
                                    className="flex justify-between items-center text-xs py-1 border-b border-black/4 last:border-0"
                                >
                                    <span className="text-primary font-medium">{item.name}</span>
                                    <span className="text-muted">
                                        {t('profiles.detail.times', { count: item.count })}
                                        {item.lastDate &&
                                            ` · ${t('profiles.detail.lastDate', { date: new Date(item.lastDate).toLocaleDateString() })}`}
                                    </span>
                                </div>
                            ))}
                        </div>
                    </CollapsibleSection>
                )}
            </div>

            <div className="mt-4 flex shrink-0 gap-2.5">
                <ProfileStartButton profile={selected} onNavigate={onNavigate} />
            </div>
        </Card>
    );
};
