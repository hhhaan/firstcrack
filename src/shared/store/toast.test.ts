import { afterEach, expect, it, vi } from 'vitest';
import { useToastStore } from './toast';

afterEach(() => {
    for (const toast of useToastStore.getState().toasts) useToastStore.getState().dismiss(toast.id);
    vi.useRealTimers();
});

it('waits for the remaining display time after a paused toast resumes', () => {
    vi.useFakeTimers();
    vi.setSystemTime(0);
    useToastStore.getState().show('동기화 대기', 'info');
    const [toast] = useToastStore.getState().toasts;
    expect(toast?.tone).toBe('info');
    if (!toast) throw new Error('Toast was not created');

    vi.advanceTimersByTime(2_000);
    useToastStore.getState().pause(toast.id);
    vi.advanceTimersByTime(10_000);
    expect(useToastStore.getState().toasts).toHaveLength(1);

    useToastStore.getState().resume(toast.id);
    vi.advanceTimersByTime(3_999);
    expect(useToastStore.getState().toasts).toHaveLength(1);
    vi.advanceTimersByTime(1);
    expect(useToastStore.getState().toasts).toHaveLength(0);
});

it('keeps failures on screen when passing messages arrive', () => {
    const { show } = useToastStore.getState();
    const messages = () => useToastStore.getState().toasts.map((toast) => toast.message);
    show('저장 실패');
    show('투입 5분 후', 'info');
    show('1차 크랙 1분 전', 'info');
    show('배출 1분 전', 'info');
    expect(messages()).toEqual(['저장 실패', '1차 크랙 1분 전', '배출 1분 전']);
    show('전송 실패');
    show('연결 실패');
    show('배출 5분 후', 'info');
    expect(messages()).toEqual(['저장 실패', '전송 실패', '연결 실패', '배출 5분 후']);
    show('가스 차단 미확인');
    expect(messages()).toEqual(['저장 실패', '전송 실패', '연결 실패', '가스 차단 미확인']);
});
