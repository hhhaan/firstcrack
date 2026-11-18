import { Info } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { HEATER_DELIVERY_LIMIT } from '../lib/heaterDelivery';
import { formatReplayCondition, formatReplayHeater } from '../lib/replayDisplay';
import { collapsedReplayTpChrome, isReplayTpHold, resolveReplayTpWait } from '../lib/replayStatus';
import type { ReplayStopReason, useReplayControl } from '../model/useReplayControl';

interface Props {
    replay: ReturnType<typeof useReplayControl>;
    /** 표시 단위 — 내부 판정은 °C, 표시만 변환한다 */
    unit: 'C' | 'F';
    /** 기기 native 화력 단위. 없으면 % */
    heaterUnit?: string;
    onEditHeat?: () => void;
    /** Saved-curve review edits the record. Replay must not command the machine. */
    commandsLocked?: boolean;
}

// 'finished'는 배치 종료라 안내하지 않는다. 'pid'도 켜는 UI가 없어 안내하지 않는다.
// 맵에 없으면 렌더 생략. 중지는 useReplayControl이 그대로 한다.
const STOP_REASONS: ReadonlySet<ReplayStopReason> = new Set([
    'disconnected',
    'unwritable',
    'manual',
    'profileChanged',
    'timingGap',
    'writeFailed',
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

export const ReplayControlPanel = ({ replay, unit, heaterUnit, onEditHeat, commandsLocked = false }: Props) => {
    const { t } = useTranslation();
    const stopText =
        replay.stopReason === 'dischargeAttempted'
            ? t('heaterEventsEditor.dischargeHint')
            : replay.stopReason
              ? STOP_REASONS.has(replay.stopReason)
                  ? t(`activeRoast.replay.stop.${replay.stopReason}`)
                  : undefined
              : undefined;
    const tpWait = resolveReplayTpWait({
        active: replay.active,
        nextEvent: replay.nextEvent,
        tpTime: replay.tpTime,
        confirmedTurningPoint: replay.confirmedTurningPoint,
    });
    const chrome = collapsedReplayTpChrome(replay.active, tpWait);
    const observationHold = replay.observationHold;
    const holding = isReplayTpHold(chrome) || observationHold;
    const statusClass = holding
        ? 'text-amber-600 dark:text-amber-500'
        : chrome === 'running'
          ? 'text-emerald-500'
          : 'text-muted';
    const statusLabel = observationHold ? t('activeRoast.replay.standby') : replay.active ? 'On' : 'Off';
    const statusAttr = observationHold ? 'observation-hold' : (chrome ?? 'off');
    const disabledHint = replayDisabledHint(replay, t);

    return (
        <div className="flex shrink-0 flex-col gap-2">
            <div className="flex items-center justify-between">
                <span className="text-[11px] font-semibold uppercase tracking-wide text-muted">Replay</span>
                <span data-replay-status={statusAttr} className={`text-[11px] font-medium ${statusClass}`}>
                    {statusLabel}
                </span>
            </div>

            <label className="group relative flex cursor-pointer items-center gap-2">
                <input
                    type="checkbox"
                    checked={replay.active}
                    onChange={() => {
                        if (!commandsLocked) replay.toggle();
                    }}
                    disabled={commandsLocked || !replay.available || (!replay.active && replay.blocked)}
                    className="h-4 w-4 shrink-0 accent-[#111827] dark:accent-[#F2F2F2]"
                />
                <span className="text-[12px] text-secondary">{t('activeRoast.replay.label')}</span>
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
    unit,
    heaterUnit,
    chrome,
    observationHold,
    stopText,
    onEditHeat,
}: {
    replay: ReturnType<typeof useReplayControl>;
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

            {(!replay.active || replay.stopReason === 'dischargeAttempted') && stopText && (
                <p className="text-[11px] leading-snug text-amber-600 dark:text-amber-500" role="status">
                    {stopText}
                </p>
            )}
            {onEditHeat && (
                <button
                    type="button"
                    onClick={onEditHeat}
                    className="w-full cursor-pointer rounded-lg border-none bg-surface py-1.5 text-[12px] font-medium text-primary dark:bg-surface-elevated"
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
                replay.stopReason !== 'dischargeAttempted' &&
                !observationHold &&
                (replay.nextEvent && replay.nextEventTrigger ? (
                    <p className="font-inconsolata text-[13px] text-muted">
                        {t('activeRoast.replay.next', {
                            condition: formatReplayCondition(replay.nextEvent, replay.nextEventTrigger, unit),
                            heater:
                                replay.nextEvent.kind === 'discharge_open' || replay.nextEvent.kind === 'fill_open'
                                    ? t(
                                          replay.nextEvent.kind === 'fill_open'
                                              ? 'heaterEventsEditor.fillOpen'
                                              : 'heaterEventsEditor.dischargeOpen',
                                      )
                                    : formatReplayHeater(replay.nextEvent.heater, heaterUnit),
                        })}
                    </p>
                ) : (
                    <p className="text-[11px] text-muted">{t('activeRoast.replay.done')}</p>
                ))}

            {/* 상세 안내는 hover 툴팁으로 — 재생 내내 문단 2개가 패널을 차지하면 안 된다 */}
            {replay.active && (
                <div className="group relative flex items-center gap-1 text-[11px] text-amber-600 dark:text-amber-500">
                    <Info size={12} strokeWidth={2} className="shrink-0" />
                    <span>{t('activeRoast.replay.sliderLocked')}</span>
                    <span
                        role="tooltip"
                        className="pointer-events-none absolute bottom-full left-0 right-0 z-10 mb-1 hidden rounded-md border border-border-subtle bg-surface-elevated p-2 leading-snug text-secondary group-hover:block"
                    >
                        {t('activeRoast.replay.lockedHint')}
                    </span>
                </div>
            )}
        </>
    );
};
