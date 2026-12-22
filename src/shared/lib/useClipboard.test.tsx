/** @vitest-environment jsdom */
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useClipboard } from './useClipboard';

vi.mock('react-i18next', () => ({
    useTranslation: () => ({ t: (key: string) => (key === 'common.copyError' ? 'Could not copy.' : key) }),
}));

describe('useClipboard', () => {
    let root: Root;
    let clipboard: ReturnType<typeof useClipboard>;
    let unmounted: boolean;
    const host = document.createElement('div');
    const writeText = vi.fn<(text: string) => Promise<void>>();

    beforeEach(() => {
        vi.useFakeTimers();
        writeText.mockReset().mockResolvedValue(undefined);
        Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
        document.body.appendChild(host);
        root = createRoot(host);
        unmounted = false;
        const View = () => {
            clipboard = useClipboard();
            return null;
        };
        act(() => root.render(createElement(View)));
    });

    afterEach(() => {
        if (!unmounted) act(() => root.unmount());
        host.remove();
        vi.useRealTimers();
    });

    it('copies text and restarts the confirmation after each success', async () => {
        await act(() => clipboard.copy('first'));
        expect(writeText).toHaveBeenCalledWith('first');
        expect(clipboard.copied).toBe(true);
        act(() => vi.advanceTimersByTime(1000));
        await act(() => clipboard.copy('second'));
        act(() => vi.advanceTimersByTime(1000));
        expect(clipboard.copied).toBe(true);
        act(() => vi.advanceTimersByTime(500));
        expect(clipboard.copied).toBe(false);
    });

    it('shows a translated permission error and clears it after a successful retry', async () => {
        await act(() => clipboard.copy('first'));
        writeText.mockRejectedValueOnce(new DOMException('Permission denied', 'NotAllowedError'));
        await act(() => clipboard.copy('second'));
        expect(clipboard.copied).toBe(false);
        expect(clipboard.error).toBe('Could not copy.');
        expect(vi.getTimerCount()).toBe(0);
        await act(() => clipboard.copy('second'));
        expect(clipboard.copied).toBe(true);
        expect(clipboard.error).toBeNull();
    });

    it('handles unavailable clipboard access without rejecting', async () => {
        Object.defineProperty(navigator, 'clipboard', { configurable: true, value: undefined });
        await act(() => clipboard.copy('text'));
        expect(clipboard.copied).toBe(false);
        expect(clipboard.error).toBe('Could not copy.');
    });

    it('clears the confirmation timer on unmount', async () => {
        await act(() => clipboard.copy('text'));
        act(() => root.unmount());
        unmounted = true;
        expect(vi.getTimerCount()).toBe(0);
    });

    it('resets feedback when another invite or QR view opens', async () => {
        writeText.mockRejectedValueOnce(new Error('denied'));
        await act(() => clipboard.copy('text'));
        act(() => clipboard.reset());
        expect(clipboard.error).toBeNull();
        await act(() => clipboard.copy('text'));
        act(() => clipboard.reset());
        expect(clipboard.copied).toBe(false);
        expect(vi.getTimerCount()).toBe(0);
    });

    it('does not schedule a timer if copying finishes after unmount', async () => {
        let resolveCopy!: () => void;
        writeText.mockReturnValueOnce(
            new Promise<void>((resolve) => {
                resolveCopy = resolve;
            }),
        );
        const pending = clipboard.copy('text');
        act(() => root.unmount());
        unmounted = true;
        await act(async () => {
            resolveCopy();
            await pending;
        });
        expect(vi.getTimerCount()).toBe(0);
    });
});
