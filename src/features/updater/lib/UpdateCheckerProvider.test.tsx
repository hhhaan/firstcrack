// @vitest-environment jsdom

import { captureActionable } from '@shared/lib/sentry';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import tauriConf from '../../../../src-tauri/tauri.conf.json';
import { UpdateCheckerProvider, useUpdater } from './UpdateCheckerProvider';
import type { UseUpdateCheckerReturn } from './useUpdateChecker';

const native = vi.hoisted(() => ({
    check: vi.fn(),
    platform: vi.fn(() => 'macos'),
    invoke: vi.fn((cmd: string) =>
        cmd === 'macos_app_is_in_applications' ? Promise.resolve(true) : Promise.resolve(undefined),
    ),
}));

vi.mock('@tauri-apps/plugin-updater', () => ({ check: native.check }));
vi.mock('@tauri-apps/plugin-os', () => ({ platform: native.platform }));
vi.mock('@tauri-apps/api/core', () => ({ invoke: native.invoke }));
vi.mock('@shared/lib/logger', () => ({ logger: { capture: vi.fn() } }));
vi.mock('@shared/lib/sentry', () => ({ captureActionable: vi.fn() }));
vi.mock('@sentry/react', () => ({ captureMessage: vi.fn(), captureException: vi.fn() }));

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe('UpdateCheckerProvider', () => {
    let root: Root;
    let container: HTMLDivElement;
    let checker: UseUpdateCheckerReturn | undefined;

    function Consumer() {
        checker = useUpdater();
        return null;
    }

    const api = () => {
        if (!checker) throw new Error('Updater did not mount');
        return checker;
    };

    const renderProvider = async (autoDownload = true) => {
        await act(async () =>
            root.render(
                <UpdateCheckerProvider autoDownload={autoDownload}>
                    <Consumer />
                </UpdateCheckerProvider>,
            ),
        );
    };

    const update = () => ({
        version: '1.4.0',
        currentVersion: '1.3.3',
        download: vi.fn().mockResolvedValue(undefined),
        downloadAndInstall: vi.fn().mockResolvedValue(undefined),
        install: vi.fn().mockResolvedValue(undefined),
    });

    beforeEach(async () => {
        vi.useFakeTimers();
        vi.stubEnv('DEV', false);
        vi.clearAllMocks();
        native.invoke.mockImplementation((cmd: string) =>
            cmd === 'macos_app_is_in_applications' ? Promise.resolve(true) : Promise.resolve(undefined),
        );
        native.platform.mockReturnValue('macos');
        native.check.mockResolvedValue(null);
        localStorage.clear();
        checker = undefined;
        container = document.createElement('div');
        root = createRoot(container);
        await renderProvider();
    });

    afterEach(() => {
        act(() => root.unmount());
        vi.useRealTimers();
        vi.unstubAllEnvs();
    });

    it('checks on startup and every four hours, downloading once without installing', async () => {
        expect(native.check).toHaveBeenCalledOnce();
        expect(native.check).toHaveBeenCalledWith();
        const available = update();
        native.check.mockResolvedValue(available);

        await act(async () => vi.advanceTimersByTimeAsync(4 * 60 * 60 * 1000));

        expect(native.check).toHaveBeenCalledTimes(2);
        expect(available.download).toHaveBeenCalledOnce();
        expect(available.downloadAndInstall).not.toHaveBeenCalled();
        expect(available.install).not.toHaveBeenCalled();
        expect(api().state.status).toBe('ready');
        await act(async () => vi.advanceTimersByTimeAsync(4 * 60 * 60 * 1000));
        expect(native.check).toHaveBeenCalledTimes(2);
        expect(available.download).toHaveBeenCalledOnce();
        expect(available.install).not.toHaveBeenCalled();
    });

    it.each(['macos', 'windows'])('downloads automatically on %s startup without installing', async (os) => {
        act(() => root.unmount());
        root = createRoot(container);
        const available = update();
        native.platform.mockReturnValue(os);
        native.check.mockResolvedValue(available);
        await renderProvider();
        expect(api().state.status).toBe('ready');
        expect(available.download).toHaveBeenCalledOnce();
        expect(available.downloadAndInstall).not.toHaveBeenCalled();
        expect(available.install).not.toHaveBeenCalled();
        expect(native.invoke).not.toHaveBeenCalled();
    });

    it('keeps checking while automatic downloads are deferred and downloads when allowed', async () => {
        const available = update();
        native.check.mockResolvedValue(available);

        await renderProvider(false);
        await act(async () => vi.advanceTimersByTimeAsync(4 * 60 * 60 * 1000));

        expect(native.check).toHaveBeenCalledTimes(3);
        expect(api().state.status).toBe('available');
        expect(available.download).not.toHaveBeenCalled();
        expect(available.install).not.toHaveBeenCalled();

        await renderProvider();

        expect(api().state.status).toBe('ready');
        expect(available.download).toHaveBeenCalledOnce();
        expect(available.install).not.toHaveBeenCalled();
        expect(native.invoke).not.toHaveBeenCalled();
    });

    it.each(['macos', 'windows'])('checks manually and reuses the %s update path', async (os) => {
        native.platform.mockReturnValue(os);
        const available = update();
        native.check.mockResolvedValue(available);

        await act(async () => api().checkForUpdate());

        expect(native.check).toHaveBeenCalledWith();
        expect(api().state).toMatchObject({ status: 'available', version: '1.4.0' });
        expect(available.download).not.toHaveBeenCalled();
        expect(available.downloadAndInstall).not.toHaveBeenCalled();

        await act(async () => api().checkAndDownload());

        expect(api().state.status).toBe('ready');
        expect(available.download).toHaveBeenCalledOnce();
        expect(available.downloadAndInstall).not.toHaveBeenCalled();
        expect(available.install).not.toHaveBeenCalled();

        await act(async () => api().applyAndRelaunch());

        expect(available.install).toHaveBeenCalledOnce();
        if (os === 'windows') {
            expect(native.invoke).not.toHaveBeenCalled();
        } else {
            expect(native.invoke).toHaveBeenCalledWith('relaunch_for_update');
        }
    });

    it('does not relaunch when installation fails', async () => {
        const available = update();
        available.install.mockRejectedValue(new Error('Installation failed'));
        native.check.mockResolvedValue(available);
        await act(async () => api().checkAndDownload());
        await act(async () => api().applyAndRelaunch());
        expect(api().state).toMatchObject({ status: 'error', error: 'Installation failed' });
        expect(native.invoke).toHaveBeenCalledWith('macos_app_is_in_applications');
        expect(native.invoke).not.toHaveBeenCalledWith('relaunch_for_update');
    });

    it('maps EROFS outside Applications to updater.notInApplications', async () => {
        const available = update();
        available.install.mockRejectedValue(new Error('Read-only file system (os error 30)'));
        native.check.mockResolvedValue(available);
        native.invoke.mockImplementation((cmd: string) =>
            cmd === 'macos_app_is_in_applications' ? Promise.resolve(false) : Promise.resolve(undefined),
        );
        await act(async () => api().checkAndDownload());
        await act(async () => api().applyAndRelaunch());
        expect(api().state).toMatchObject({ status: 'error', error: 'updater.notInApplications' });
        expect(captureActionable).toHaveBeenCalled();
        const [err, opts] = vi.mocked(captureActionable).mock.calls.at(-1) ?? [];
        expect(err).toBeInstanceOf(Error);
        expect(opts).toMatchObject({
            tags: { feature: 'updater', 'updater.hint': 'not_in_applications' },
            extra: expect.objectContaining({
                context: 'relaunch_for_update',
                macos_app_in_applications: false,
                not_in_applications_hint: true,
            }),
        });
    });

    it('reports the installed version as current when no update exists', async () => {
        await act(async () => api().checkForUpdate());
        expect(api().state).toMatchObject({ status: 'current', version: null });
    });

    it('stops periodic checks when unmounted', async () => {
        act(() => root.unmount());
        root = createRoot(container);
        await vi.advanceTimersByTimeAsync(4 * 60 * 60 * 1000);
        expect(native.check).toHaveBeenCalledOnce();
    });
});

// R2 latest.json 롤백은 낮은 버전 설치에 기댄다. updater 2.12부터 JS check() 인자는 무시되고 이 설정만 읽힌다.
it('lets an older latest.json version install so R2 rollback works', () => {
    expect(tauriConf.plugins.updater.allowDowngrades).toBe(true);
});
