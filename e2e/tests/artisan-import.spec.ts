import type { Page } from '@playwright/test';
import type { ArtisanSettingsSnapshot } from '../../src/shared/types/artisan';
import { chooseSelect, expect, test } from '../fixtures/app';
import { installPersistentStore } from '../fixtures/persistent-store';
import { mockTauriCommand } from '../fixtures/tauri-stub';

test.use({ userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)' });

const snapshot = (version: string | null = '4.2.0'): ArtisanSettingsSnapshot => ({
    status: 'found',
    source: { product: 'Artisan', version, sourceId: 'native' },
    settings: {
        'Device/id': 29,
        Mode: 'C',
        'Modbus/type': 3,
        'Modbus/host': '192.0.2.20',
        'Modbus/port': 502,
        'Modbus/input1deviceId': 1,
        'Modbus/input1register': 1000,
        'Modbus/input1code': 4,
        'Modbus/input1div': 1,
        'Modbus/input2deviceId': 1,
        'Modbus/input2register': 1001,
        'Modbus/input2code': 4,
        'Axis/ymin': 50,
        'Axis/ymax': 250,
        'Axis/xmin': 0,
        'Axis/xmax': 720,
        Colors: { bt: '#44a56b' },
    },
});

const openImporter = async (page: Page) => {
    await page.reload();
    await expect(page.getByTestId('app-sidebar')).toBeVisible();
    await page.getByRole('button', { name: 'Settings', exact: true }).click();
    const settings = page.getByTestId('settings-page');
    await settings.getByRole('searchbox', { name: 'Search settings', exact: true }).fill('Artisan');
    await chooseSelect(settings.getByRole('combobox', { name: 'Import from', exact: true }), 'Artisan');
    await expect(settings.getByRole('heading', { name: 'Import Artisan settings', exact: true })).toBeVisible();
    return settings;
};

test('imports Artisan machine and graph settings once without connecting hardware', async ({
    authedPage: page,
}, testInfo) => {
    let connections = 0;
    await mockTauriCommand(page, 'read_artisan_settings', snapshot);
    await page.route('http://127.0.0.1:9999/connect', async (route) => {
        connections += 1;
        return route.abort();
    });
    await installPersistentStore(page);
    let settings = await openImporter(page);
    await expect(settings.getByText('Artisan settings found.', { exact: true })).toBeVisible();
    await expect(settings.getByRole('checkbox', { name: /Artisan Modbus/ })).not.toBeChecked();
    await settings.getByRole('checkbox', { name: /Artisan Modbus/ }).check();
    await settings.getByRole('button', { name: 'Import 1 machine and graph', exact: true }).click();
    await expect(settings.getByText('Selected settings imported.', { exact: true })).toBeVisible();
    expect(connections).toBe(0);
    const machineState = await page.evaluate(() => JSON.parse(localStorage.getItem('fc_machines') ?? '{}'));
    expect(machineState.state.machines).toHaveLength(1);
    expect(machineState.state.machines[0]).toMatchObject({
        importSource: { product: 'Artisan', sourceId: 'native' },
        protocol: 'modbus',
        connectionParams: {
            mode: 'tcp',
            host: '192.0.2.20',
            port: 502,
            modbus_registers: {
                BT: { register: 1000, func: 4, unit_id: 1, div: 1, signed: false },
                ET: { register: 1001, func: 4, unit_id: 1, div: 0, signed: false },
            },
        },
    });
    const storedSettings = await page.evaluate(() =>
        JSON.parse(localStorage.getItem('e2e:tauri-store:settings.json') ?? '{}'),
    );
    expect(storedSettings['roast.settings']).toMatchObject({
        tempMinC: 50,
        tempMaxC: 250,
        timeRangeMin: 12,
        curveStyles: { bt: { color: '#44a56b' } },
    });
    await page.setViewportSize({ width: 600, height: 900 });
    expect(await settings.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
    await page.screenshot({ path: testInfo.outputPath('artisan-import.png'), animations: 'disabled' });
    settings = await openImporter(page);
    await expect(settings.getByRole('checkbox', { name: /Artisan Modbus/ })).toBeDisabled();
    await expect(settings.getByText('Already imported', { exact: true })).toBeVisible();
    expect(connections).toBe(0);
});

test('imports a Giesen S7 machine as its preset', async ({ authedPage: page }, testInfo) => {
    await mockTauriCommand(page, 'read_artisan_settings', () => ({
        ...snapshot(),
        settings: {
            'Device/id': 79,
            Mode: 'C',
            roastertype_setup: 'Giesen W1A',
            'S7/host': '172.30.30.31',
            'S7/area': [6, 6],
            'S7/db_nr': [3, 3],
            'S7/start': [118, 114],
            'S7/type': [1, 1],
            'S7/mode': [1, 1],
            'S7/div': [0, 0],
        },
    }));
    await installPersistentStore(page);
    const settings = await openImporter(page);
    const machine = settings.getByRole('checkbox', { name: /Giesen W1A \/ W1E.*Siemens S7/ });
    await machine.check();
    await expect(settings.getByText('undefined')).toHaveCount(0);
    await page.screenshot({ path: testInfo.outputPath('artisan-giesen.png'), animations: 'disabled' });
    await settings.getByRole('button', { name: /^Import 1 machine/ }).click();
    await expect(settings.getByText('Selected settings imported.', { exact: true })).toBeVisible();
    const state = await page.evaluate(() => JSON.parse(localStorage.getItem('fc_machines') ?? '{}'));
    expect(state.state.machines[0]).toMatchObject({
        roasterKey: 'giesen_w1',
        protocol: 's7',
        connectionParams: { host: '172.30.30.31', port: 102, rack: 0, slot: 0 },
    });
});

test('does not let a Pro account import an Enterprise model from an older Artisan', async ({
    authedPage: page,
}, testInfo) => {
    await mockTauriCommand(page, 'read_artisan_settings', () => ({
        ...snapshot('2.0.0'),
        settings: {
            'Device/id': 29,
            Mode: 'C',
            'RoastProperties/roastertype': 'IMF',
            'Modbus/type': 3,
            'Modbus/host': '192.0.2.20',
            'Modbus/input1slave': 1,
            'Modbus/input2slave': 1,
            'Modbus/input2register': 1,
        },
    }));
    const settings = await openImporter(page);
    await expect(settings.getByRole('checkbox', { name: /IMF/ })).toBeDisabled();
    await expect(
        settings.getByText('This model can only be connected from an Enterprise account.', { exact: true }),
    ).toBeVisible();
    await page.screenshot({ path: testInfo.outputPath('artisan-locked.png'), animations: 'disabled' });
});

test('imports settings without a saved version, with Artisan defaults shown', async ({ authedPage: page }) => {
    await mockTauriCommand(page, 'read_artisan_settings', () => {
        const data = snapshot(null);
        const settings = Object.fromEntries(
            Object.entries(data.settings ?? {}).filter(([key]) => !['Modbus/type', 'Modbus/port'].includes(key)),
        );
        return { ...data, settings };
    });
    const settings = await openImporter(page);
    await expect(settings.getByRole('checkbox', { name: /Artisan Modbus/ })).toBeEnabled();
    await expect(settings.getByText('COM5 · 115200 8N1', { exact: true })).toBeVisible();
});

test('rescans after quitting Artisan, carries corrections over and names a dropped formula', async ({
    authedPage: page,
}, testInfo) => {
    let closed = false;
    await mockTauriCommand(page, 'read_artisan_settings', () => {
        const data = snapshot();
        if (!closed) return { ...data, status: 'needs-app-closed', settings: null };
        return { ...data, settings: { ...data.settings, BTfunction: 'x + 5', ETfunction: 'max(x, 0)' } };
    });
    await installPersistentStore(page);
    const settings = await openImporter(page);
    await expect(settings.getByText('Quit Artisan completely, then search again.', { exact: true })).toBeVisible();
    await expect(settings.getByRole('checkbox', { name: /Artisan Modbus/ })).toHaveCount(0);
    closed = true;
    await settings.getByRole('button', { name: 'Search again', exact: true }).click();
    const machine = settings.getByRole('checkbox', { name: /Artisan Modbus/ });
    await expect(machine).toBeEnabled();
    await expect(machine).not.toBeChecked();
    await expect(settings.getByText(/Temperatures may differ from Artisan: ET = max\(x, 0\)/)).toBeVisible();
    await machine.check();
    await page.screenshot({ path: testInfo.outputPath('artisan-formula.png'), animations: 'disabled' });
    await settings.getByRole('button', { name: /^Import 1 machine/ }).click();
    await expect(settings.getByText('Selected settings imported.', { exact: true })).toBeVisible();
    const state = await page.evaluate(() => JSON.parse(localStorage.getItem('fc_machines') ?? '{}'));
    expect(state.state.machines[0].connectionParams.modbus_registers.BT).toMatchObject({ compensation: 5 });
});
