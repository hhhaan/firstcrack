import { expect, goNav, test } from './app';
import { captureProof, writeProofJson } from './proof';

test('active roast opens on the preheat control', async ({ authedPage: page }) => {
    await goNav(page, 'roast');
    await expect(page.getByTestId('nav-roast')).toHaveAttribute('aria-current', 'page');
    await expect(page.getByTestId('roast-side-panel')).toBeVisible();
    const ready = page.getByTestId('roast-ready');
    const charge = page.getByTestId('roast-charge');
    await expect(ready.or(charge)).toBeVisible();
    const which = (await ready.isVisible()) ? 'roast-ready' : 'roast-charge';
    await captureProof(page, '01-roast-screen');
    writeProofJson('result.json', {
        feature: 'roast',
        entry: 'sidebar Active Roast',
        control: which,
        title: await page.title(),
        note: 'Screen open only. Charge, Drop, and save are not driven.',
    });
});
