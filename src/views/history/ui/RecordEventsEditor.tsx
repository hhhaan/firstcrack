import { type TemperatureUnit, tempUnitLabel, useRoastSettings } from '@features/active-roast';
import { isCustomRoastEvent } from '@features/active-roast/lib/event-buttons';
import { isDecimalDraft, isPartialTime } from '@features/machine-control/lib/heater-events';
import { roastEventLabel } from '@shared/i18n/roast-event-label';
import { useTimeEditRoot } from '@shared/lib/useTimeEditRoot';
import type { Json } from '@shared/types/database.types';
import { FormSelect } from '@shared/ui/FormSelect';
import { filledInputCls, formErrorCls, sectionLabelCls } from '@shared/ui/form-styles';
import { ModalShell } from '@shared/ui/modal-shell/ModalShell';
import { modalPanel } from '@shared/ui/modal-shell/modalPanel';
import { Plus, Trash2, X } from 'lucide-react';
import { useCallback, useEffect, useEffectEvent, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
    ADDABLE_KEY_EVENTS,
    applyEventDrafts,
    compareEventDrafts,
    type EventDraft,
    type EventDraftError,
    isFixedEventDraft,
    linkEventDraft,
    measuredCurve,
    nextAddableEvent,
    toEventDrafts,
} from '../lib/record-edit';

const freshIndex = (rows: EventDraft[]) => Math.min(0, ...rows.map((d) => d.index)) - 1;

type Props = {
    events: Json;
    unit: TemperatureUnit;
    /** Measured BT samples, charge-relative seconds. Empty keeps time and temperature independent. */
    samples?: readonly { time: number; bt: number }[];
    onSave: (events: Json) => Promise<void>;
    errorText: (error: unknown) => string;
    onClose: () => void;
};

/**
 * Key mark time/temp of a saved record. Missing TP/Yellow/FC marks can be added. Charge stays as saved.
 * Drop moves along the measured curve only; the record's metrics and drawn curve then end at it.
 */
export const RecordEventsEditor = ({ events, unit, samples, onSave, errorText, onClose }: Props) => {
    const { t } = useTranslation();
    const [drafts, setDrafts] = useState<EventDraft[]>(() => toEventDrafts(events, unit));
    const [errors, setErrors] = useState<Partial<Record<number, EventDraftError>>>({});
    const [saveError, setSaveError] = useState<string | null>(null);
    const [busy, setBusy] = useState(false);
    const inFlight = useRef(false);
    const draftsRef = useRef(drafts);
    const openedRef = useRef(drafts);
    useEffect(() => {
        draftsRef.current = drafts;
    }, [drafts]);
    const curve = useMemo(() => measuredCurve(samples ?? []), [samples]);

    const editField = (index: number, field: 'time' | 'temp', value: string) => {
        const row = draftsRef.current.find((d) => d.index === index);
        if (!row || isFixedEventDraft(row.type, curve)) return;
        const opened = openedRef.current.find((d) => d.index === index);
        const linked = linkEventDraft(row, field, value, curve, unit, opened);
        // Rows keep their place while typing: a re-sort moves the focused input and drops focus mid-entry.
        const next = draftsRef.current.map((d) => (d.index === index ? linked.draft : d));
        draftsRef.current = next;
        setDrafts(next);
        setErrors(({ [index]: _, ...rest }) => (linked.error ? { ...rest, [index]: linked.error } : rest));
        setSaveError(null);
    };
    const setTimeRoot = useTimeEditRoot((key, value) => {
        if (!isPartialTime(value)) return;
        editField(Number(key), 'time', value);
    });
    const close = () => {
        if (!inFlight.current) onClose();
    };
    const onEscape = useEffectEvent(close);
    const formRef = useRef<HTMLFormElement>(null);
    const bindForm = useCallback(
        (node: HTMLFormElement | null) => {
            formRef.current = node;
            setTimeRoot(node);
        },
        [setTimeRoot],
    );
    useEffect(() => {
        formRef.current?.querySelector<HTMLInputElement>('input:not([readonly])')?.focus();
        const onKey = (e: KeyboardEvent) => {
            if (e.key !== 'Escape') return;
            e.stopImmediatePropagation();
            onEscape();
        };
        window.addEventListener('keydown', onKey, true);
        return () => window.removeEventListener('keydown', onKey, true);
    }, []);

    const update = (index: number, patch: Partial<EventDraft>) => {
        setDrafts((prev) => {
            const next = prev.map((d) => (d.index === index ? { ...d, ...patch } : d));
            return patch.type ? [...next].sort(compareEventDrafts) : next;
        });
        setErrors(({ [index]: _, ...rest }) => rest);
        setSaveError(null);
    };

    const remove = (index: number) => {
        setDrafts((prev) => prev.filter((row) => row.index !== index));
        setErrors(({ [index]: _, ...rest }) => rest);
        setSaveError(null);
    };

    const configuredCustom = useRoastSettings().eventButtons.custom.map((row) => row.name.trim());
    const customNames = [
        ...new Set([...configuredCustom, ...drafts.map((row) => row.type)].filter((name) => isCustomRoastEvent(name))),
    ];
    const addEvent = () => {
        setDrafts((prev) => {
            const names = [
                ...new Set(
                    [...configuredCustom, ...prev.map((row) => row.type)].filter((name) => isCustomRoastEvent(name)),
                ),
            ];
            const type = nextAddableEvent(prev.map((row) => row.type)) ?? names[0];
            if (!type) return prev;
            return [...prev, { index: freshIndex(prev), type, time: '', temp: '' }].sort(compareEventDrafts);
        });
        setSaveError(null);
    };

    const submit = async (e: React.FormEvent) => {
        e.preventDefault();
        // State lags a same-tick double submit; the ref blocks the second write.
        if (inFlight.current) return;
        const res = applyEventDrafts(events, drafts, unit, curve);
        if (!res.ok) {
            setErrors(res.errors);
            return;
        }
        if (!res.changed) {
            onClose();
            return;
        }
        inFlight.current = true;
        setBusy(true);
        try {
            await onSave(res.events);
            onClose();
        } catch (err) {
            setSaveError(errorText(err));
        } finally {
            inFlight.current = false;
            setBusy(false);
        }
    };

    const errorKey: Record<EventDraftError, string> = {
        time: 'history.edit.invalidTime',
        temp: 'history.edit.invalidTemp',
        order: 'history.edit.invalidOrder',
        duplicate: 'history.edit.duplicate',
    };
    const canAdd = nextAddableEvent(drafts.map((d) => d.type)) != null || customNames.length > 0;

    return (
        <ModalShell
            onClose={close}
            dismissable={false}
            labelledBy="record-events-editor-title"
            contentClassName={`${modalPanel.formSm} relative`}
            data-testid="record-events-editor"
        >
            <form ref={bindForm} onSubmit={(e) => void submit(e)} className="flex min-h-0 flex-col">
                <button
                    type="button"
                    onClick={close}
                    aria-label={t('common.close')}
                    className="absolute top-3 end-3 z-10 flex h-9 w-9 cursor-pointer items-center justify-center rounded-xl border-none bg-transparent text-muted transition-colors hover:bg-surface hover:text-primary dark:hover:bg-surface-elevated"
                >
                    <X size={18} strokeWidth={2.3} />
                </button>
                <div className="shrink-0 px-7 pt-6 pb-4 pe-14">
                    <h2
                        id="record-events-editor-title"
                        className="m-0 text-[22px] font-normal leading-[1.1] tracking-[-0.4px] text-primary"
                    >
                        {t('history.edit.eventsTitle')}
                    </h2>
                    <p className="mt-3 mb-0 text-[12px] leading-relaxed text-muted">{t('history.edit.eventsHint')}</p>
                </div>
                <fieldset disabled={busy} className="m-0 min-h-0 flex-1 overflow-y-auto border-0 px-7 pt-1 pb-6">
                    {drafts.length === 0 ? (
                        <p className="py-6 text-center text-sm text-muted">{t('history.edit.noEvents')}</p>
                    ) : (
                        <table className="w-full table-fixed border-separate border-spacing-y-1 text-xs">
                            <thead>
                                <tr className={`${sectionLabelCls} text-left`}>
                                    <th className="pb-1 font-semibold">{t('history.edit.event')}</th>
                                    <th className="w-24 px-1 pb-1 font-semibold">{t('history.edit.time')} (m:ss)</th>
                                    <th className="w-28 px-1 pb-1 font-semibold">
                                        {t('history.edit.temp')} ({tempUnitLabel(unit)})
                                    </th>
                                    <th className="w-8 pb-1" />
                                </tr>
                            </thead>
                            <tbody>
                                {drafts.map((d) => {
                                    const error = errors[d.index];
                                    const errorId = `record-event-error-${d.index}`;
                                    const added = d.index < 0;
                                    const boundary = d.type === 'Charge' || d.type === 'Drop';
                                    const fixed = isFixedEventDraft(d.type, curve);
                                    const fixedTitle = fixed
                                        ? t(d.type === 'Drop' ? 'history.edit.dropFixed' : 'history.edit.chargeFixed')
                                        : undefined;
                                    const taken = new Set(
                                        drafts.filter((row) => row.index !== d.index).map((row) => row.type),
                                    );
                                    const typeOptions = [
                                        ...ADDABLE_KEY_EVENTS.filter((type) => type === d.type || !taken.has(type)),
                                        ...customNames,
                                    ];
                                    return (
                                        <tr key={d.index} className="align-top">
                                            <td className="py-1 pr-2 text-[13px] font-medium text-primary">
                                                {added ? (
                                                    <FormSelect
                                                        value={d.type}
                                                        onChange={(e) => update(d.index, { type: e.target.value })}
                                                        aria-label={`${d.type} ${t('history.edit.eventType')}`}
                                                        aria-invalid={error === 'duplicate'}
                                                        aria-describedby={error ? errorId : undefined}
                                                        className={`${filledInputCls} h-9 px-2.5 py-1.5 shadow-none hover:border-transparent`}
                                                    >
                                                        {typeOptions.map((type) => (
                                                            <option key={type} value={type}>
                                                                {roastEventLabel(type)}
                                                            </option>
                                                        ))}
                                                    </FormSelect>
                                                ) : (
                                                    <span className="inline-block pt-2 text-[13px]">
                                                        {roastEventLabel(d.type)}
                                                    </span>
                                                )}
                                                {error && (
                                                    <p
                                                        id={errorId}
                                                        role="alert"
                                                        className={`${formErrorCls} font-normal`}
                                                    >
                                                        {t(errorKey[error])}
                                                    </p>
                                                )}
                                            </td>
                                            <td className="px-1 py-1">
                                                <input
                                                    data-time-key={d.index}
                                                    value={d.time}
                                                    readOnly={fixed}
                                                    title={fixedTitle}
                                                    onChange={(e) => {
                                                        if (fixed || !isPartialTime(e.target.value)) {
                                                            e.target.value = d.time;
                                                            return;
                                                        }
                                                        editField(d.index, 'time', e.target.value);
                                                    }}
                                                    maxLength={6}
                                                    className={`${filledInputCls} px-2.5 py-1.5 font-inconsolata read-only:text-muted ${error === 'time' || error === 'order' ? 'border-red-500' : ''}`}
                                                    inputMode="numeric"
                                                    autoComplete="off"
                                                    aria-label={`${roastEventLabel(d.type)} ${t('history.edit.time')}`}
                                                    aria-invalid={error === 'time' || error === 'order'}
                                                    aria-describedby={error ? errorId : undefined}
                                                />
                                            </td>
                                            <td className="px-1 py-1">
                                                <input
                                                    value={d.temp}
                                                    readOnly={fixed}
                                                    title={fixedTitle}
                                                    onChange={(e) => {
                                                        if (fixed || !isDecimalDraft(e.target.value, 1)) {
                                                            e.target.value = d.temp;
                                                            return;
                                                        }
                                                        editField(d.index, 'temp', e.target.value);
                                                    }}
                                                    maxLength={5}
                                                    className={`${filledInputCls} px-2.5 py-1.5 font-inconsolata read-only:text-muted ${error === 'temp' ? 'border-red-500' : ''}`}
                                                    inputMode="decimal"
                                                    autoComplete="off"
                                                    aria-label={`${roastEventLabel(d.type)} ${t('history.edit.temp')}`}
                                                    aria-invalid={error === 'temp'}
                                                    aria-describedby={error ? errorId : undefined}
                                                />
                                            </td>
                                            <td className="py-1 pl-1">
                                                {!boundary && (
                                                    <button
                                                        type="button"
                                                        aria-label={`${roastEventLabel(d.type)} ${t('common.delete')}`}
                                                        onClick={() => remove(d.index)}
                                                        className="grid h-7 w-7 cursor-pointer place-items-center rounded-lg border-none bg-transparent text-muted hover:bg-surface hover:text-red-600"
                                                    >
                                                        <Trash2 size={14} strokeWidth={2} />
                                                    </button>
                                                )}
                                            </td>
                                        </tr>
                                    );
                                })}
                            </tbody>
                        </table>
                    )}
                    {canAdd && (
                        <button
                            type="button"
                            data-testid="record-events-add"
                            onClick={addEvent}
                            className="mt-3 inline-flex cursor-pointer items-center gap-1.5 rounded-lg border-none bg-surface px-3 py-2 text-[12px] font-medium text-secondary hover:text-primary dark:border dark:border-border dark:bg-[#262B31]"
                        >
                            <Plus size={13} strokeWidth={2} />
                            {t('history.edit.addEvent')}
                        </button>
                    )}
                </fieldset>
                {saveError && (
                    <p role="alert" className={`${formErrorCls} shrink-0 px-7 pb-2`}>
                        {saveError}
                    </p>
                )}
                <div className="flex shrink-0 justify-end gap-2 border-t border-black/5 bg-main-bg px-7 py-4 dark:border-border">
                    <button
                        type="button"
                        onClick={close}
                        disabled={busy}
                        className="min-w-24 cursor-pointer rounded-lg border-none bg-surface px-4 py-2.5 text-sm font-medium tracking-[0.14px] text-secondary disabled:opacity-50 dark:border dark:border-border dark:bg-[#262B31]"
                    >
                        {t('common.cancel')}
                    </button>
                    <button
                        type="submit"
                        disabled={busy || drafts.length === 0}
                        className="min-w-24 cursor-pointer rounded-lg border-none bg-action px-6 py-2.5 text-sm font-medium tracking-[0.14px] text-on-action disabled:opacity-50"
                    >
                        {busy ? t('history.edit.saving') : t('history.edit.save')}
                    </button>
                </div>
            </form>
        </ModalShell>
    );
};
