import { FormSelect } from '@shared/ui/FormSelect';
import { filledInputCls, formErrorCls, sectionLabelCls } from '@shared/ui/form-styles';
import { ModalShell } from '@shared/ui/modal-shell/ModalShell';
import { modalPanel } from '@shared/ui/modal-shell/modalPanel';
import { X } from 'lucide-react';
import { useEffect, useEffectEvent, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
    BT_DECIMALS,
    formatEditTime,
    HEAT_DECIMALS,
    type HeaterBounds,
    type HeaterDraftIssue,
    heaterFitsBounds,
    isDecimalDraft,
    issueForHeaterEvents,
    parseFiniteNumber,
    type ReplayPlanSource,
    toDisplayBt,
    validateHeaterDraft,
} from '../lib/heater-events';
import { eventTrigger, isHeaterReplayEvent, MAX_EVENTS, type ReplayEvent, type ReplayPoint } from '../lib/replay';
import { type DraftRow, HeaterEventsTable } from './HeaterEventsTable';
import { HeatStepChart } from './HeatStepChart';

/** Saved records, profiles, and batches share add, edit, and delete. History never sends a machine command. */
export type HeaterEventsEditorMode = 'profile' | 'batch' | 'history';

type Props = {
    mode: HeaterEventsEditorMode;
    events: ReplayEvent[];
    tpTime: number;
    btPoints: ReplayPoint[];
    chargeBtC?: number | null;
    source: ReplayPlanSource | null;
    unit: 'C' | 'F';
    heaterMin?: number;
    heaterMax?: number;
    heaterUnit?: string;
    heaterStep?: number;
    dischargeOpenSupported?: boolean;
    /** ACK된 앞쪽 행. 실행 중에는 값을 바꿔도 다시 보내지 않는다. */
    lockedCount?: number;
    boundsNote?: string;
    /** Maps an onApply rejection to a message; default is the generic save failure. */
    saveErrorMessage?: (error: unknown) => string | null;
    onClose: () => void;
    onApply: (events: ReplayEvent[] | null) => void | Promise<void>;
};

const toDraft = (events: ReplayEvent[], tpTime: number, unit: 'C' | 'F'): DraftRow[] =>
    events.map((e, i) => ({
        key: e.id ?? `${i}-${e.t}-${e.heater}-${e.trigger ?? ''}`,
        t: formatEditTime(e.t),
        bt: String(Math.round(toDisplayBt(e.bt, unit) * 10) / 10),
        heater: isHeaterReplayEvent(e) ? String(e.heater) : '',
        kind: e.kind,
        trigger: eventTrigger(e, tpTime),
        referenceT: e.t,
        referenceBt: e.bt,
    }));

const draftInputs = (rows: DraftRow[]) => rows.map((row) => ({ ...row, id: row.key }));

const invalidField = (issue: HeaterDraftIssue): 'time' | 'bt' | 'heat' | null => {
    if (issue.code === 'time') return 'time';
    if (issue.code === 'bt') return 'bt';
    if (issue.code === 'heat-empty' || issue.code === 'heat-range' || issue.code === 'heat-step') return 'heat';
    return null;
};

export const HeaterEventsEditor = ({
    mode,
    events,
    tpTime,
    btPoints,
    chargeBtC,
    source,
    unit,
    heaterMin,
    heaterMax,
    heaterUnit = '%',
    heaterStep,
    dischargeOpenSupported = false,
    lockedCount = 0,
    boundsNote,
    saveErrorMessage,
    onClose,
    onApply,
}: Props) => {
    const heaterBounds: HeaterBounds = useMemo(
        () => ({
            min: heaterMin ?? 0,
            max: heaterMax ?? 100,
            ...(heaterStep != null && heaterStep > 0 ? { step: heaterStep } : {}),
        }),
        [heaterMin, heaterMax, heaterStep],
    );
    const { t } = useTranslation();
    const [rows, setRows] = useState<DraftRow[]>(() => toDraft(events, tpTime, unit));
    const [error, setError] = useState<string | null>(null);
    const [invalidCell, setInvalidCell] = useState<{ row: number; field: 'time' | 'bt' | 'heat' } | null>(null);
    const [ruleBt, setRuleBt] = useState(() => String(toDisplayBt(192, unit)));
    const [ruleHeater, setRuleHeater] = useState('50');
    const [ruleAction, setRuleAction] = useState<'heater' | 'fill_open' | 'discharge_open'>('heater');
    const [selected, setSelected] = useState(0);
    const [busy, setBusy] = useState(false);
    const inFlight = useRef(false);

    const onEscape = useEffectEvent(() => {
        if (!busy) onClose();
    });
    useEffect(() => {
        const onKey = (e: KeyboardEvent) => {
            if (e.key !== 'Escape') return;
            e.stopImmediatePropagation();
            onEscape();
        };
        window.addEventListener('keydown', onKey, true);
        return () => window.removeEventListener('keydown', onKey, true);
    }, []);

    const parsed = useMemo(() => {
        const draft = validateHeaterDraft(draftInputs(rows), unit, heaterBounds);
        return draft.ok ? draft.events : [];
    }, [rows, unit, heaterBounds]);

    const clearError = () => {
        setError(null);
        setInvalidCell(null);
    };

    const issueText = (issue: HeaterDraftIssue): string => {
        if (issue.code === 'time') return t('heaterEventsEditor.timeInvalid', { row: issue.row });
        if (issue.code === 'bt') return t('heaterEventsEditor.btInvalid', { row: issue.row });
        if (issue.code === 'discharge') return t('heaterEventsEditor.dischargeInvalid');
        if (issue.code === 'fill') return t('heaterEventsEditor.fillInvalid');
        if (issue.code === 'heat-empty') return t('heaterEventsEditor.heatEmpty', { row: issue.row });
        if (issue.code === 'heat-range') {
            return t('heaterEventsEditor.heatRange', {
                row: issue.row,
                min: heaterBounds.min,
                max: heaterBounds.max,
                unit: heaterUnit,
            });
        }
        if (issue.code === 'heat-step') {
            return t('heaterEventsEditor.heatStep', { row: issue.row, step: heaterBounds.step, unit: heaterUnit });
        }
        return t('heaterEventsEditor.tooMany');
    };

    const showIssue = (issue: HeaterDraftIssue) => {
        const field = invalidField(issue);
        setInvalidCell(field && 'row' in issue ? { row: issue.row, field } : null);
        setError(issueText(issue));
    };

    const update = (key: string, patch: Partial<DraftRow>) => {
        setRows((prev) => prev.map((row) => (row.key === key ? { ...row, ...patch } : row)));
        clearError();
    };

    const addBtRule = () => {
        const bt = parseFiniteNumber(ruleBt);
        const heater = parseFiniteNumber(ruleHeater);
        if (bt == null) {
            setInvalidCell(null);
            setError(t('heaterEventsEditor.ruleBt'));
            return;
        }
        if (ruleAction !== 'heater' && dischargeOpenSupported) {
            if (rows.some((row) => row.kind === ruleAction) || (ruleAction === 'fill_open' && lockedCount > 0)) return;
            const referenceT = ruleAction === 'fill_open' ? 0 : (parsed[parsed.length - 1]?.t ?? 0);
            const row: DraftRow = {
                key: `${ruleAction}-${Date.now()}`,
                kind: ruleAction,
                t: formatEditTime(referenceT),
                referenceT,
                bt: String(bt),
                heater: '',
                trigger: 'bt',
            };
            setSelected(ruleAction === 'fill_open' ? 0 : rows.length);
            setRows((prev) => (ruleAction === 'fill_open' ? [row, ...prev] : [...prev, row]));
            clearError();
            return;
        }
        if (heater == null) {
            setInvalidCell(null);
            setError(t('heaterEventsEditor.ruleHeatEmpty'));
            return;
        }
        if (heater < heaterBounds.min || heater > heaterBounds.max) {
            setInvalidCell(null);
            setError(
                t('heaterEventsEditor.ruleHeatRange', {
                    min: heaterBounds.min,
                    max: heaterBounds.max,
                    unit: heaterUnit,
                }),
            );
            return;
        }
        if (!heaterFitsBounds(heater, heaterBounds)) {
            setInvalidCell(null);
            setError(t('heaterEventsEditor.ruleHeatStep', { step: heaterBounds.step, unit: heaterUnit }));
            return;
        }
        setSelected(rows.length);
        setRows((prev) => [
            ...prev,
            {
                key: `bt-${Date.now()}`,
                t: formatEditTime(parsed[parsed.length - 1]?.t ?? 0),
                referenceT: parsed[parsed.length - 1]?.t ?? 0,
                bt: String(bt),
                heater: String(heater),
                trigger: 'bt',
            },
        ]);
        clearError();
    };

    const handleApply = async (next: ReplayEvent[] | null) => {
        if (next && next.length > 0) {
            const issue = issueForHeaterEvents(next, heaterBounds);
            if (issue) {
                showIssue(issue);
                return;
            }
        }
        // State lags a same-tick double click; the ref blocks the second write.
        if (inFlight.current) return;
        inFlight.current = true;
        clearError();
        setBusy(true);
        try {
            await onApply(next && next.length > 0 ? next : null);
        } catch (err) {
            setError(saveErrorMessage?.(err) ?? t('heaterEventsEditor.saveFailed'));
        } finally {
            inFlight.current = false;
            setBusy(false);
        }
    };

    const submit = () => {
        const draft = validateHeaterDraft(draftInputs(rows), unit, heaterBounds);
        if (!draft.ok) {
            showIssue(draft.issue);
            return;
        }
        void handleApply(draft.events);
    };

    const sourceLabel =
        mode === 'profile' || source === 'profile'
            ? t('heaterEventsEditor.sourceProfile')
            : source === 'batch'
              ? t('heaterEventsEditor.sourceBatch')
              : source === 'session'
                ? t('heaterEventsEditor.sourceSession')
                : t('heaterEventsEditor.sourceTsv');
    const canRevert = mode !== 'profile' && source != null && source !== 'tsv';
    const hasDischarge = rows.some((row) => row.kind === 'discharge_open');
    const hasFill = rows.some((row) => row.kind === 'fill_open');
    const doorRule = ruleAction !== 'heater' && dischargeOpenSupported;
    const fillRule = ruleAction === 'fill_open' && dischargeOpenSupported;

    return (
        <ModalShell
            onClose={() => {
                if (!busy) onClose();
            }}
            dismissable={false}
            labelledBy="heater-events-editor-title"
            contentClassName={`${modalPanel.compare} relative !h-[min(760px,calc(100dvh-48px))]`}
            // 집중 모드 차트는 z-9999. 포털이 그보다 낮으면 편집창이 차트 뒤에 남는다.
            overlayClassName="!z-[10000]"
            data-testid="heater-events-editor"
        >
            <div className="flex min-h-0 flex-1 flex-col">
                <button
                    type="button"
                    onClick={() => {
                        if (!busy) onClose();
                    }}
                    aria-label={t('common.close')}
                    className="absolute top-3 end-3 z-10 flex h-9 w-9 cursor-pointer items-center justify-center rounded-xl border-none bg-transparent text-muted transition-colors hover:bg-surface hover:text-primary dark:hover:bg-surface-elevated"
                >
                    <X size={18} strokeWidth={2.3} />
                </button>
                <div className="shrink-0 px-7 pt-6 pb-4 pe-14">
                    <h2
                        id="heater-events-editor-title"
                        className="m-0 text-[22px] font-normal leading-[1.1] tracking-[-0.4px] text-primary"
                    >
                        {t('heaterEventsEditor.title')}
                    </h2>
                    <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 text-[13px] text-muted">
                        <span>
                            {mode === 'batch'
                                ? t('heaterEventsEditor.subtitleBatch')
                                : mode === 'history'
                                  ? t('heaterEventsEditor.subtitleHistory')
                                  : t('heaterEventsEditor.subtitleProfile')}
                        </span>
                        <span className="rounded bg-surface px-2 py-0.5 text-[11px] font-semibold text-secondary dark:bg-[#262B31]">
                            {sourceLabel}
                        </span>
                        {boundsNote && <span className="text-xs">{boundsNote}</span>}
                        {canRevert && (
                            <button
                                type="button"
                                className="cursor-pointer border-none bg-transparent p-0 text-xs font-medium text-red-600"
                                disabled={busy}
                                onClick={() => void handleApply(null)}
                            >
                                {t('heaterEventsEditor.revert')}
                            </button>
                        )}
                    </div>
                </div>
                <div className="grid min-h-0 flex-1 grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)] gap-x-10 overflow-hidden px-7 pb-6">
                    <section className="flex min-h-0 min-w-0 flex-col overflow-y-auto">
                        <fieldset
                            disabled={busy}
                            aria-labelledby="heater-events-rule-title"
                            className="m-0 mb-5 min-w-0 shrink-0 border-0 p-0"
                        >
                            <h3 id="heater-events-rule-title" className={`${sectionLabelCls} m-0`}>
                                {t('heaterEventsEditor.ruleTitle')}
                            </h3>
                            {!fillRule && (
                                <p className="mt-0 mb-2 text-[11px] leading-snug text-muted">
                                    {t('heaterEventsEditor.ruleHint')}
                                </p>
                            )}
                            {dischargeOpenSupported && (
                                <label className={`${sectionLabelCls} mb-3 block`}>
                                    {t('heaterEventsEditor.action')}
                                    <FormSelect
                                        aria-label={t('heaterEventsEditor.action')}
                                        className={`${filledInputCls} mt-1 h-9 px-3 py-1.5 shadow-none hover:border-transparent`}
                                        value={ruleAction}
                                        onChange={(event) => {
                                            if (event.target.value === 'fill_open') {
                                                const charge =
                                                    chargeBtC != null && Number.isFinite(chargeBtC) ? chargeBtC : 192;
                                                setRuleBt(String(Math.round(toDisplayBt(charge, unit) * 10) / 10));
                                            }
                                            setRuleAction(
                                                event.target.value === 'discharge_open' ||
                                                    event.target.value === 'fill_open'
                                                    ? event.target.value
                                                    : 'heater',
                                            );
                                        }}
                                    >
                                        <option value="heater">{t('heaterEventsEditor.heat')}</option>
                                        <option value="fill_open" disabled={hasFill || lockedCount > 0}>
                                            {t('heaterEventsEditor.fillOpen')}
                                        </option>
                                        <option
                                            value="discharge_open"
                                            disabled={
                                                ruleAction !== 'discharge_open' &&
                                                rows.some((row) => row.kind === 'discharge_open')
                                            }
                                        >
                                            {t('heaterEventsEditor.dischargeOpen')}
                                        </option>
                                    </FormSelect>
                                </label>
                            )}
                            {dischargeOpenSupported && (fillRule || hasFill) && (
                                <p className="mt-0 mb-3 text-xs text-muted">{t('heaterEventsEditor.fillHint')}</p>
                            )}
                            {dischargeOpenSupported &&
                                (ruleAction === 'discharge_open' ||
                                    rows.some((row) => row.kind === 'discharge_open')) && (
                                    <p className="mt-0 mb-3 text-xs text-muted">
                                        {t('heaterEventsEditor.dischargeHint')}
                                    </p>
                                )}
                            <div
                                className={`grid items-end gap-2 ${doorRule ? 'grid-cols-[minmax(0,1fr)_auto]' : 'grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto]'}`}
                            >
                                <label className="min-w-0 text-[11px] font-semibold text-muted">
                                    {t(fillRule ? 'heaterEventsEditor.ruleWhenFill' : 'heaterEventsEditor.ruleWhen')} (°
                                    {unit})
                                    <input
                                        value={ruleBt}
                                        onChange={(e) => {
                                            if (isDecimalDraft(e.target.value, BT_DECIMALS)) setRuleBt(e.target.value);
                                        }}
                                        className={`${filledInputCls} mt-1`}
                                        inputMode="decimal"
                                        aria-label={t('heaterEventsEditor.bt')}
                                    />
                                </label>
                                {!doorRule && (
                                    <label className="min-w-0 text-[11px] font-semibold text-muted">
                                        {t('heaterEventsEditor.ruleThen')} ({heaterUnit})
                                        <input
                                            value={ruleHeater}
                                            onChange={(e) => {
                                                if (isDecimalDraft(e.target.value, HEAT_DECIMALS, heaterBounds.min < 0))
                                                    setRuleHeater(e.target.value);
                                            }}
                                            className={`${filledInputCls} mt-1`}
                                            inputMode="decimal"
                                            aria-label={t('heaterEventsEditor.heat')}
                                        />
                                    </label>
                                )}
                                <button
                                    type="button"
                                    disabled={
                                        rows.length >= MAX_EVENTS ||
                                        (fillRule ? hasFill || lockedCount > 0 : hasDischarge)
                                    }
                                    onClick={addBtRule}
                                    className="min-h-9 cursor-pointer rounded-lg border-none bg-surface px-4 py-2 text-[13px] font-medium whitespace-nowrap text-secondary hover:text-primary disabled:cursor-not-allowed disabled:opacity-50 dark:border dark:border-border dark:bg-[#262B31]"
                                >
                                    {t('heaterEventsEditor.ruleAdd')}
                                </button>
                            </div>
                            {hasDischarge && !fillRule && (
                                <p className="mt-2 mb-0 text-xs text-muted">
                                    {t('heaterEventsEditor.dischargeInvalid')}
                                </p>
                            )}
                        </fieldset>
                        <HeaterEventsTable
                            unit={unit}
                            heaterUnit={heaterUnit}
                            busy={busy}
                            rows={rows}
                            selected={selected}
                            lockedCount={lockedCount}
                            invalidCell={invalidCell}
                            allowNegativeHeat={heaterBounds.min < 0}
                            onSelect={setSelected}
                            onUpdate={update}
                            onDelete={(key) => setRows((prev) => prev.filter((row) => row.key !== key))}
                        />
                    </section>
                    <section className="flex min-h-0 min-w-0 flex-col gap-3 overflow-y-auto">
                        <h3 className={`${sectionLabelCls} m-0`}>{t('heaterEventsEditor.chartTitle')}</h3>
                        <div className="h-[240px] shrink-0 rounded-lg bg-surface p-2 dark:bg-[#262B31]">
                            <HeatStepChart
                                events={parsed}
                                tpTime={tpTime}
                                btPoints={btPoints}
                                unit={unit}
                                heaterUnit={heaterUnit}
                                heaterMax={heaterBounds.max}
                                selected={selected}
                                onSelect={setSelected}
                            />
                        </div>
                        <p className="m-0 text-[11px] leading-snug text-muted">{t('heaterEventsEditor.chartHint')}</p>
                        {rows[selected] && (
                            <div className="w-fit rounded bg-surface px-3 py-2 font-inconsolata text-[13px] text-secondary dark:bg-[#262B31]">
                                <span className="font-semibold text-primary">
                                    #{String(selected + 1).padStart(2, '0')}
                                </span>
                                {' · '}
                                {rows[selected].trigger === 'time'
                                    ? `${t('heaterEventsEditor.conditionTime')} ${rows[selected].t}`
                                    : `${t(rows[selected].kind === 'fill_open' ? 'heaterEventsEditor.conditionBtBeforeCharge' : 'heaterEventsEditor.conditionBt')} ${rows[selected].bt}°${unit}`}
                                {' · '}
                                {rows[selected].kind === 'fill_open'
                                    ? t('heaterEventsEditor.fillOpen')
                                    : rows[selected].kind === 'discharge_open'
                                      ? t('heaterEventsEditor.dischargeOpen')
                                      : `${t('heaterEventsEditor.heat')} ${rows[selected].heater}${heaterUnit}`}
                            </div>
                        )}
                    </section>
                </div>
                {error && (
                    <p role="alert" className={`${formErrorCls} shrink-0 px-7 pb-3`}>
                        {error}
                    </p>
                )}
                <div className="flex shrink-0 justify-end gap-2 border-t border-black/5 bg-main-bg px-7 py-4 dark:border-border">
                    <button
                        type="button"
                        onClick={onClose}
                        disabled={busy}
                        className="min-w-24 cursor-pointer rounded-lg border-none bg-surface px-4 py-2.5 text-sm font-medium tracking-[0.14px] text-secondary disabled:opacity-50 dark:border dark:border-border dark:bg-[#262B31]"
                    >
                        {t('heaterEventsEditor.cancel')}
                    </button>
                    <button
                        type="button"
                        onClick={submit}
                        disabled={busy}
                        className="min-w-32 cursor-pointer rounded-lg border-none bg-action px-6 py-2.5 text-sm font-medium tracking-[0.14px] text-on-action disabled:opacity-50 dark:[&&]:!text-on-action"
                    >
                        {busy
                            ? t('heaterEventsEditor.saving')
                            : mode === 'batch'
                              ? t('heaterEventsEditor.applyBatch')
                              : t('heaterEventsEditor.save')}
                    </button>
                </div>
            </div>
        </ModalShell>
    );
};
