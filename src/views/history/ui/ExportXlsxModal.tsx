import type { RoastSessionFilterMeta } from '@entities/roast';
import { normalizeYMRange, ymInRange } from '@shared/lib/sessionFilter';
import { Button } from '@shared/ui/Button';
import { modalFooterChrome } from '@shared/ui/form-styles';
import { ModalHeader } from '@shared/ui/modal-shell/ModalHeader';
import { ModalShell } from '@shared/ui/modal-shell/ModalShell';
import { modalPanel } from '@shared/ui/modal-shell/modalPanel';
import { DATE_PRESETS, type DatePreset, getPresetYMRange, YearMonthRangeFields } from '@widgets/date-range-filter';
import { Download } from 'lucide-react';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';

export type ExportDateRange = { fromYM: string; toYM: string };

interface ExportXlsxModalProps {
    open: boolean;
    onClose: () => void;
    monthOptions: string[];
    sessionsMeta: RoastSessionFilterMeta[];
    onConfirm: (range: ExportDateRange) => void;
}

const resolveRange = (preset: DatePreset, fromYM: string, toYM: string): ExportDateRange => {
    if (preset === 'all') return { fromYM: '', toYM: '' };
    if (preset === 'custom') return normalizeYMRange(fromYM, toYM);
    const range = getPresetYMRange(preset);
    return { fromYM: range?.fromYM ?? '', toYM: range?.toYM ?? '' };
};

/**
 * The body mounts on open, so every open starts from the full range. It also starts over when the
 * first or last available month changes, because the custom range is seeded from them.
 */
export const ExportXlsxModal = ({ open, ...props }: ExportXlsxModalProps) =>
    open ? (
        <ExportXlsxModalBody
            key={`${props.monthOptions[0]}:${props.monthOptions[props.monthOptions.length - 1]}`}
            {...props}
        />
    ) : null;

const ExportXlsxModalBody = ({
    onClose,
    monthOptions,
    sessionsMeta,
    onConfirm,
}: Omit<ExportXlsxModalProps, 'open'>) => {
    const { t } = useTranslation();

    const initFrom = monthOptions[0] ?? '';
    const initTo = monthOptions[monthOptions.length - 1] ?? '';

    const [preset, setPreset] = useState<DatePreset>('all');
    const [fromYM, setFromYM] = useState(initFrom);
    const [toYM, setToYM] = useState(initTo);

    const range = useMemo(() => resolveRange(preset, fromYM, toYM), [preset, fromYM, toYM]);

    const exportCount = useMemo(
        () => sessionsMeta.filter((s) => ymInRange(s.roasted_at, range.fromYM, range.toYM)).length,
        [sessionsMeta, range.fromYM, range.toYM],
    );

    const customIncomplete = preset === 'custom' && (!fromYM || !toYM);
    const canExport = !customIncomplete && exportCount > 0;

    const handlePreset = (p: DatePreset) => {
        setPreset(p);
        if (p === 'custom') {
            setFromYM((prev) => prev || initFrom);
            setToYM((prev) => prev || initTo);
        }
    };

    const handleConfirm = () => {
        if (!canExport) return;
        onConfirm(range);
    };

    return (
        <ModalShell
            onClose={onClose}
            labelledBy="export-xlsx-modal-title"
            overlayClassName="z-[10000]"
            contentClassName={modalPanel.formSm}
            data-testid="export-xlsx-modal"
        >
            <div className="flex flex-1 flex-col overflow-hidden">
                <div className="px-7 pt-6 pb-2">
                    <ModalHeader
                        title={t('history.exportModal.title')}
                        titleId="export-xlsx-modal-title"
                        onClose={onClose}
                        closeLabel={t('history.exportCancelLabel')}
                        titleClassName="font-(--font-display) text-xl text-primary tracking-[-0.02em] m-0"
                    />
                </div>

                <div className="flex flex-1 flex-col overflow-y-auto px-7 pb-2">
                    <p className="mb-5 text-sm leading-[1.6] text-secondary">{t('history.exportModal.description')}</p>

                    <div
                        className="mb-4 flex flex-col gap-0.5"
                        role="listbox"
                        aria-label={t('history.datePresets.period')}
                    >
                        {DATE_PRESETS.map((p) => (
                            <button
                                type="button"
                                key={p.value}
                                role="option"
                                aria-selected={preset === p.value}
                                onClick={() => handlePreset(p.value)}
                                className={`w-full cursor-pointer rounded-md border-none bg-transparent px-2.5 py-1.5 text-left text-[13px] tracking-[0.14px] transition hover:bg-surface ${
                                    preset === p.value
                                        ? 'bg-surface-warm-solid font-semibold text-primary'
                                        : 'text-secondary'
                                }`}
                            >
                                {t(`history.datePresets.${p.value}`)}
                            </button>
                        ))}
                    </div>

                    {preset === 'custom' && (
                        <div className="mb-4 flex flex-col gap-3 border-t border-border-subtle pt-4">
                            <YearMonthRangeFields
                                fromYM={fromYM}
                                toYM={toYM}
                                monthOptions={monthOptions}
                                onFromYM={setFromYM}
                                onToYM={setToYM}
                            />
                        </div>
                    )}

                    <p className="mb-4 text-[13px] tracking-[0.14px] text-muted">
                        {exportCount === 0
                            ? t('history.exportNoSessions')
                            : t('history.exportModal.count', { count: exportCount })}
                    </p>
                </div>

                <div className={`${modalFooterChrome} flex gap-2.5 px-7`}>
                    <Button onClick={onClose} variant="secondary" className="flex-1">
                        {t('history.exportCancelLabel')}
                    </Button>
                    <Button disabled={!canExport} onClick={handleConfirm} className="flex-1">
                        <Download size={14} strokeWidth={2} />
                        {t('history.exportOkLabel')}
                    </Button>
                </div>
            </div>
        </ModalShell>
    );
};
