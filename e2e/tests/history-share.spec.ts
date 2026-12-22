import { expect, goNav, test } from '../fixtures/app';
import { E2E_USER } from '../fixtures/constants';

test('shares a completed roast as an image', async ({ authedPage: page, db }) => {
    const key = `profiles/${E2E_USER.id}/history-share.tsv`;
    const rows = ['time\tbt\tet\tror\theater\tfan\tdrum\theater_set\tet_raw\tbt_raw\tet_ror'];
    for (let t = 0; t <= 640; t += 5) {
        const bt = t <= 70 ? 95 + 105 * (1 - t / 70) ** 2 : 95 + 140 * (1 - Math.exp(-(t - 70) / 300));
        const et = 225 - 25 * Math.exp(-((t - 60) ** 2) / 4000) + 22 * (1 - Math.exp(-t / 180));
        const ror = t <= 70 ? -180 * (1 - t / 70) : 28 * Math.exp(-(t - 70) / 300) + 0.3 * Math.sin(t / 13);
        rows.push([t, bt.toFixed(1), et.toFixed(1), ror.toFixed(1), 70, 40, 50, 70, et, bt, 0].join('\t'));
    }
    db.tsvFiles.set(key, `${rows.join('\n')}\n`);
    db.seedCompletedSession({
        tsv_path: key,
        duration_seconds: 640,
        drop_temp_celsius: 211.1,
        beans: {
            name: '에티오피아 예가체프',
            origin: 'Ethiopia',
            region: null,
            variety: null,
            process: null,
            farm: null,
        },
        events: [
            { id: 'c', type: 'Charge', time_sec: 0, temp_c: 200 },
            { id: 'tp', type: 'TP', time_sec: 70, temp_c: 95 },
            { id: 'y', type: 'Yellow', time_sec: 230, temp_c: 152.8 },
            { id: 'f', type: 'FC Start', time_sec: 480, temp_c: 199.3 },
            { id: 'd', type: 'Drop', time_sec: 600, temp_c: 211.1 },
            { id: 'e', type: 'End', time_sec: 640, temp_c: 205 },
        ],
    });
    await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
    await goNav(page, 'history');
    await page.getByTestId('history-open-row').press('Enter');
    await page.getByTestId('history-share').click();
    const canvas = page.getByTestId('share-roast-canvas');
    await expect(canvas).toHaveAttribute('data-ready', 'true');

    const dir = 'output/share';
    for (const [format, width, height] of [
        ['Square', 1080, 1080],
        ['Story', 1080, 1920],
        ['Wide', 1600, 900],
    ] as const) {
        await page.getByRole('radio', { name: format }).click();
        await expect(canvas).toHaveAttribute('width', String(width));
        await expect(canvas).toHaveAttribute('height', String(height));
        for (const theme of ['Light', 'Dark']) {
            await page.getByRole('radio', { name: theme }).click();
            const download = page.waitForEvent('download');
            await page.getByTestId('share-roast-save').click();
            const file = await download;
            expect(file.suggestedFilename()).toMatch(/^roast-graph-.+\.png$/);
            await file.saveAs(`${dir}/${format}-${theme}.png`.toLowerCase());
        }
    }

    await page.getByTestId('share-roast-copy').click();
    await expect(page.getByTestId('share-roast-copy')).toHaveText('Copied');
    const types = await page.evaluate(async () => (await navigator.clipboard.read()).flatMap((item) => item.types));
    expect(types).toContain('image/png');
});
