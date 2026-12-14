import { formatTemp, useRoastSettings } from '@features/active-roast';
import { formatDateTimeShort, formatDuration } from '@shared/lib/format';
import { sessionRoastMetrics } from '@shared/lib/roast-delta';
import { sessionBatchNumberLabel } from '@shared/lib/sessionRoastTitle';
import type { RoastSessionWithRelations } from '@shared/types/database.types';
import { Badge } from '@shared/ui/Badge';
import { Button } from '@shared/ui/Button';
import { Card } from '@shared/ui/Card';
import { LinkButton } from '@shared/ui/LinkButton';
import { Check, ChevronLeft, FileText, Package } from 'lucide-react';
import { type ReactNode, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ChargeWeightEditor, QcMeasurementEditor } from './HistoryQcEditor';
import { HistorySessionChart } from './HistorySessionChart';
import { OutputWeightEditor } from './OutputWeightEditor';
import { RecordSections } from './RecordSections';
import { RecordTextEditor } from './RecordTextEditor';
import { RecordTitleEditor } from './RecordTitleEditor';
import { RoastColorEditor } from './RoastColorEditor';
import { SessionScorecard } from './SessionScorecard';
import { SummaryMetaEditor } from './SummaryMetaEditor';

const detailTitleCls = 'm-0 text-[11px] font-medium tracking-[0.3px] text-muted';

type HistorySessionDetailProps = {
    session: RoastSessionWithRelations;
    onBack: () => void;
    /** Where back goes. Defaults to the history list title. */
    backLabel?: string;
    onSaveAsProfile: (id: string) => void;
    /** This session is the profile's current reference curve. */
    isCurrentReference?: boolean;
    onSetReference?: () => void;
};

export const HistorySessionDetail = ({
    session,
    onBack,
    backLabel,
    onSaveAsProfile,
    isCurrentReference = false,
    onSetReference,
}: HistorySessionDetailProps): ReactNode => {
    const { t } = useTranslation();
    const [exportContainer, setExportContainer] = useState<HTMLDivElement | null>(null);
    const { temperatureUnit, totalBatchPrefix, batchTitleDaily } = useRoastSettings();
    const batchNumbers = sessionBatchNumberLabel(session, totalBatchPrefix, batchTitleDaily);
    const metrics = sessionRoastMetrics(session);
    const results = [
        { label: 'history.table.duration', value: formatDuration(metrics.roastDurationSec) },
        { label: 'history.table.dropTemp', value: formatTemp(session.drop_temp_celsius, temperatureUnit) },
        { label: 'history.scorecard.devTime', value: formatDuration(metrics.devTimeSec) },
        { label: 'history.scorecard.devPct', value: metrics.dtrPct == null ? '—' : `${metrics.dtrPct.toFixed(1)}%` },
    ];
    return (
        <article data-testid="history-detail" className="@container min-w-0">
            <LinkButton
                data-testid="history-back"
                onClick={onBack}
                title={backLabel}
                size="sm"
                className="mb-3 max-w-full"
            >
                <ChevronLeft size={14} strokeWidth={2} className="shrink-0" />
                <span className="truncate">{backLabel ?? t('history.title')}</span>
            </LinkButton>
            <header className="mb-4 flex flex-wrap items-start justify-between gap-x-5 gap-y-3">
                <div className="min-w-0 flex-[1_1_20rem]">
                    <RecordTitleEditor key={session.id} session={session} />
                    <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted">
                        <span>{formatDateTimeShort(session.roasted_at)}</span>
                        {session.import_source === 'cropster' && (
                            <Badge tone="neutral" data-testid="history-import-source">
                                {t('history.cropster.source', { id: session.import_external_id })}
                            </Badge>
                        )}
                        {session.beans?.origin && (
                            <span className="text-xs text-secondary">{session.beans.origin}</span>
                        )}
                        {session.roast_level && <Badge tone="neutral">{session.roast_level}</Badge>}
                        {batchNumbers && (
                            <span
                                data-testid="history-batch-numbers"
                                className="font-mono"
                                title={t('history.batchNumbers.label')}
                            >
                                {batchNumbers}
                            </span>
                        )}
                    </div>
                </div>
                <div className="flex min-w-0 max-w-full flex-wrap items-center gap-2">
                    <div ref={setExportContainer} className="flex min-w-0 max-w-full flex-wrap items-center gap-2" />
                    <Button
                        onClick={() => onSaveAsProfile(session.id)}
                        variant="outline"
                        size="sm"
                        className="max-w-full"
                    >
                        {t('history.saveAsProfile')}
                    </Button>
                    {isCurrentReference ? (
                        <Badge
                            tone="good"
                            data-testid="history-current-reference"
                            icon={<Check size={12} strokeWidth={2} aria-hidden="true" />}
                            className="h-8 px-3 text-xs text-success"
                        >
                            {t('profiles.detail.currentReference')}
                        </Badge>
                    ) : (
                        onSetReference && (
                            <Button
                                data-testid="history-set-reference"
                                onClick={onSetReference}
                                variant="outline"
                                size="sm"
                                className="max-w-full"
                            >
                                {t('profiles.detail.setReference')}
                            </Button>
                        )
                    )}
                </div>
            </header>
            <Card aria-label={t('history.expanded.summary')} as="section" padding="none" className="mb-5">
                <dl className="m-0 grid grid-cols-2 gap-x-6 gap-y-4 px-5 py-3.5 @min-[640px]:grid-cols-4">
                    {results.map(({ label, value }) => (
                        <div key={label} className="min-w-0">
                            <dt className={detailTitleCls}>{t(label)}</dt>
                            <dd className="m-0 mt-1 font-mono text-xl leading-tight tracking-[-0.5px] text-primary">
                                {value}
                            </dd>
                        </div>
                    ))}
                </dl>
            </Card>
            <div className="grid min-w-0 gap-6 @min-[640px]:grid-cols-2 @min-[900px]:grid-cols-[minmax(0,1fr)_280px]">
                {/* One grid so the chart card and the Summary card share a row height at wide widths. */}
                <div className="@container flex min-w-0 flex-col @min-[640px]:col-span-2 @min-[900px]:col-span-1 @min-[900px]:col-start-1 @min-[900px]:row-start-1 [&>section]:flex-1">
                    <HistorySessionChart session={session} exportContainer={exportContainer} />
                </div>
                <div className="min-w-0 @min-[640px]:col-span-2 @min-[900px]:col-span-1 @min-[900px]:col-start-1 @min-[900px]:row-start-2">
                    <SessionScorecard session={session} />
                </div>
                <Card
                    as="section"
                    className="min-w-0 bg-surface-warm @min-[900px]:col-start-2 @min-[900px]:row-start-1"
                >
                    <h2 className="m-0 mb-3 flex items-center gap-2 text-[13px] font-semibold text-primary">
                        <Package size={15} strokeWidth={2} className="text-muted" />
                        {t('history.expanded.summary')}
                    </h2>
                    <SummaryMetaEditor key={session.id} session={session} />
                    <div className="mt-3 space-y-3 border-t border-border-subtle pt-3">
                        <div className="grid grid-cols-2 gap-2">
                            <ChargeWeightEditor key={session.id} session={session} />
                            <OutputWeightEditor key={session.id} session={session} />
                        </div>
                        <RoastColorEditor key={`color-${session.id}`} session={session} />
                        <QcMeasurementEditor key={`qc-${session.id}`} session={session} />
                    </div>
                </Card>
                <Card as="section" className="min-w-0 self-start @min-[900px]:col-start-2 @min-[900px]:row-start-2">
                    <h2 className="m-0 mb-3 flex items-center gap-2 text-[13px] font-semibold text-primary">
                        <FileText size={15} strokeWidth={2} className="text-muted" />
                        {t('history.expanded.notes')}
                    </h2>
                    <RecordTextEditor key={session.id} session={session} />
                </Card>
            </div>
            <div className="@container mt-6 min-w-0">
                <RecordSections key={session.id} session={session} />
            </div>
        </article>
    );
};
