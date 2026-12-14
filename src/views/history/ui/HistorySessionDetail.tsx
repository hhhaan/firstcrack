import { useRoastSettings } from '@features/active-roast';
import { formatDateTimeShort } from '@shared/lib/format';
import { sessionBatchNumberLabel } from '@shared/lib/sessionRoastTitle';
import type { RoastSessionWithRelations } from '@shared/types/database.types';
import { Badge } from '@shared/ui/Badge';
import { Button } from '@shared/ui/Button';
import { Card } from '@shared/ui/Card';
import { LinkButton } from '@shared/ui/LinkButton';
import { SurfaceButton } from '@shared/ui/SurfaceButton';
import { Check, ChevronLeft, ChevronRight, FileText, Package } from 'lucide-react';
import { type ReactNode, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ChargeWeightEditor, QcMeasurementEditor } from './HistoryQcEditor';
import { HistorySessionChart } from './HistorySessionChart';
import { OutputWeightEditor } from './OutputWeightEditor';
import { RecordSections } from './RecordSections';
import { RecordTextEditor } from './RecordTextEditor';
import { RecordTitleEditor } from './RecordTitleEditor';
import { RoastColorEditor } from './RoastColorEditor';
import { SessionResults } from './SessionResults';
import { SummaryMetaEditor } from './SummaryMetaEditor';

type HistorySessionDetailProps = {
    session: RoastSessionWithRelations;
    onBack: () => void;
    /** Where back goes. Defaults to the history list title. */
    backLabel?: string;
    onSaveAsProfile: (id: string) => void;
    /** This session is the profile's current reference curve. */
    isCurrentReference?: boolean;
    onSetReference?: () => void;
    /** Position in the filtered, sorted list. A missing handler means there is no record that way. */
    nav?: { position: number; total: number; onPrev?: () => void; onNext?: () => void };
};

export const HistorySessionDetail = ({
    session,
    onBack,
    backLabel,
    onSaveAsProfile,
    isCurrentReference = false,
    onSetReference,
    nav,
}: HistorySessionDetailProps): ReactNode => {
    const { t } = useTranslation();
    const [exportContainer, setExportContainer] = useState<HTMLDivElement | null>(null);
    const { totalBatchPrefix, batchTitleDaily } = useRoastSettings();
    const batchNumbers = sessionBatchNumberLabel(session, totalBatchPrefix, batchTitleDaily);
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
                {nav && (
                    <div data-testid="history-detail-nav" className="flex shrink-0 items-center gap-1.5">
                        <span className="mr-1.5 text-xs text-muted">
                            {nav.position} / {nav.total}
                        </span>
                        <SurfaceButton data-testid="history-prev" onClick={nav.onPrev} disabled={!nav.onPrev}>
                            <ChevronLeft size={14} strokeWidth={2} />
                            {t('history.detailNav.prev')}
                        </SurfaceButton>
                        <SurfaceButton data-testid="history-next" onClick={nav.onNext} disabled={!nav.onNext}>
                            {t('history.detailNav.next')}
                            <ChevronRight size={14} strokeWidth={2} />
                        </SurfaceButton>
                    </div>
                )}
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
            {/* Wide: chart, results and record sections on the left, inputs and notes in a side column.
                Narrow: one column in reading order, results right under the chart. */}
            <div className="grid min-w-0 items-start gap-6 @min-[900px]:grid-cols-[minmax(0,1fr)_280px] @min-[900px]:grid-rows-[auto_auto_1fr]">
                {/* The chart keeps the height it had beside the inputs card before the side column spanned rows. */}
                <div className="@container flex min-w-0 flex-col @min-[900px]:min-h-130 [&>section]:flex-1">
                    <HistorySessionChart session={session} exportContainer={exportContainer} />
                </div>
                <div className="min-w-0 @min-[900px]:col-start-1">
                    <SessionResults session={session} />
                </div>
                <div className="grid min-w-0 items-start gap-6 @min-[640px]:grid-cols-2 @min-[900px]:col-start-2 @min-[900px]:row-span-3 @min-[900px]:row-start-1 @min-[900px]:grid-cols-1">
                    <Card as="section" className="min-w-0 bg-surface-warm">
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
                    <Card as="section" className="min-w-0">
                        <h2 className="m-0 mb-3 flex items-center gap-2 text-[13px] font-semibold text-primary">
                            <FileText size={15} strokeWidth={2} className="text-muted" />
                            {t('history.expanded.notes')}
                        </h2>
                        <RecordTextEditor key={session.id} session={session} />
                    </Card>
                </div>
                <div className="@container min-w-0 @min-[900px]:col-start-1">
                    <RecordSections key={session.id} session={session} />
                </div>
            </div>
        </article>
    );
};
