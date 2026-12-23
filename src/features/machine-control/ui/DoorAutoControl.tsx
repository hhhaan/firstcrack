import { cn } from '@shared/lib/cn';
import { fromDisplayTemp, toDisplayTemp } from '@shared/lib/temperature';
import { Switch } from '@shared/ui/Switch';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { BT_DECIMALS, isDecimalDraft, isOneDecimalDraft } from '../lib/heater-events';
import type { DoorKind, DoorTargetSource } from '../model/doorTargets';
import type { DischargeAutoStatus, FillAutoStatus } from '../model/useDoorAutomation';

export type DoorAutoState = {
    enabled: boolean;
    bt: number | null;
    source: DoorTargetSource | null;
    referenceBt: number | null;
    status: FillAutoStatus | DischargeAutoStatus | null;
};

const WAITING = new Set(['notReady', 'fall', 'floor', 'tp', 'reconnected']);
const FAILED = new Set(['failed', 'unavailable']);

const formatBt = (c: number, unit: 'C' | 'F') => String(Number(toDisplayTemp(c, unit).toFixed(BT_DECIMALS)));

/** Automatic switch and target BT for one door. The engine lives in useReplayControl; this only edits. */
export const DoorAutoControl = ({
    door,
    state,
    unit,
    disabled,
    onEnabledChange,
    onTargetChange,
}: {
    door: DoorKind;
    state: DoorAutoState;
    unit: 'C' | 'F';
    disabled: boolean;
    onEnabledChange: (enabled: boolean) => void;
    onTargetChange: (bt: number | null) => void;
}) => {
    const { t } = useTranslation();
    const shown = state.bt == null ? '' : formatBt(state.bt, unit);
    const [draft, setDraft] = useState<string | null>(null);
    const commit = () => {
        if (draft == null) return;
        setDraft(null);
        const trimmed = draft.trim();
        if (trimmed === '') return onTargetChange(null);
        const c = fromDisplayTemp(Number(trimmed), unit);
        if (!isDecimalDraft(trimmed, BT_DECIMALS) || !Number.isFinite(c) || c < 0 || c > 400) return;
        onTargetChange(c);
    };
    const status = state.enabled ? state.status : null;
    const label = t(`machines.doorProbe.auto.${door}`);
    return (
        <div className="mt-2">
            <label className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-medium text-secondary">{t('machines.doorProbe.auto.label')}</span>
                <Switch
                    aria-label={label}
                    checked={state.enabled}
                    disabled={disabled}
                    onCheckedChange={() => onEnabledChange(!state.enabled)}
                />
            </label>
            <label
                className={cn(
                    'mt-1.5 flex items-baseline gap-[3px] text-xs text-secondary',
                    !state.enabled && 'opacity-40',
                )}
            >
                <span>BT</span>
                <input
                    type="text"
                    inputMode="decimal"
                    aria-label={t('machines.doorProbe.auto.target', { door: label })}
                    value={draft ?? shown}
                    disabled={disabled}
                    onChange={(e) => {
                        // Digits with at most one decimal place; anything else is not typed at all.
                        if (isOneDecimalDraft(e.target.value)) setDraft(e.target.value);
                    }}
                    onBlur={commit}
                    onKeyDown={(e) => {
                        if (e.key === 'Enter') e.currentTarget.blur();
                        if (e.key === 'Escape') setDraft(null);
                    }}
                    className="w-11 min-w-0 rounded-md border border-border-subtle bg-main-bg px-1 text-right text-primary tabular-nums focus-visible:outline-2 focus-visible:outline-primary disabled:opacity-60"
                />
                °{unit}
            </label>
            <div
                role="status"
                className={cn(
                    'mt-0.5 min-h-3.5 text-[9px] leading-[14px]',
                    status && FAILED.has(status)
                        ? 'text-phase-danger'
                        : status && WAITING.has(status)
                          ? 'font-semibold text-amber-600'
                          : 'text-muted',
                )}
            >
                {status ? (
                    t(`machines.doorProbe.auto.status.${door}.${status}`)
                ) : state.source === 'manual' ? (
                    <>
                        {t('machines.doorProbe.auto.manual')}
                        {state.referenceBt != null && (
                            <>
                                {' · '}
                                <button
                                    type="button"
                                    disabled={disabled}
                                    onClick={() => onTargetChange(null)}
                                    className="cursor-pointer border-none bg-transparent p-0 text-[9px] text-secondary underline disabled:cursor-default"
                                >
                                    {t('machines.doorProbe.auto.useReference', {
                                        value: formatBt(state.referenceBt, unit),
                                    })}
                                </button>
                            </>
                        )}
                    </>
                ) : state.source === 'reference' ? (
                    t('machines.doorProbe.auto.reference')
                ) : (
                    t('machines.doorProbe.auto.noTarget')
                )}
            </div>
        </div>
    );
};
