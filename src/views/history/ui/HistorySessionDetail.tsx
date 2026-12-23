import { useRoastSettings } from '@features/active-roast';
import { formatDateTimeShort } from '@shared/lib/format';
import { batchPrefixes, sessionBatchNumberLabel } from '@shared/lib/sessionRoastTitle';
import type { RoastSessionWithRelations } from '@shared/types/database.types';
import { Badge } from '@shared/ui/Badge';
import { Button } from '@shared/ui/Button';
import { LinkButton } from '@shared/ui/LinkButton';
import { Check, ChevronLeft } from 'lucide-react';
import { type ReactNode, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ChargeWeightEditor, QcMeasurementEditor } from './HistoryQcEditor';
import { type HistoryChartGuide, HistorySessionChart } from './HistorySessionChart';
import { OutputWeightEditor } from './OutputWeightEditor';
import { RecordSections } from './RecordSections';
import { RecordTextEditor } from './RecordTextEditor';
import { RecordTitleEditor } from './RecordTitleEditor';
import { RoastColorEditor } from './RoastColorEditor';
import { SessionResults } from './SessionResults';
import { SummaryMetaEditor } from './SummaryMetaEditor';

const panelTitleCls = 'm-0 mb-2 text-[13px] font-semibold text-primary';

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
    const guide = useRef<HistoryChartGuide>(null);
    const { batchTitleDaily } = useRoastSettings();
    const prefixes = batchPrefixes(useRoastSettings());
    const batchNumbers = sessionBatchNumberLabel(session, prefixes, batchTitleDaily);
    return (
        <article data-testid="history-detail" className="@container min-w-0">
            <div className="mb-3 flex items-center justify-between gap-3">
                <LinkButton
                    data-testid="history-back"
                    onClick={onBack}
                    title={backLabel}
                    size="sm"
                    className="min-w-0 max-w-full"
                >
                    <ChevronLeft size={14} strokeWidth={2} className="shrink-0" />
                    <span className="truncate">{backLabel ?? t('history.title')}</span>
                </LinkButton>
            </div>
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
                            <span data-testid="history-batch-numbers" title={t('history.batchNumbers.label')}>
                                {batchNumbers}
                            </span>
                        )}
                        {isCurrentReference && (
                            <Badge
                                tone="good"
                                data-testid="history-current-reference"
                                icon={<Check size={12} strokeWidth={2} aria-hidden="true" />}
                            >
                                {t('profiles.detail.currentReference')}
                            </Badge>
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
                    {!isCurrentReference && onSetReference && (
                        <Button
                            data-testid="history-set-reference"
                            onClick={onSetReference}
                            variant="outline"
                            size="sm"
                            className="max-w-full"
                        >
                            {t('profiles.detail.setReference')}
                        </Button>
                    )}
                </div>
            </header>
            {/* ≥1100px: curve | record table | side panel, side by side.
                900–1100px: curve with the record table under it | side panel.
                Narrow: one column. The record table is one element placed by grid, never rendered twice. */}
            <div className="grid min-w-0 items-start gap-5 @min-[900px]:grid-cols-[minmax(0,1fr)_300px] @min-[900px]:gap-0 @min-[1100px]:grid-cols-[minmax(0,1fr)_17rem_300px]">
                {/* Stretches to the row (the side panel's height) and the chart takes what is left,
                    so the curve ends level with the panel instead of leaving a blank band under it. */}
                <div className="flex min-w-0 flex-col gap-4 @min-[900px]:col-start-1 @min-[900px]:row-start-1 @min-[900px]:self-stretch @min-[900px]:pr-5">
                    <SessionResults session={session} />
                    <div className="@container flex min-h-0 min-w-0 flex-1 flex-col [&>section]:flex-1">
                        <HistorySessionChart session={session} exportContainer={exportContainer} guideRef={guide} />
                    </div>
                </div>
                <div
                    data-testid="history-timeline-column"
                    className="min-w-0 @min-[900px]:col-start-1 @min-[900px]:row-start-2 @min-[900px]:pt-4 @min-[900px]:pr-5 @min-[1100px]:relative @min-[1100px]:col-start-2 @min-[1100px]:row-start-1 @min-[1100px]:self-stretch @min-[1100px]:border-l @min-[1100px]:border-border-subtle @min-[1100px]:p-0"
                >
                    {/* Out of flow when it is a column: the row keeps the chart's height and a long list scrolls inside it. */}
                    <div className="h-full @min-[1100px]:absolute @min-[1100px]:inset-0 @min-[1100px]:px-5">
                        <RecordSections
                            key={session.id}
                            session={session}
                            onHoverTime={(timeSec) => guide.current?.show(timeSec)}
                        />
                    </div>
                </div>
                <aside
                    data-testid="history-side-panel"
                    className="grid min-w-0 content-start gap-4 border-t border-border-subtle pt-4 @min-[900px]:col-start-2 @min-[900px]:row-span-2 @min-[900px]:row-start-1 @min-[900px]:self-stretch @min-[900px]:border-t-0 @min-[900px]:border-l @min-[900px]:pt-0 @min-[900px]:pl-5 @min-[1100px]:col-start-3 @min-[1100px]:row-span-1"
                >
                    {/* The editor titles its own two parts (batch memo, timed notes). */}
                    <section className="min-w-0" aria-label={t('history.expanded.notes')}>
                        <RecordTextEditor key={session.id} session={session} />
                    </section>
                    <section className="min-w-0 border-t border-border-subtle pt-4">
                        <h2 className={panelTitleCls}>{t('history.expanded.summary')}</h2>
                        <div className="grid gap-1.5">
                            <SummaryMetaEditor key={session.id} session={session} />
                            <ChargeWeightEditor key={session.id} session={session} />
                            <OutputWeightEditor key={session.id} session={session} />
                            <RoastColorEditor key={`color-${session.id}`} session={session} />
                        </div>
                    </section>
                    <section className="min-w-0 border-t border-border-subtle pt-4">
                        <h2 className={panelTitleCls}>{t('history.expanded.measurements')}</h2>
                        <QcMeasurementEditor key={`qc-${session.id}`} session={session} />
                    </section>
                </aside>
            </div>
        </article>
    );
};
