import type { PidRuntime } from '@entities/machine';

/**
 * BT가 목표보다 이만큼 낮아도 도달로 본다. 대기 PID는 적분 하한 때문에 목표보다
 * 조금 낮게 머물 수 있다. 히스토리 스코어카드의 투입 온도 밴드와 같은 값이다.
 */
export const HOPPER_TARGET_TOLERANCE_C = 2;

export type HopperReading = { target: number; pv: number | null };

/**
 * 호퍼 개방을 판정할 목표와 현재 온도. null이면 BT 조건 없이 구간 잠금만 적용한다.
 * 대기 PID가 돌면 그 목표와 PID가 쓰는 PV, 아니면 프로파일 투입 온도와 화면 BT.
 */
export const hopperReading = (
    pid: PidRuntime | null,
    liveBt: number | null,
    profileTargetC: number | null,
): HopperReading | null => {
    if (pid?.until === 'charge' && (pid.state === 'running' || pid.state === 'holding') && pid.sv != null) {
        return { target: pid.sv, pv: pid.pv };
    }
    if (profileTargetC == null) return null;
    return { target: profileTargetC, pv: liveBt };
};

export const hopperTargetReachedNow = (reading: HopperReading): boolean =>
    reading.pv != null && reading.pv >= reading.target - HOPPER_TARGET_TOLERANCE_C;
