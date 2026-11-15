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
import { parseStoredRoastEvents, storedEventsToLogEntries } from '@features/active-roast/lib/serialize-roast-events';
import { RoastLog } from '@features/active-roast/ui/RoastLog';
import { useCsvFileExport } from '@features/export-csv';
import { profileHeaterBounds, withEditedHeaterLog } from '@features/machine-control/lib/heater-events';
import { generateProfileCurve } from '@shared/data/roast-profiles';
import { formatElapsed } from '@shared/lib/format';
import { logger } from '@shared/lib/logger';
import { curveThroughDrop } from '@shared/lib/roast-curve';
import type { TsvPoint } from '@shared/lib/tsv';
import type { View } from '@shared/types/view';
import { Badge } from '@shared/ui/Badge';
import { Popover, PopoverContent, PopoverTrigger } from '@shared/ui/popover/Popover';
import { Copy, Download, MoreHorizontal, Pencil, Trash2 } from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
    profileExportBasename,
    profileExtraSensorColumns,
    profileExtraSensorValue,
    profileToCsv,
} from '../lib/export-profile-csv';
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
    const { data: batches = [], isLoading: batchesLoading } = useProfileReferenceBatches(selected.id);
    const batchPreview = useProfileBatchPreview(selected, previewSessionId, batches, batchesLoading);
    useEffect(() => {
        setPreviewSessionId(selected.source_session_id);
    }, [selected.source_session_id]);
    const { data: beanHistory = [] } = useProfileBeanHistory(selected.id ?? '');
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
    const extraSensorColumns = useMemo(() => profileExtraSensorColumns(selectedRealCurve), [selectedRealCurve]);
    const extraSensorPoints = useMemo(
        () => selectedRealCurve.filter((point) => point.extraReadings?.length),
        [selectedRealCurve],
    );
    const roastLogEntries = useMemo(
        () =>
            storedEventsToLogEntries(
                withEditedHeaterLog(parseStoredRoastEvents(sourceEvents), sourceHeaterEvents, heaterUnit),
                unit,
            ),
        [sourceEvents, sourceHeaterEvents, heaterUnit, unit],
    );

    const handleExport = useCallback(async () => {
        setMoreOpen(false);
        try {
            const curve = selectedHasReal
                ? curveThroughDrop(selectedRealCurve, sourceEvents)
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

    const iconBtnClass =
        'flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-lg border-none bg-surface dark:bg-surface-elevated';
    const menuItemClass =
        'flex w-full cursor-pointer items-center gap-2 rounded-lg border-none bg-transparent px-2.5 py-2 text-left text-[13px] tracking-[0.14px]';

    return (
        <div className="flex h-full min-h-0 min-w-0 flex-col rounded-2xl border border-border bg-main-bg px-8 py-7">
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
                    <button type="button" title={t('profiles.detail.edit')} onClick={onEdit} className={iconBtnClass}>
                        <Pencil size={14} strokeWidth={1.5} color="var(--color-secondary)" />
                    </button>
                    <Popover open={moreOpen} onOpenChange={setMoreOpen}>
                        <PopoverTrigger asChild>
                            <button
                                type="button"
                                title={t('profiles.detail.more')}
                                aria-label={t('profiles.detail.more')}
                                className={iconBtnClass}
                            >
                                <MoreHorizontal size={14} strokeWidth={1.5} color="var(--color-secondary)" />
                            </button>
                        </PopoverTrigger>
                        <PopoverContent className="w-44 p-1.5" align="end" side="bottom">
                            <button
                                type="button"
                                onClick={() => {
                                    setMoreOpen(false);
                                    onDuplicate(selected);
                                }}
                                className={`${menuItemClass} text-primary hover:bg-surface`}
                            >
                                <Copy size={14} strokeWidth={2} />
                                {t('profiles.detail.duplicate')}
                            </button>
                            <button
                                type="button"
                                onClick={() => void handleExport()}
                                className={`${menuItemClass} text-primary hover:bg-surface`}
                            >
                                <Download size={14} strokeWidth={2} />
                                {t('profiles.detail.export')}
                            </button>
                            <button
                                type="button"
                                onClick={() => {
                                    setMoreOpen(false);
                                    onDelete(selected.id);
                                }}
                                className={`${menuItemClass} text-red-600 hover:bg-red-50 dark:text-red-400 dark:hover:bg-red-500/15`}
                            >
                                <Trash2 size={14} strokeWidth={2} />
                                {t('profiles.detail.delete')}
                            </button>
                        </PopoverContent>
                    </Popover>
                </div>
            </div>

            <div className="-mx-1 flex min-h-0 flex-1 flex-col overflow-y-auto px-1 [&>*]:shrink-0">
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

                {extraSensorColumns.length > 0 && (
                    <div className="bg-surface dark:bg-surface-elevated rounded-lg px-4 py-3 mb-5 overflow-x-auto">
                        <p className="text-[11px] font-medium text-muted tracking-[0.5px] uppercase mb-2">
                            {t('profiles.detail.extraSensors')}
                        </p>
                        <table className="w-full border-collapse text-xs">
                            <thead>
                                <tr className="text-left text-muted">
                                    <th className="py-2 pr-4 font-medium">{t('activeRoast.noteEntry.time')}</th>
                                    {extraSensorColumns.map((column) => (
                                        <th key={column.key} className="py-2 pr-4 font-medium whitespace-nowrap">
                                            {column.label}
                                            {column.unit ? ` (${column.unit})` : ''}
                                        </th>
                                    ))}
                                </tr>
                            </thead>
                            <tbody>
                                {extraSensorPoints.map((point) => (
                                    <tr key={point.t} className="border-t border-border-subtle">
                                        <td className="py-2 pr-4 font-mono text-secondary">{formatElapsed(point.t)}</td>
                                        {extraSensorColumns.map((column) => (
                                            <td key={column.key} className="py-2 pr-4 font-mono text-primary">
                                                {profileExtraSensorValue(point, column.key) ?? '—'}
                                            </td>
                                        ))}
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>
                )}

                <ProfileReferenceBatches
                    profileId={selected.id}
                    sourceSessionId={selected.source_session_id}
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
                                    className="flex justify-between items-center text-xs py-1 border-b border-black/4 dark:border-border last:border-0"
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
        </div>
    );
};
