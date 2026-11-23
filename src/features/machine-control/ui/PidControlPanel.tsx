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
            <label title="Preheat until Charge" className="flex cursor-pointer items-center justify-between gap-2">
                <span className="text-[11px] font-semibold uppercase tracking-wide text-muted">Auto Heat</span>
                <input
                    type="checkbox"
                    role="switch"
                    aria-label="Preheat until Charge"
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

            {(pid.loop || pid.engaged) && (
                <label className="flex items-center justify-between gap-2">
                    <span className="text-[12px] font-medium text-secondary">Target</span>
                    <span className="flex items-baseline gap-0.5 font-inconsolata text-[14px] text-primary">
                        <input
                            // 입력 중인 글자는 DOM이 든다. sv가 바뀌면(프로파일 변경·사이드카 값) 새 값으로 다시 그린다
                            key={pid.sv}
                            type="number"
                            inputMode="numeric"
                            min={pid.svMin}
                            max={pid.svMax}
                            step={1}
                            defaultValue={Math.round(pid.sv)}
                            aria-label="PID target temperature"
                            // 글자마다 보내면 "2"·"20"이 목표로 나간다. Enter·포커스 이탈에서 한 번만 보낸다
                            onKeyDown={(e) => {
                                if (e.key === 'Enter') e.currentTarget.blur();
                            }}
                            onBlur={(e) => {
                                const typed = Number(e.currentTarget.value);
                                const next = Math.round(Math.min(pid.svMax, Math.max(pid.svMin, typed)));
                                if (e.currentTarget.value === '' || !Number.isFinite(typed) || next === pid.sv) {
                                    e.currentTarget.value = String(Math.round(pid.sv));
                                    return;
                                }
                                void pid.commitSv(next);
                            }}
                            className="w-12 rounded-md border border-border-subtle bg-transparent px-1 py-0.5 text-right text-primary [appearance:textfield] focus-visible:outline-2 focus-visible:outline-primary [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
                        />
                        °C
                    </span>
                </label>
            )}

            {pid.engaged && (
                <div className="flex justify-between font-inconsolata text-[13px] text-muted">
                    <span>duty {pid.duty != null ? `${Math.round(pid.duty)}%` : '—'}</span>
                    <span>BT {pid.pv != null ? `${pid.pv.toFixed(1)}°C` : '—'}</span>
                </div>
            )}

            {/* 반복 중 Drop 뒤 BT 회복을 기다리는 동안 */}
            {pid.loopWaiting ? (
                <span className="text-[11px] font-medium text-amber-500">Waiting</span>
            ) : (
                pid.state !== 'off' && (
                    <span className={`text-[11px] font-medium ${STATE_COLOR[pid.state] ?? 'text-muted'}`}>
                        {STATE_LABEL[pid.state] ?? pid.state}
                    </span>
                )
            )}

            {/* fault는 토스트로 흘려보내지 않는다 — 화력이 멈춘 이유는 계속 보여야 한다 */}
            {pid.state === 'fault' && pid.error && <p className="text-[11px] leading-snug text-red-500">{pid.error}</p>}
        </div>
    );
};
