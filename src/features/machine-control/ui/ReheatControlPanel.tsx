import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { isOneDecimalDraft } from '../lib/heater-events';
import type { MachineControlComposition } from '../model/useMachineControlComposition';

const STATUS_CLASS: Record<string, string> = {
    trough: 'text-amber-500',
    unconfirmed: 'text-amber-500',
    applied: 'text-emerald-500',
    targetReached: 'text-amber-500',
    stopped: 'text-muted',
    failed: 'text-red-500',
};

/** Between-batch reheat: switch and heat, in the slot the hidden PID entry used. */
export const ReheatControlPanel = ({
    reheat,
    disabled,
}: {
    reheat: MachineControlComposition['reheat'];
    disabled: boolean;
}) => {
    const { t } = useTranslation();
    const { bounds } = reheat;
    const [draft, setDraft] = useState<string | null>(null);
    return (
        <div className="flex shrink-0 flex-col gap-2">
            <label
                title={t('machines.reheat.title')}
                className="flex cursor-pointer items-center justify-between gap-2"
            >
                <span className="text-[11px] font-semibold uppercase tracking-wide text-muted">Reheat</span>
                <input
                    type="checkbox"
                    role="switch"
                    aria-label={t('machines.reheat.title')}
                    checked={reheat.enabled}
                    aria-checked={reheat.enabled}
                    disabled={disabled}
                    onChange={(e) => reheat.setEnabled(e.target.checked)}
                    className="relative h-5 w-9 shrink-0 cursor-pointer appearance-none rounded-full bg-primary/15 transition-colors checked:bg-primary before:absolute before:left-0.5 before:top-0.5 before:h-4 before:w-4 before:rounded-full before:bg-main-bg before:transition-transform checked:before:translate-x-4 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary disabled:cursor-not-allowed disabled:opacity-40 forced-colors:appearance-auto"
                />
            </label>
            {reheat.enabled && (
                <label className="flex items-center justify-between gap-2">
                    <span className="text-[12px] font-medium text-secondary">Heat</span>
                    <span className="flex items-baseline gap-0.5 font-inconsolata text-[14px] text-primary">
                        <input
                            type="text"
                            inputMode="decimal"
                            value={draft ?? (reheat.heater == null ? '' : String(reheat.heater))}
                            disabled={disabled}
                            aria-label={t('machines.reheat.heat')}
                            onChange={(e) => {
                                // Digits with at most one decimal place; anything else is not typed at all.
                                if (isOneDecimalDraft(e.target.value)) setDraft(e.target.value);
                            }}
                            onKeyDown={(e) => {
                                if (e.key === 'Enter') e.currentTarget.blur();
                                if (e.key === 'Escape') setDraft(null);
                            }}
                            onBlur={() => {
                                if (draft == null) return;
                                setDraft(null);
                                const raw = draft.trim();
                                if (raw === '') return reheat.setHeater(null);
                                const typed = Number(raw);
                                if (Number.isFinite(typed) && typed >= bounds.min && typed <= bounds.max)
                                    reheat.setHeater(typed);
                            }}
                            className="w-12 rounded-md border border-border-subtle bg-transparent px-1 py-0.5 text-right text-primary tabular-nums focus-visible:outline-2 focus-visible:outline-primary disabled:opacity-60"
                        />
                        {bounds.unit}
                    </span>
                </label>
            )}
            {reheat.enabled && (!reheat.valid || reheat.status) && (
                <span
                    role="status"
                    className={`text-[11px] font-medium ${reheat.valid ? (STATUS_CLASS[reheat.status ?? ''] ?? 'text-muted') : 'text-muted'}`}
                >
                    {reheat.valid ? t(`machines.reheat.status.${reheat.status}`) : t('machines.reheat.noHeat')}
                </span>
            )}
        </div>
    );
};
