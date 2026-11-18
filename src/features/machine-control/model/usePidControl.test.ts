// @vitest-environment jsdom

import type { PidCapability, PidRuntime } from '@entities/machine';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@shared/lib/sidecar', () => ({
    sidecar: {
        pidOn: vi.fn(),
        pidOff: vi.fn(),
        pidSetSv: vi.fn(),
    },
}));
vi.mock('@shared/lib/logger', () => ({
    logger: { capture: vi.fn(), error: vi.fn(), warn: vi.fn(), debug: vi.fn(), log: vi.fn(), info: vi.fn() },
}));
vi.mock('@shared/store/toast', () => ({
    useToastStore: { getState: () => ({ show: vi.fn() }) },
}));

import { logger } from '@shared/lib/logger';
import { sidecar } from '@shared/lib/sidecar';
import { LOOP_RESUME_MAX_WAIT_MS, pidRelease, usePidControl } from './usePidControl';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const pidOff = vi.mocked(sidecar.pidOff);
const pidOn = vi.mocked(sidecar.pidOn);
const capture = vi.mocked(logger.capture);

const CAP: PidCapability = { supported: true, sv_min: 50, sv_max: 250 };

const runtime = (
    state: PidRuntime['state'],
    error: string | null = null,
    until: PidRuntime['until'] = 'drop',
): PidRuntime => ({
    state,
    until,
    sv: 200,
    duty: 50,
    pv: 180,
    p: 0,
    i: 0,
    d: 0,
    error,
});

const renderPid = async (props: Parameters<typeof usePidControl>[0]) => {
    const root = createRoot(document.createElement('div'));
    let latest!: ReturnType<typeof usePidControl>;
    const Probe = ({ p }: { p: Parameters<typeof usePidControl>[0] }) => {
        latest = usePidControl(p);
        return null;
    };
    const rerender = (p: Parameters<typeof usePidControl>[0]) =>
        act(async () => root.render(createElement(Probe, { p })));
    await rerender(props);
    return { get: () => latest, rerender, unmount: () => act(() => root.unmount()) };
};

const base = {
    sidecarConnected: true,
    capability: CAP,
    dropBehavior: 'zero' as const,
    roasting: false,
    chargeOriginMs: null,
    liveBt: null,
    startAllowed: false,
    defaultSvC: null,
};

const offResponse = { ok: true, pid: runtime('off') } as Awaited<ReturnType<typeof sidecar.pidOff>>;

describe('usePidControl DROP 자동 해제 (#269)', () => {
    beforeEach(() => {
        vi.useFakeTimers();
        pidOff.mockReset();
        capture.mockReset();
    });
    afterEach(() => {
        vi.useRealTimers();
    });

    it('배출 후 running이면 즉시 해제한다', async () => {
        pidOff.mockResolvedValue({ ok: true, pid: runtime('off') } as Awaited<ReturnType<typeof sidecar.pidOff>>);
        const hook = await renderPid({ ...base, runtime: runtime('running'), roastFinished: true });
        await act(async () => {
            await vi.advanceTimersByTimeAsync(0);
        });
        expect(pidOff).toHaveBeenCalledTimes(1);
        expect(pidOff).toHaveBeenCalledWith('zero');
        hook.unmount();
    });

    it('safe-off 실패 시 OFF로 축소하지 않고 재시도한다', async () => {
        pidOff.mockRejectedValue(new Error('PLC unreachable'));
        const hook = await renderPid({ ...base, runtime: runtime('running'), roastFinished: true });
        await act(async () => {
            await vi.advanceTimersByTimeAsync(0);
        });
        expect(pidOff).toHaveBeenCalledTimes(1);
        expect(capture).toHaveBeenCalledTimes(1);

        await act(async () => {
            await vi.advanceTimersByTimeAsync(4999);
        });
        expect(pidOff).toHaveBeenCalledTimes(1);

        pidOff.mockResolvedValue({ ok: true, pid: runtime('off') } as Awaited<ReturnType<typeof sidecar.pidOff>>);
        await act(async () => {
            await vi.advanceTimersByTimeAsync(1);
        });
        expect(pidOff).toHaveBeenCalledTimes(2);
        expect(capture).toHaveBeenCalledTimes(1);
        hook.unmount();
    });

    it('FAULT 상태에서도 자동 해제를 재시도한다', async () => {
        pidOff.mockRejectedValue(new Error('PLC unreachable'));
        const hook = await renderPid({
            ...base,
            runtime: runtime('fault', 'PID 해제 중 화력을 쓰지 못했습니다'),
            roastFinished: true,
        });
        await act(async () => {
            await vi.advanceTimersByTimeAsync(0);
        });
        expect(pidOff).toHaveBeenCalledTimes(1);
        hook.unmount();
    });

    it('연결이 없으면 해제 요청을 보내지 않는다', async () => {
        const hook = await renderPid({
            ...base,
            sidecarConnected: false,
            runtime: runtime('running'),
            roastFinished: true,
        });
        await act(async () => {
            await vi.advanceTimersByTimeAsync(10_000);
        });
        expect(pidOff).not.toHaveBeenCalled();
        hook.unmount();
    });
});

describe('pidRelease', () => {
    it.each([
        ['drop', 'running', false, true, 'zero'],
        ['drop', 'running', true, false, null],
        ['drop', 'fault', false, true, 'zero'],
        ['drop', 'off', false, true, null],
        ['charge', 'running', false, true, null],
        ['charge', 'holding', false, false, null],
        ['charge', 'running', true, false, 'charge'],
        ['charge', 'fault', true, true, 'charge'],
        ['charge', 'fault', false, true, 'zero'],
        ['charge', 'fault', false, false, 'zero'],
        ['charge', 'off', true, false, null],
    ] as const)(
        'until=%s state=%s roasting=%s roastFinished=%s -> %s',
        (until, state, roasting, roastFinished, expected) => {
            expect(pidRelease({ until, state, roasting, roastFinished, dropBehavior: 'zero' })).toBe(expected);
        },
    );
});

describe('usePidControl wait PID', () => {
    beforeEach(() => {
        vi.useFakeTimers();
        vi.setSystemTime(100_000);
        pidOff.mockReset();
        pidOn.mockReset();
        capture.mockReset();
    });
    afterEach(() => {
        vi.useRealTimers();
    });

    it('leaves a running wait PID alone through Drop and the wait', async () => {
        const hook = await renderPid({ ...base, runtime: runtime('running', null, 'charge'), roastFinished: true });
        await act(async () => {
            await vi.advanceTimersByTimeAsync(20_000);
        });
        expect(pidOff).not.toHaveBeenCalled();
        hook.unmount();
    });

    it('releases at Charge with the time since the beans entered and retries after 5 s', async () => {
        pidOff.mockRejectedValueOnce(new Error('PLC unreachable'));
        const wait = { ...base, runtime: runtime('running', null, 'charge'), roastFinished: true };
        const hook = await renderPid(wait);
        await hook.rerender({ ...wait, roastFinished: false, roasting: true, chargeOriginMs: 92_600 });
        await act(async () => {
            await vi.advanceTimersByTimeAsync(0);
        });
        expect(pidOff.mock.calls).toEqual([['charge', 7.4]]);

        pidOff.mockResolvedValue(offResponse);
        await act(async () => {
            await vi.advanceTimersByTimeAsync(4999);
        });
        expect(pidOff).toHaveBeenCalledTimes(1);
        await act(async () => {
            await vi.advanceTimersByTimeAsync(1);
        });
        expect(pidOff.mock.calls[1]).toEqual(['charge', 12.4]);
        hook.unmount();
    });

    it('sends age 0 when the Charge origin is unknown', async () => {
        pidOff.mockResolvedValue(offResponse);
        const hook = await renderPid({
            ...base,
            runtime: runtime('running', null, 'charge'),
            roastFinished: false,
            roasting: true,
        });
        await act(async () => {
            await vi.advanceTimersByTimeAsync(0);
        });
        expect(pidOff.mock.calls).toEqual([['charge', 0]]);
        hook.unmount();
    });

    it('a drop PID at Drop still releases with the drop behavior', async () => {
        pidOff.mockResolvedValue(offResponse);
        const hook = await renderPid({
            ...base,
            dropBehavior: 'hold',
            runtime: runtime('running'),
            roastFinished: false,
            roasting: true,
        });
        await act(async () => {
            await vi.advanceTimersByTimeAsync(10_000);
        });
        expect(pidOff).not.toHaveBeenCalled();
        await hook.rerender({ ...base, dropBehavior: 'hold', runtime: runtime('running'), roastFinished: true });
        await act(async () => {
            await vi.advanceTimersByTimeAsync(0);
        });
        expect(pidOff.mock.calls).toEqual([['hold']]);
        hook.unmount();
    });

    it('turnOn starts a wait PID and does nothing while roasting', async () => {
        pidOn.mockResolvedValue({ ok: true, pid: runtime('running', null, 'charge') });
        const hook = await renderPid({ ...base, runtime: null, roastFinished: false, roasting: true });
        expect(hook.get().startable).toBe(false);
        await act(async () => hook.get().turnOn());
        expect(pidOn).not.toHaveBeenCalled();

        await hook.rerender({ ...base, runtime: null, roastFinished: true, roasting: false });
        expect(hook.get().startable).toBe(true);
        await act(async () => hook.get().turnOn());
        expect(pidOn.mock.calls).toEqual([[200, 'charge']]);
        hook.unmount();
    });
});

describe('usePidControl 반복', () => {
    const onResponse = { ok: true, pid: runtime('running', null, 'charge') } as Awaited<
        ReturnType<typeof sidecar.pidOn>
    >;
    const wait = { ...base, runtime: null, roastFinished: false, startAllowed: true, liveBt: 180 };
    beforeEach(() => {
        vi.useFakeTimers();
        pidOn.mockReset();
        pidOff.mockReset();
        pidOn.mockResolvedValue(onResponse);
        pidOff.mockResolvedValue(offResponse);
    });
    afterEach(() => {
        vi.useRealTimers();
    });

    it('체크하면 대기 중에 바로 켜고, 권한이 없으면 켜지 않는다', async () => {
        const hook = await renderPid({ ...wait, startAllowed: false });
        await act(async () => hook.get().toggleLoop(true));
        expect(pidOn).not.toHaveBeenCalled();
        await hook.rerender({ ...wait });
        expect(pidOn.mock.calls).toEqual([[200, 'charge']]);
        hook.unmount();
    });

    it('로스팅 중에는 켜지 않고, Drop 뒤 BT가 바닥에서 5°C 오르면 다시 켠다', async () => {
        const roast = { ...wait, roasting: true };
        const hook = await renderPid(roast);
        await act(async () => hook.get().toggleLoop(true));
        expect(pidOn).not.toHaveBeenCalled();
        const dropped = { ...wait, roastFinished: true };
        await hook.rerender({ ...dropped, liveBt: 200 });
        await hook.rerender({ ...dropped, liveBt: 146 });
        await hook.rerender({ ...dropped, liveBt: 150 });
        expect(pidOn).not.toHaveBeenCalled();
        expect(hook.get().loopWaiting).toBe(true);
        await hook.rerender({ ...dropped, liveBt: 151 });
        expect(pidOn).toHaveBeenCalledTimes(1);
        hook.unmount();
    });

    it('BT가 계속 떨어지기만 해도 Drop 3분 뒤에는 켠다', async () => {
        const hook = await renderPid({ ...wait, roasting: true });
        await act(async () => hook.get().toggleLoop(true));
        await hook.rerender({ ...wait, roastFinished: true, liveBt: 190 });
        await hook.rerender({ ...wait, roastFinished: true, liveBt: 120 });
        await act(async () => {
            await vi.advanceTimersByTimeAsync(LOOP_RESUME_MAX_WAIT_MS - 1);
        });
        expect(pidOn).not.toHaveBeenCalled();
        await act(async () => {
            await vi.advanceTimersByTimeAsync(1);
        });
        expect(pidOn).toHaveBeenCalledTimes(1);
        hook.unmount();
    });

    it('저장으로 roastFinished가 풀려도 Drop의 회복 대기 마감은 유지한다', async () => {
        const hook = await renderPid({ ...wait, roasting: true });
        await act(async () => hook.get().toggleLoop(true));
        await hook.rerender({ ...wait, roastFinished: true, liveBt: 190 });
        await act(async () => {
            await vi.advanceTimersByTimeAsync(60_000);
        });
        await hook.rerender({ ...wait, roastFinished: false, liveBt: 120 });
        await act(async () => {
            await vi.advanceTimersByTimeAsync(LOOP_RESUME_MAX_WAIT_MS - 60_000 - 1);
        });
        expect(pidOn).not.toHaveBeenCalled();
        expect(hook.get().loopWaiting).toBe(true);
        await act(async () => {
            await vi.advanceTimersByTimeAsync(1);
        });
        expect(pidOn).toHaveBeenCalledTimes(1);
        hook.unmount();
    });

    it('다음 Drop은 회복 마감을 다시 잡고 unmount는 타이머를 정리한다', async () => {
        const hook = await renderPid({ ...wait, roasting: true });
        await act(async () => hook.get().toggleLoop(true));
        await hook.rerender({ ...wait, roastFinished: true, liveBt: 190 });
        await act(async () => {
            await vi.advanceTimersByTimeAsync(60_000);
        });
        await hook.rerender({ ...wait, roasting: true, liveBt: 120 });
        await hook.rerender({ ...wait, roastFinished: true, liveBt: 120 });
        await act(async () => {
            await vi.advanceTimersByTimeAsync(LOOP_RESUME_MAX_WAIT_MS - 1);
        });
        expect(pidOn).not.toHaveBeenCalled();
        expect(hook.get().loopWaiting).toBe(true);
        expect(vi.getTimerCount()).toBe(1);
        hook.unmount();
        expect(vi.getTimerCount()).toBe(0);
    });

    it('FAULT는 반복을 끄고, 켜기에 실패해도 반복을 끈다', async () => {
        const hook = await renderPid(wait);
        await act(async () => hook.get().toggleLoop(true));
        await hook.rerender({ ...wait, runtime: runtime('fault', 'BT 안전 상한', 'charge') });
        expect(hook.get().loop).toBe(false);
        hook.unmount();

        pidOn.mockReset();
        pidOn.mockRejectedValue(new Error('409'));
        const failing = await renderPid(wait);
        await act(async () => failing.get().toggleLoop(true));
        await act(async () => {
            await vi.advanceTimersByTimeAsync(0);
        });
        expect(pidOn).toHaveBeenCalledTimes(1);
        expect(failing.get().loop).toBe(false);
        failing.unmount();
    });

    it('체크를 풀면 켜져 있던 대기 PID를 설정된 방식으로 끈다', async () => {
        const hook = await renderPid({ ...wait, runtime: runtime('running', null, 'charge') });
        await act(async () => hook.get().toggleLoop(true));
        await act(async () => hook.get().toggleLoop(false));
        expect(pidOff).toHaveBeenCalledWith('zero');
        hook.unmount();
    });
});

describe('usePidControl 기본 목표', () => {
    it('기본값은 defaultSvC(범위 클램프), 없으면 200, 사용자가 정하면 유지', async () => {
        const props = { ...base, runtime: null, roastFinished: false };
        const a = await renderPid({ ...props, defaultSvC: 185.4 });
        expect(a.get().sv).toBe(185);
        await a.rerender({ ...props, defaultSvC: 400 });
        expect(a.get().sv).toBe(250);
        await a.rerender({ ...props, defaultSvC: null });
        expect(a.get().sv).toBe(200);
        await a.rerender({ ...props, defaultSvC: 190 });
        await act(async () => a.get().previewSv(170));
        expect(a.get().sv).toBe(170);
        await a.unmount();
    });
});
