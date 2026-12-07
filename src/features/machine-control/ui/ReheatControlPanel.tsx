import { fromDisplayTemp, toDisplayTemp } from '@shared/lib/temperature';
import { SegmentedControl } from '@shared/ui/SegmentedControl';
import { Switch } from '@shared/ui/Switch';
import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { BT_DECIMALS, isOneDecimalDraft } from '../lib/heater-events';
import type { MachineControlComposition } from '../model/useMachineControlComposition';

const STATUS_CLASS: Record<string, string> = {
    peak: 'text-amber-500',
    preheat: 'text-amber-500',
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
    descriptionId?: string;
    onCommit: (value: number | null) => void;
}) => {
    const [draft, setDraft] = useState<string | null>(null);
    return (
        <label className="flex items-center justify-between gap-2">
            <span className="shrink-0 whitespace-nowrap text-[12px] font-medium text-secondary">{caption}</span>
            <span className="flex min-w-0 max-w-18 flex-1 items-baseline gap-1 rounded-md border border-border-subtle px-1.5 py-0.5 font-inconsolata text-[14px] text-primary focus-within:outline-2 focus-within:outline-primary">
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
    'use memo';
    const { t } = useTranslation();
    const { bounds } = reheat;
    const descriptionId = useId();
    const displayBt =
        reheat.targetBt == null ? null : Number(toDisplayTemp(reheat.targetBt, unit).toFixed(BT_DECIMALS));
    const fall = reheat.trigger === 'fall';
    const hint = !reheat.valid
        ? t('machines.reheat.noHeat')
        : displayBt == null
          ? t(fall ? 'machines.reheat.fallNeedsBt' : 'machines.reheat.emptyBt')
          : fall
            ? t('machines.reheat.fallHint')
            : null;
    return (
        <div className="flex shrink-0 flex-col gap-2">
            <label
                title={t('machines.reheat.title')}
                className="flex cursor-pointer items-center justify-between gap-2"
            >
                <span className="text-[11px] font-semibold uppercase tracking-wide text-muted">
                    {t('machines.reheat.label')}
                </span>
                <Switch
                    aria-label={t('machines.reheat.title')}
                    checked={reheat.enabled}
                    disabled={disabled}
                    onCheckedChange={(checked) => reheat.setEnabled(checked)}
                />
            </label>
            {reheat.enabled && (
                <>
                    <SegmentedControl
                        fill
                        aria-label={t('machines.reheat.trigger')}
                        value={reheat.trigger}
                        disabled={disabled}
                        onValueChange={reheat.setTrigger}
                        options={[
                            { value: 'rise', label: t('machines.reheat.rise') },
                            { value: 'fall', label: t('machines.reheat.fall') },
                        ]}
                    />
                    <ReheatInput
                        caption={t('machines.reheat.btCaption')}
                        label={t(fall ? 'machines.reheat.fallTargetBt' : 'machines.reheat.targetBt')}
                        value={displayBt}
                        suffix={`°${unit}`}
                        disabled={disabled}
                        descriptionId={hint ? descriptionId : undefined}
                        onCommit={(typed) => {
                            if (typed == null) return reheat.setTargetBt(null);
                            const c = fromDisplayTemp(typed, unit);
                            if (c > 0 && c <= 400) reheat.setTargetBt(c);
                        }}
                    />
                    <ReheatInput
                        caption={t('machines.reheat.heatCaption')}
                        label={t('machines.reheat.heat')}
                        value={reheat.heater}
                        suffix={bounds.unit}
                        disabled={disabled}
                        descriptionId={hint ? descriptionId : undefined}
                        onCommit={(typed) => {
                            if (typed == null || (typed >= bounds.min && typed <= bounds.max)) reheat.setHeater(typed);
                        }}
                    />
                    {hint && (
                        <p id={descriptionId} className="text-[11px] text-secondary">
                            {hint}
                        </p>
                    )}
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
