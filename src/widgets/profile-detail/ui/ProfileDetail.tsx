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
import { sessionBatchNumberLabel } from '@shared/lib/sessionRoastTitle';
import type { TsvPoint } from '@shared/lib/tsv';
import { useNavigationStore } from '@shared/store/navigation';
import { Badge } from '@shared/ui/Badge';
import { Card } from '@shared/ui/Card';
import { IconButton } from '@shared/ui/IconButton';
import { LinkButton } from '@shared/ui/LinkButton';
import { MenuItem } from '@shared/ui/popover/MenuItem';
import { Popover, PopoverContent, PopoverTrigger } from '@shared/ui/popover/Popover';
import { savedRoastCurve, savedRoastEvents } from '@widgets/saved-roast-curve';
import { ArrowDown, Copy, Download, MoreHorizontal, Pencil, Trash2 } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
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
}: ProfileDetailProps) => {
    const { t } = useTranslation();
    const [moreOpen, setMoreOpen] = useState(false);
    const [previewSessionId, setPreviewSessionId] = useState(selected.source_session_id);
    const { data: batches = EMPTY_ARRAY, isLoading: batchesLoading } = useProfileReferenceBatches(selected.id);
    const batchPreview = useProfileBatchPreview(selected, previewSessionId, batches, batchesLoading);
    const batchesRef = useRef<HTMLDivElement>(null);
    const chartRef = useRef<HTMLDivElement>(null);
    useEffect(() => {
        setPreviewSessionId(selected.source_session_id);
    }, [selected.source_session_id]);
    const { data: beanHistory = EMPTY_ARRAY } = useProfileBeanHistory(selected.id ?? '');
    const { data: sourceEvents = null } = useSourceSessionEvents(selected.source_session_id);
    const exportFile = useCsvFileExport();
    const { temperatureUnit: unit, totalBatchPrefix, batchTitleDaily } = useRoastSettings();
    const previewBatch = batches.find((batch) => batch.id === previewSessionId);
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
        <Card padding="none" className="flex h-full min-h-0 min-w-0 flex-col">
            <div className="shrink-0 px-5 pt-4 pb-3">
                <div className="flex items-start justify-between gap-3">
                    <h2 className="flex min-w-0 flex-1 items-baseline gap-2 text-2xl font-normal leading-8 text-primary">
                        <span className="min-w-0 line-clamp-2 break-words" title={selected.name}>
                            {selected.name}
                        </span>
                        {batchNumber !== undefined && (
                            <Badge
                                size="sm"
                                className="shrink-0 font-body leading-4"
                                title={t('history.batchNumbers.label')}
                                data-testid="profile-detail-batch-number"
                            >
                                #{batchNumber}
                            </Badge>
                        )}
                    </h2>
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
                <ProfileRoastMeta profile={selected} />
            </div>

            <div className="visible-scrollbar flex min-h-0 flex-1 flex-col overflow-y-auto pl-5 pr-2 [scrollbar-gutter:stable] [&>*]:shrink-0">
                <ProfileRoastSummary profile={selected} />

                <div ref={chartRef} tabIndex={-1} className="outline-none">
                    <ProfileRoastChart
                        key={`${selected.id}:${previewSessionId}`}
                        profile={batchPreview.chartProfile}
                        points={batchPreview.points}
                        events={batchPreview.events}
                        isLoading={batchPreview.isLoading}
                        isError={batchPreview.isError}
                        sessionTitle={batchPreview.batchTitle}
                        batchLabel={
                            previewBatch
                                ? sessionBatchNumberLabel(previewBatch, totalBatchPrefix, batchTitleDaily)
                                : null
                        }
                        isReference={previewSessionId === selected.source_session_id}
                    />
                </div>

                <div ref={batchesRef} tabIndex={-1} className="outline-none">
                    <ProfileReferenceBatches
                        profileId={selected.id}
                        sourceSessionId={selected.source_session_id}
                        profileCreatedAt={selected.created_at}
                        previewSessionId={previewSessionId}
                        onPreviewSession={(sessionId) => {
                            setPreviewSessionId(sessionId);
                            chartRef.current?.scrollIntoView({ block: 'start', behavior: 'smooth' });
                            chartRef.current?.focus({ preventScroll: true });
                        }}
                        onOpenDetail={(sessionId) =>
                            useNavigationStore.getState().openHistoryBatch(sessionId, selected.id)
                        }
                    />
                </div>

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
                                    className="flex justify-between items-center text-xs py-1 border-b border-border last:border-0"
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

            <div className="flex shrink-0 flex-wrap items-center justify-end gap-x-4 gap-y-2 border-t border-border px-5 py-3">
                {batches.length > 0 && (
                    <LinkButton
                        variant="underline"
                        className="mr-auto"
                        onClick={() => {
                            batchesRef.current?.scrollIntoView({ block: 'start', behavior: 'smooth' });
                            batchesRef.current?.focus({ preventScroll: true });
                        }}
                    >
                        {t('profiles.detail.batches')} · {batches.length}
                        <ArrowDown size={13} strokeWidth={1.5} aria-hidden="true" />
                    </LinkButton>
                )}
                <ProfileStartButton profile={selected} />
            </div>
        </Card>
    );
};
