import type { usePidControl } from '../model/usePidControl';

const STATE_LABEL: Record<string, string> = {
    off: 'Off',
    running: 'Running',
    holding: 'Holding',
    fault: 'Fault',
};

const STATE_COLOR: Record<string, string> = {
    off: 'text-muted',
    running: 'text-emerald-500',
    holding: 'text-amber-500',
    fault: 'text-red-500',
};

interface Props {
    /** 부모(MachineControlPanel)가 소유한 PID 상태 — 훅을 여기서 부르면 패널이
     * 숨겨질 때 DROP 자동 해제 effect까지 언마운트된다(#269). */
    pid: ReturnType<typeof usePidControl>;
    /** Replay가 히터를 잡고 있는 동안 PID 켜기 차단 — 히터 소유권은 하나 (#300) */
    replayActive: boolean;
}

/**
 * 소프트웨어 PID 패널 — 기본 OFF, 켜려면 명시적 조작이 필요하다.
 *
 * PID를 지원하지 않는 머신(게인이나 heater 쓰기 맵이 없는 경우)에서는 렌더하지 않는다.
 */
export const PidControlPanel = ({ pid, replayActive }: Props) => {
    if (!pid.supported) return null;

    return (
        <div className="flex shrink-0 flex-col gap-2">
            <div className="flex items-center justify-between">
                <span className="text-[11px] font-semibold uppercase tracking-wide text-muted">Auto Heat (PID)</span>
                {/* 반복 중 Drop 뒤 BT 회복을 기다리는 동안 */}
                {pid.loopWaiting ? (
                    <span className="text-[11px] font-medium text-amber-500">Waiting</span>
                ) : (
                    <span className={`text-[11px] font-medium ${STATE_COLOR[pid.state] ?? 'text-muted'}`}>
                        {STATE_LABEL[pid.state] ?? pid.state}
                    </span>
                )}
            </div>

            <label className="flex cursor-pointer items-center justify-between gap-2">
                <span className="min-w-0 truncate text-[12px] font-medium text-secondary">Preheat until Charge</span>
                <input
                    type="checkbox"
                    role="switch"
                    // 체크 = 반복. 취소할 때까지 배치마다 대기 중에 켜지고 Charge에서 놓인다.
                    // 앱 재시작 등으로 반복 없이 돌고 있는 PID도 체크로 보여야 풀어서 끌 수 있다.
                    checked={pid.loop || pid.engaged}
                    aria-checked={pid.loop || pid.engaged}
                    // Replay가 히터를 잡고 있는 동안 새로 켜지 않는다. 끄기는 언제나 된다.
                    disabled={pid.busy || (!pid.loop && replayActive)}
                    onChange={(e) => pid.toggleLoop(e.target.checked)}
                    className="relative h-5 w-9 shrink-0 cursor-pointer appearance-none rounded-full bg-primary/15 transition-colors checked:bg-primary before:absolute before:left-0.5 before:top-0.5 before:h-4 before:w-4 before:rounded-full before:bg-main-bg before:transition-transform checked:before:translate-x-4 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary disabled:cursor-not-allowed disabled:opacity-40 forced-colors:appearance-auto"
                />
            </label>

            <div className="flex flex-col gap-1">
                <div className="flex items-baseline justify-between">
                    <span className="text-[12px] font-medium text-secondary">Target</span>
                    <span className="font-inconsolata text-[14px] text-primary">{Math.round(pid.sv)}°C</span>
                </div>
                <input
                    type="range"
                    min={pid.svMin}
                    max={pid.svMax}
                    step={1}
                    value={pid.sv}
                    aria-label="PID target temperature"
                    // 드래그 중에는 화면만 갱신하고, 손을 뗄 때 한 번만 머신에 보낸다
                    onChange={(e) => pid.previewSv(Number(e.target.value))}
                    onPointerUp={(e) => void pid.commitSv(Number(e.currentTarget.value))}
                    // 드래그 취소·포커스 이탈·AT 입력에서도 마지막 값이 나가야 한다 (#269)
                    onLostPointerCapture={(e) => void pid.commitSv(Number(e.currentTarget.value))}
                    onPointerCancel={(e) => void pid.commitSv(Number(e.currentTarget.value))}
                    onBlur={(e) => void pid.commitSv(Number(e.currentTarget.value))}
                    onKeyUp={(e) => void pid.commitSv(Number(e.currentTarget.value))}
                    className="w-full accent-[#111827] dark:accent-[#F2F2F2]"
                />
            </div>

            {pid.engaged && (
                <div className="flex justify-between font-inconsolata text-[13px] text-muted">
                    <span>duty {pid.duty != null ? `${Math.round(pid.duty)}%` : '—'}</span>
                    <span>BT {pid.pv != null ? `${pid.pv.toFixed(1)}°C` : '—'}</span>
                </div>
            )}

            {/* fault는 토스트로 흘려보내지 않는다 — 화력이 멈춘 이유는 계속 보여야 한다 */}
            {pid.state === 'fault' && pid.error && <p className="text-[11px] leading-snug text-red-500">{pid.error}</p>}
        </div>
    );
};
