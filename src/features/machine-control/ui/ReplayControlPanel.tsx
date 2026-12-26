import { Switch } from '@shared/ui/Switch';
import { useTranslation } from 'react-i18next';
import { collapsedReplayTpChrome, resolveReplayTpWait } from '../lib/replayStatus';
import type { ReplayStopReason, useReplayControl } from '../model/useReplayControl';

interface Props {
    replay: ReturnType<typeof useReplayControl>;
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

export const ReplayControlPanel = ({ replay, onEditHeat, commandsLocked = false }: Props) => {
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

            <ReplayPanelMessages replay={replay} stopText={stopText} onEditHeat={onEditHeat} />
        </div>
    );
};

const ReplayPanelMessages = ({
    replay,
    stopText,
    onEditHeat,
}: {
    replay: ReturnType<typeof useReplayControl>;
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
        </>
    );
};
