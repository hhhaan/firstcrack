// @vitest-environment jsdom
import { initRoasterFormParams, ROASTER_REGISTRY } from '@entities/machine';
import { openUrl } from '@tauri-apps/plugin-opener';
import { platform } from '@tauri-apps/plugin-os';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { beforeEach, expect, it, vi } from 'vitest';
import { DriverSettingsSection } from './DriverSettingsSection';

vi.mock('@tauri-apps/plugin-opener', () => ({ openUrl: vi.fn().mockResolvedValue(undefined) }));
vi.mock('@tauri-apps/plugin-os', () => ({ platform: vi.fn() }));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

beforeEach(() => vi.clearAllMocks());

it.each([
    { name: 'macOS', mac: true },
    { name: 'Windows', mac: false },
])('shows setup guidance and opens the OS guide: $name', async ({ mac }) => {
    vi.mocked(platform).mockReturnValue(mac ? 'macos' : 'windows');
    const container = document.createElement('div');
    const root = createRoot(container);
    const selectedDef = ROASTER_REGISTRY.phidget_tmp1101;
    try {
        await act(async () =>
            root.render(
                createElement(DriverSettingsSection, {
                    roasterPicker: null,
                    selectedDef,
                    isCustom: false,
                    params: initRoasterFormParams(selectedDef),
                    setParam: vi.fn(),
                    serialPorts: [],
                    networkHosts: [],
                    scanningNetwork: false,
                    scannedNetworkOnce: false,
                    showAddressMap: false,
                    addressFields: [],
                }),
            ),
        );
        expect(container.textContent).toContain('addMachine.phidgetSetupNotice');
        const guide = Array.from(container.querySelectorAll('button')).find(
            (button) => button.textContent === 'addMachine.phidgetDriverLink',
        );
        await act(async () => guide?.click());
        expect(openUrl).toHaveBeenCalledWith(`https://www.phidgets.com/docs/OS_-_${mac ? 'macOS' : 'Windows'}`);
    } finally {
        await act(async () => root.unmount());
    }
});
