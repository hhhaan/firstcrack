import type { ControlLimit } from '@shared/types/sidecar';
import { Switch } from '@shared/ui/Switch';
import { useTranslation } from 'react-i18next';
import type { ControlReplayRole, ControlReplayStep } from '../lib/controlReplay';
import { HEATER_DELIVERY_LIMIT } from '../lib/heaterDelivery';
import type { ReplayTrigger } from '../lib/replay';
import { formatReplayCondition, formatReplayHeater } from '../lib/replayDisplay';
import { collapsedReplayTpChrome, isReplayTpHold, resolveReplayTpWait } from '../lib/replayStatus';
import type { ReplayStopReason, useReplayControl } from '../model/useReplayControl';
import { channelScaleLabel } from './ChannelChip';

interface Props {
    replay: ReturnType<typeof useReplayControl>;
    /** Fan and drum steps each role waits for while Replay runs. */
    controlSteps?: readonly { step: ControlReplayStep; trigger: ReplayTrigger }[];
    /** Write ranges; the unit names the channel (Pa fan = airflow). */
    controlLimits?: Partial<Record<ControlReplayRole, ControlLimit>>;
    /** 표시 단위 — 내부 판정은 °C, 표시만 변환한다 */
    unit: 'C' | 'F';
    /** 기기 native 화력 단위. 없으면 % */
    heaterUnit?: string;
    onEditHeat?: () => void;
    /** Saved-curve review edits the record. Replay must not command the machine. */
    commandsLocked?: boolean;
}

// 'finished'는 배치 종료라 안내하지 않는다.
// 맵에 없으면 렌더 생략. 중지는 useReplayControl이 그대로 한다.
const STOP_REASONS: ReadonlySet<ReplayStopReason> = new Set([
    'disconnected',
    'unwritable',
    'manual',
    'profileChanged',
    'timingGap',
    'writeFailed',
    'controlWriteFailed',
]);

/**
 * Replay Assist 패널 (#300) — 레퍼런스 배치의 가스 조작을 BT 도달 시점에 재생.
 *
 * 항상 렌더한다 — 타겟 미선택·합성 프로파일 등으로 재생 불가면 체크박스만
 * disabled로 둔다. 숨겨버리면 "기능이 사라졌다"로 읽힌다. 기본 OFF.
 */
const replayDisabledHint = (
    replay: ReturnType<typeof useReplayControl>,
    t: (key: string) => string,
): string | undefined => {
    if (replay.machineMismatch) {
        return t('activeRoast.replay.machineMismatch');
    }
    if (replay.referenceLoading) return undefined;
    if (replay.missingHeatSet) return t('activeRoast.replay.missingHeatSet');
    if (!replay.available) return t('activeRoast.replay.invalidPlan');
    if (!replay.active && replay.blocked) {
        return t('activeRoast.replay.blocked');
    }
    return undefined;
};

const NO_STEPS: NonNullable<Props['controlSteps']> = [];

export const ReplayControlPanel = ({
    replay,
    controlSteps = NO_STEPS,
    controlLimits,
    unit,
    heaterUnit,
    onEditHeat,
    commandsLocked = false,
}: Props) => {
    'use memo';
    const { t } = useTranslation();
    const stopText =
        replay.stopReason && STOP_REASONS.has(replay.stopReason)
            ? t(`activeRoast.replay.stop.${replay.stopReason}`)
            : undefined;
    const tpWait = resolveReplayTpWait({
        active: replay.active,
        nextEvent: replay.nextEvent,
        tpTime: replay.tpTime,
        confirmedTurningPoint: replay.confirmedTurningPoint,
    });
    const chrome = collapsedReplayTpChrome(replay.active, tpWait);
    const observationHold = replay.observationHold;
    const statusAttr = observationHold ? 'observation-hold' : (chrome ?? 'off');
    const disabledHint = replayDisabledHint(replay, t);

    return (
        <div className="flex shrink-0 flex-col gap-2">
            <label
                data-replay-status={statusAttr}
                title={t('activeRoast.replay.label')}
                className="group relative flex cursor-pointer items-center justify-between gap-2"
            >
                <span className="text-[11px] font-semibold uppercase tracking-wide text-muted">Replay</span>
                <Switch
                    aria-label={t('activeRoast.replay.label')}
                    checked={replay.active}
                    onCheckedChange={() => {
                        if (!commandsLocked) replay.toggle();
                    }}
                    disabled={commandsLocked || !replay.available || (!replay.active && replay.blocked)}
                />
                {disabledHint && (
                    <span
                        role="tooltip"
                        className="pointer-events-none absolute top-full left-0 right-0 z-10 mt-1 hidden rounded-md border border-border-subtle bg-surface-elevated p-2 text-[11px] leading-snug text-secondary group-hover:block"
                    >
                        {disabledHint}
                    </span>
                )}
            </label>

            <ReplayPanelMessages
                replay={replay}
                controlSteps={controlSteps}
                controlLimits={controlLimits}
                unit={unit}
                heaterUnit={heaterUnit}
                chrome={chrome}
                observationHold={observationHold}
                stopText={stopText}
                onEditHeat={onEditHeat}
            />
        </div>
    );
};

const ReplayPanelMessages = ({
    replay,
    controlSteps,
    controlLimits,
    unit,
    heaterUnit,
    chrome,
    observationHold,
    stopText,
    onEditHeat,
}: {
    replay: ReturnType<typeof useReplayControl>;
    controlSteps: NonNullable<Props['controlSteps']>;
    controlLimits?: Props['controlLimits'];
    unit: 'C' | 'F';
    heaterUnit?: string;
    chrome: ReturnType<typeof collapsedReplayTpChrome>;
    observationHold: boolean;
    stopText?: string;
    onEditHeat?: () => void;
}) => {
    const { t } = useTranslation();
    return (
        <>
            {/* <p className="text-[11px] leading-snug text-secondary">{t('activeRoast.replay.syncOnStart')}</p> */}

            {!replay.active && stopText && (
                <p className="text-[11px] leading-snug text-amber-600 dark:text-amber-500" role="status">
                    {stopText}
                </p>
            )}
            {onEditHeat && (
                <button
                    type="button"
                    onClick={onEditHeat}
                    className="w-full cursor-pointer rounded-lg border-none bg-surface py-1.5 text-[12px] font-medium text-primary transition-[opacity,scale] duration-150 ease-out hover:opacity-85 enabled:active:scale-[0.96] dark:bg-surface-elevated"
                >
                    {t('heaterEventsEditor.editHeat')}
                </button>
            )}

            {replay.active && observationHold && (
                <p className="text-[11px] leading-snug text-amber-600 dark:text-amber-500">
                    {t('activeRoast.replay.observationHold')}
                </p>
            )}
            {replay.active && replay.deliveryAttempt > 1 && (
                <p className="text-[11px] leading-snug text-amber-600 dark:text-amber-500" role="status">
                    {t('activeRoast.replay.deliveryRetry', {
                        attempt: replay.deliveryAttempt,
                        limit: HEATER_DELIVERY_LIMIT,
                    })}
                </p>
            )}
            {replay.active && !observationHold && isReplayTpHold(chrome) && (
                <p className="text-[11px] leading-snug text-amber-600 dark:text-amber-500">
                    {t(`activeRoast.replay.tp.${chrome}`)}
                </p>
            )}
            {chrome === 'running' &&
                !observationHold &&
                (replay.nextEvent && replay.nextEventTrigger ? (
                    <p className="font-inconsolata text-[13px] text-muted">
                        {t('activeRoast.replay.next', {
                            condition: formatReplayCondition(replay.nextEvent, replay.nextEventTrigger, unit),
                            heater: formatReplayHeater(replay.nextEvent.heater, heaterUnit),
                        })}
                    </p>
                ) : (
                    controlSteps.length === 0 && (
                        <p className="text-[11px] text-muted">{t('activeRoast.replay.done')}</p>
                    )
                ))}
            {chrome === 'running' &&
                !observationHold &&
                controlSteps.map(({ step, trigger }) => {
                    const controlUnit = controlLimits?.[step.role]?.unit;
                    return (
                        <p key={step.role} className="font-inconsolata text-[13px] text-muted">
                            {t('activeRoast.replay.nextControl', {
                                condition: formatReplayCondition(step, trigger, unit),
                                label: channelScaleLabel(t, step.role, controlUnit),
                                value: `${Number(step.value.toFixed(2))}${controlUnit ?? ''}`,
                            })}
                        </p>
                    );
                })}
        </>
    );
};
