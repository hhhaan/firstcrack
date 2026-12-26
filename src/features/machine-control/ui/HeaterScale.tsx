import type { ControlLimit } from '@entities/machine';
import { cn } from '@shared/lib/cn';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { convergeTolerance } from '../lib/controlScale';
import {
    isLeftTick,
    PERCENT_SNAP,
    percentTicks,
    scaleTrackHeight,
    showLiveFollow,
    stepPercent,
} from '../lib/snapPercent';
import { usePressAction } from '../lib/usePressAction';
import { type ChannelKey, channelScaleLabel } from './ChannelChip';

const SCALE_TONE: Record<ChannelKey, { edge: string; fill: string }> = {
    heater: { edge: 'border-(--color-control-heat)', fill: 'bg-(--color-control-heat-area)' },
    fan: { edge: 'border-(--color-control-fan)', fill: 'bg-(--color-control-fan-area)' },
    drum: { edge: 'border-(--color-control-drum)', fill: 'bg-(--color-control-drum)/22' },
    temperature_setpoint: { edge: 'border-(--color-sensor-et)', fill: 'bg-(--color-sensor-et)/22' },
};

interface Props {
    role?: ChannelKey;
    label?: string;
    limit: ControlLimit;
    value: number | undefined;
    feedback: number | null;
    disabled: boolean;
    lockedNote?: string;
    unsupported?: boolean;
    sending?: boolean;
    onChange: (role: ChannelKey, value: number) => void;
    onCommit: () => void;
}

const stepBtnCls =
    'flex h-8 flex-1 items-center justify-center rounded-md border border-border bg-transparent font-inconsolata text-[14px] text-secondary hover:bg-surface-elevated focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary disabled:cursor-not-allowed';

/**
 * 숫자 버튼은 해당 눈금, ±5는 현재 값에서 그대로 5 이동해 즉시 전송. 키보드는 1단위, 큰 숫자 입력은 Enter로 확정할 때 전송.
 * 채움·손잡이·선택 숫자는 desired(드래그 중엔 preview). 가로선·기기 n은 커밋 뒤에만.
 */
export const HeaterScale = ({
    role = 'heater',
    label: labelOverride,
    limit,
    value,
    feedback,
    disabled,
    lockedNote,
    unsupported = false,
    sending = false,
    onChange,
    onCommit,
}: Props) => {
    const { t } = useTranslation();
    const min = limit.min ?? 0;
    const max = limit.max ?? 100;
    const unit = limit.unit || '%';
    const label = labelOverride ?? channelScaleLabel(t, role, limit.unit);
    const tone = SCALE_TONE[role];
    const current = unsupported ? min : (value ?? feedback ?? min);
    // A 0–250 °C span at 5° steps would stack 51 buttons in 380px.
    const tickStep = role === 'temperature_setpoint' ? PERCENT_SNAP * 2 : PERCENT_SNAP;
    const ticks = percentTicks(min, max, tickStep);
    const blocked = disabled || unsupported;
    const span = max - min || 1;
    const [preview, setPreview] = useState<number | null>(null);
    const shown = preview ?? current;
    const live =
        !unsupported &&
        preview == null &&
        showLiveFollow(value, feedback, convergeTolerance(role === 'heater' ? max : undefined));
    const fillPct = Math.min(100, Math.max(0, ((shown - min) / span) * 100));
    const livePct = feedback != null ? Math.min(100, Math.max(0, ((feedback - min) / span) * 100)) : null;
    const selected = Math.round(shown);
    const valueRef = useRef(current);
    const [draft, setDraft] = useState<string | null>(null);
    const maxDigits = String(Math.floor(Math.max(Math.abs(min), Math.abs(max), 1))).length;
    useEffect(() => {
        if (preview == null) valueRef.current = current;
    }, [current, preview]);

    const commit = (next: number) => {
        if (blocked) return;
        const bounded = Math.min(max, Math.max(min, Math.round(next)));
        valueRef.current = bounded;
        onChange(role, bounded);
        onCommit();
    };

    const dragTo = (raw: number) => {
        if (blocked) return;
        const next = Math.min(max, Math.max(min, Math.round(raw)));
        valueRef.current = next;
        setPreview(next);
    };

    const plusPress = usePressAction(
        () => {
            if (blocked) return;
            const next = stepPercent(valueRef.current, PERCENT_SNAP, min, max);
            if (next === valueRef.current) return;
            valueRef.current = next;
            onChange(role, next);
            onCommit();
        },
        blocked,
        () => {
            valueRef.current = current;
        },
    );
    const minusPress = usePressAction(
        () => {
            if (blocked) return;
            const next = stepPercent(valueRef.current, -PERCENT_SNAP, min, max);
            if (next === valueRef.current) return;
            valueRef.current = next;
            onChange(role, next);
            onCommit();
        },
        blocked,
        () => {
            valueRef.current = current;
        },
    );

    const finishDrag = () => {
        if (blocked) {
            setPreview(null);
            return;
        }
        if (preview != null) onChange(role, preview);
        onCommit();
        setPreview(null);
    };

    const commitType = () => {
        if (blocked || !draft) {
            setDraft(null);
            return;
        }
        const next = Math.min(max, Math.max(min, Math.round(Number(draft))));
        valueRef.current = next;
        onChange(role, next);
        onCommit();
        setPreview(null);
        setDraft(null);
    };

    return (
        <div className={cn('flex min-w-0 shrink-0 flex-col gap-3', (disabled || sending) && 'opacity-40')}>
            <div className="flex items-center justify-between gap-1">
                <div className="flex flex-col">
                    <span className="text-xs font-medium text-secondary">{label}</span>
                    {lockedNote && <span className="text-[10px] text-muted">{lockedNote}</span>}
                </div>
                <div className="flex flex-col items-end">
                    <div className="flex items-baseline">
                        {unsupported ? (
                            <span className="font-inconsolata text-[34px] font-semibold leading-tight tracking-[-1px] text-primary">
                                —
                            </span>
                        ) : (
                            <input
                                data-heater-input
                                type="text"
                                inputMode="numeric"
                                disabled={blocked}
                                aria-label={`${label} setpoint value`}
                                value={draft ?? String(Math.round(shown))}
                                onChange={(e) => {
                                    if (blocked) return;
                                    const next = e.target.value.replace(/\D/g, '').slice(0, maxDigits);
                                    setDraft(next);
                                }}
                                onBlur={() => setDraft(null)}
                                onFocus={(e) => {
                                    e.currentTarget.select();
                                }}
                                onKeyDown={(e) => {
                                    if (e.key === 'Enter') {
                                        e.preventDefault();
                                        commitType();
                                        e.currentTarget.blur();
                                    } else if (e.key === 'Escape') {
                                        e.preventDefault();
                                        e.currentTarget.blur();
                                    } else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
                                        e.preventDefault();
                                        const next = Number(draft || current) + (e.key === 'ArrowUp' ? 1 : -1);
                                        setDraft(String(Math.min(max, Math.max(min, next))));
                                    }
                                }}
                                className="w-[3.5ch] border-0 bg-transparent p-0 text-right font-inconsolata text-[34px] font-semibold leading-tight tracking-[-1px] text-primary tabular-nums outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary disabled:cursor-not-allowed"
                            />
                        )}
                        {!unsupported && <span className="ml-0.5 text-sm tracking-normal text-muted">{unit}</span>}
                    </div>
                    {live && feedback != null && (
                        <span className="font-inconsolata text-[12px] text-muted">
                            {t('machines.deviceValue', { value: Math.round(feedback) })}
                        </span>
                    )}
                </div>
            </div>
            <div className="flex gap-2">
                <button
                    type="button"
                    data-step="-5"
                    disabled={blocked}
                    aria-label={`${label} minus 5`}
                    className={stepBtnCls}
                    {...minusPress}
                >
                    −5
                </button>
                <button
                    type="button"
                    data-step="5"
                    disabled={blocked}
                    aria-label={`${label} plus 5`}
                    className={stepBtnCls}
                    {...plusPress}
                >
                    +5
                </button>
            </div>

            <div className="relative my-4 shrink-0" style={{ height: scaleTrackHeight(ticks, min, max, tickStep) }}>
                <div className="pointer-events-none absolute inset-y-0 left-1/2 w-2.5 -translate-x-1/2 overflow-hidden rounded-full bg-surface-elevated">
                    <div className={cn('absolute inset-x-0 bottom-0', tone.fill)} style={{ height: `${fillPct}%` }} />
                </div>
                {ticks.map((tick) => {
                    const isTen = isLeftTick(tick, tickStep);
                    return (
                        <div
                            key={tick}
                            className="pointer-events-none absolute inset-x-0 h-7 translate-y-1/2"
                            style={{ bottom: `${((tick - min) / span) * 100}%` }}
                        >
                            <button
                                type="button"
                                data-tick={tick}
                                data-tick-label={isTen ? 'ten' : 'five'}
                                disabled={blocked}
                                aria-label={`${label} ${tick}${unit}`}
                                aria-pressed={tick === selected}
                                onClick={() => commit(tick)}
                                className={cn(
                                    'pointer-events-auto absolute h-7 w-11 cursor-pointer rounded-md border font-inconsolata text-[13px] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary disabled:cursor-not-allowed',
                                    isTen ? 'left-0' : 'right-0',
                                    tick === selected
                                        ? cn(tone.edge, tone.fill, 'font-semibold text-primary')
                                        : 'border-border-subtle bg-main-bg text-secondary hover:border-border hover:bg-surface-elevated',
                                )}
                            >
                                {tick}
                            </button>
                            <span
                                className={cn('absolute top-1/2 h-px w-2 bg-border', isTen ? 'left-12' : 'right-12')}
                            />
                        </div>
                    );
                })}
                {live && livePct != null && (
                    <span
                        data-live-line
                        className="pointer-events-none absolute left-1/2 z-10 h-0.5 w-9 -translate-x-1/2 translate-y-1/2 rounded-full bg-muted"
                        style={{ bottom: `${livePct}%` }}
                    />
                )}
                <input
                    type="range"
                    min={min}
                    max={max}
                    step={1}
                    value={shown}
                    disabled={blocked}
                    aria-label={unsupported ? `${label} not supported` : `${label} setpoint`}
                    aria-orientation="vertical"
                    aria-valuetext={`${Math.round(current)}${unit}`}
                    onChange={(e) => dragTo(Number(e.target.value))}
                    onPointerUp={finishDrag}
                    onLostPointerCapture={finishDrag}
                    onPointerCancel={finishDrag}
                    onBlur={finishDrag}
                    onKeyDown={(e) => {
                        if (e.key === 'ArrowUp' || e.key === 'ArrowRight') {
                            e.preventDefault();
                            commit(valueRef.current + 1);
                        } else if (e.key === 'ArrowDown' || e.key === 'ArrowLeft') {
                            e.preventDefault();
                            commit(valueRef.current - 1);
                        } else if (e.key === 'Home' || e.key === 'End') {
                            e.preventDefault();
                            commit(e.key === 'Home' ? min : max);
                        }
                    }}
                    className="peer absolute -inset-y-[13px] left-1/2 z-20 m-0 h-[calc(100%+26px)] w-10 -translate-x-1/2 cursor-ns-resize touch-none appearance-none opacity-0 disabled:cursor-not-allowed [direction:rtl] [writing-mode:vertical-lr] [&::-webkit-slider-thumb]:h-[26px] [&::-webkit-slider-thumb]:w-[26px] [&::-webkit-slider-thumb]:appearance-none [&::-moz-range-thumb]:h-[26px] [&::-moz-range-thumb]:w-[26px] [&::-moz-range-thumb]:border-0"
                />
                <div
                    className={cn(
                        'pointer-events-none absolute left-1/2 flex h-[26px] w-[26px] -translate-x-1/2 translate-y-1/2 items-center justify-center rounded-md border-[1.5px] bg-main-bg shadow-(--shadow-elevation) peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-primary',
                        tone.edge,
                    )}
                    style={{ bottom: `${fillPct}%` }}
                >
                    <span className={cn('h-[3px] w-2.5 border-y', tone.edge)} />
                </div>
            </div>
        </div>
    );
};
