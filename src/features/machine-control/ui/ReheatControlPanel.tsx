import {
    formatTemp,
    fromDisplayTemp,
    fromDisplayTempDelta,
    toDisplayTemp,
    toDisplayTempDelta,
} from '@shared/lib/temperature';
import { SegmentedControl } from '@shared/ui/SegmentedControl';
import { Switch } from '@shared/ui/Switch';
import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { BT_DECIMALS, isOneDecimalDraft } from '../lib/heater-events';
import type { MachineControlComposition } from '../model/useMachineControlComposition';

const STATUS_CLASS: Record<string, string> = {
    preheat: 'text-amber-500',
    trough: 'text-amber-500',
    unconfirmed: 'text-amber-500',
    peak: 'text-amber-500',
    fall: 'text-amber-500',
    noBt: 'text-muted',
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

/** Between-batch reheat: switch, where the reheat BT comes from, that BT or its offset, and heat. */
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
    const fromCharge = reheat.targetMode === 'charge';
    const displayOffset =
        reheat.chargeOffset == null ? null : Number(toDisplayTempDelta(reheat.chargeOffset, unit).toFixed(BT_DECIMALS));
    const hint = !reheat.valid
        ? t('machines.reheat.noHeat')
        : !fromCharge
          ? displayBt == null
              ? t('machines.reheat.emptyBt')
              : null
          : reheat.chargeBt == null
            ? t('machines.reheat.noChargeBt')
            : reheat.resolvedBt == null
              ? t('machines.reheat.emptyOffset')
              : t('machines.reheat.resolvedBt', { bt: formatTemp(reheat.resolvedBt, unit) });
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
                        aria-label={t('machines.reheat.targetMode')}
                        value={reheat.targetMode}
                        disabled={disabled}
                        onValueChange={reheat.setTargetMode}
                        options={[
                            { value: 'absolute', label: t('machines.reheat.modeAbsolute') },
                            { value: 'charge', label: t('machines.reheat.modeCharge') },
                        ]}
                    />
                    {fromCharge ? (
                        <ReheatInput
                            key="offset"
                            caption={t('machines.reheat.offsetCaption')}
                            label={t('machines.reheat.offset')}
                            value={displayOffset}
                            suffix={`°${unit}`}
                            disabled={disabled}
                            descriptionId={hint ? descriptionId : undefined}
                            onCommit={(typed) => {
                                if (typed == null) return reheat.setChargeOffset(null);
                                const c = fromDisplayTempDelta(typed, unit);
                                if (c >= 0 && c <= 100) reheat.setChargeOffset(c);
                            }}
                        />
                    ) : (
                        <ReheatInput
                            key="absolute"
                            caption={t('machines.reheat.btCaption')}
                            label={t('machines.reheat.targetBt')}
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
                    )}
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
