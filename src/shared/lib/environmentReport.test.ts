// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';

const captureMessage = vi.fn();
const invoke = vi.fn();
vi.mock('@sentry/react', () => ({ captureMessage }));
vi.mock('@tauri-apps/api/core', () => ({ invoke }));
vi.mock('@tauri-apps/plugin-os', () => ({
    version: () => '15.3.1',
    arch: () => 'aarch64',
    locale: async () => 'ko-KR',
}));

const { reportEnvironmentDaily } = await import('./environmentReport');

describe('reportEnvironmentDaily', () => {
    beforeEach(() => {
        localStorage.clear();
        captureMessage.mockReset();
        invoke.mockReset();
        (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = {};
        Object.defineProperty(document, 'fonts', {
            configurable: true,
            value: Object.assign([], { load: async () => [] }),
        });
        window.matchMedia = vi.fn(() => ({ matches: false })) as unknown as typeof window.matchMedia;
    });

    it('sends once per local day with native values attached', async () => {
        invoke.mockResolvedValue({ webview_version: '20621.3.11', font_smoothing: null, monitors: [] });
        await reportEnvironmentDaily();
        await reportEnvironmentDaily();
        expect(captureMessage).toHaveBeenCalledTimes(1);
        const [, options] = captureMessage.mock.calls[0];
        expect(options.tags).toMatchObject({ event: 'environment_snapshot', 'os.release': '15.3.1' });
        expect(options.contexts.native.webview_version).toBe('20621.3.11');
    });

    it('retries on the next launch when collecting fails', async () => {
        invoke.mockRejectedValueOnce(new Error('no command'));
        await reportEnvironmentDaily();
        expect(captureMessage).not.toHaveBeenCalled();
        invoke.mockResolvedValue({ webview_version: 'x', font_smoothing: 2, monitors: [] });
        await reportEnvironmentDaily();
        expect(captureMessage).toHaveBeenCalledTimes(1);
    });
});
