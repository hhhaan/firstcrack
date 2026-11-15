import { expect, goNav, test } from './app';
import { captureProof, writeProofJson } from './proof';

test('roast history opens on an empty account', async ({ authedPage: page }) => {
    await goNav(page, 'history');
    await expect(page.getByTestId('nav-history')).toHaveAttribute('aria-current', 'page');
    await expect(page.getByTestId('history-page')).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Roast History', exact: true })).toBeVisible();
    await expect(page.getByText('0 sessions recorded', { exact: true })).toBeVisible();
    await expect(page.getByText('No sessions found', { exact: true })).toBeVisible();
    await captureProof(page, '01-empty-history');
    writeProofJson('result.json', {
        feature: 'history',
        entry: 'sidebar Roast History',
        title: await page.title(),
    });
});
