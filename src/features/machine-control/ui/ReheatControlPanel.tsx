import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { BT_DECIMALS, fromDisplayBt, isOneDecimalDraft, toDisplayBt } from '../lib/heater-events';
import type { MachineControlComposition } from '../model/useMachineControlComposition';

const STATUS_CLASS: Record<string, string> = {
    trough: 'text-amber-500',
    unconfirmed: 'text-amber-500',
    belowTarget: 'text-amber-500',
    applied: 'text-emerald-500',
    targetReached: 'text-amber-500',
    stopped: 'text-muted',
    failed: 'text-red-500',
};

/** One number: commits on blur or Enter, empty clears it. */
const ReheatInput = ({
    caption,
    label,
    value,
    suffix,
    disabled,
    descriptionId,
    onCommit,
}: {
    caption: string;
    label: string;
    value: number | null;
    suffix: string;
    disabled: boolean;
    descriptionId: string;
    onCommit: (value: number | null) => void;
}) => {
    const [draft, setDraft] = useState<string | null>(null);
    return (
        <label className="flex items-center justify-between gap-2">
            <span className="text-[12px] font-medium text-secondary">{caption}</span>
            <span className="flex w-20 shrink-0 items-baseline gap-1 rounded-md border border-border-subtle px-1.5 py-0.5 font-inconsolata text-[14px] text-primary focus-within:outline-2 focus-within:outline-primary">
                <input
                    type="text"
                    inputMode="decimal"
                    value={draft ?? (value == null ? '' : String(value))}
                    disabled={disabled}
                    aria-label={label}
                    aria-describedby={descriptionId}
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
                        if (raw === '') return onCommit(null);
                        const typed = Number(raw);
                        if (Number.isFinite(typed)) onCommit(typed);
                    }}
                    className="min-w-0 flex-1 border-none bg-transparent p-0 text-right text-primary tabular-nums outline-none disabled:opacity-60"
                />
                <span className="shrink-0 text-muted">{suffix}</span>
            </span>
        </label>
    );
};

/** Between-batch reheat: switch, BT and heat, in the slot the hidden PID entry used. */
export const ReheatControlPanel = ({
    reheat,
    unit,
    disabled,
}: {
    reheat: MachineControlComposition['reheat'];
    unit: 'C' | 'F';
    disabled: boolean;
}) => {
    const { t } = useTranslation();
    const { bounds } = reheat;
    const descriptionId = useId();
    const displayBt = reheat.targetBt == null ? null : Number(toDisplayBt(reheat.targetBt, unit).toFixed(BT_DECIMALS));
    return (
        <div className="flex shrink-0 flex-col gap-2">
            <label
                title={t('machines.reheat.title')}
                className="flex cursor-pointer items-center justify-between gap-2"
            >
                <span className="text-[11px] font-semibold uppercase tracking-wide text-muted">
                    {t('machines.reheat.label')}
                </span>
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
                <>
                    <ReheatInput
                        caption={t('machines.reheat.btCaption')}
                        label={t('machines.reheat.targetBt')}
                        value={displayBt}
                        suffix={`°${unit}`}
                        disabled={disabled}
                        descriptionId={descriptionId}
                        onCommit={(typed) => {
                            if (typed == null) return reheat.setTargetBt(null);
                            const c = fromDisplayBt(typed, unit);
                            if (c > 0 && c <= 400) reheat.setTargetBt(c);
                        }}
                    />
                    <ReheatInput
                        caption={t('machines.reheat.heatCaption')}
                        label={t('machines.reheat.heat')}
                        value={reheat.heater}
                        suffix={bounds.unit}
                        disabled={disabled}
                        descriptionId={descriptionId}
                        onCommit={(typed) => {
                            if (typed == null || (typed >= bounds.min && typed <= bounds.max)) reheat.setHeater(typed);
                        }}
                    />
                    <p id={descriptionId} className="text-[11px] leading-relaxed text-secondary">
                        {reheat.valid
                            ? t(displayBt == null ? 'machines.reheat.ruleOnRise' : 'machines.reheat.ruleAtBt', {
                                  bt: `${displayBt}°${unit}`,
                                  heat: `${reheat.heater}${bounds.unit}`,
                              })
                            : t('machines.reheat.noHeat')}
                    </p>
                </>
            )}
            {reheat.enabled && reheat.valid && reheat.status && (
                <span
                    role="status"
                    className={`text-[11px] font-medium ${STATUS_CLASS[reheat.status] ?? 'text-muted'}`}
                >
                    {t(`machines.reheat.status.${reheat.status}`)}
                </span>
            )}
        </div>
    );
};
