import { expect, test } from './app';
import { captureProof, writeProofJson } from './proof';

test('dashboard month controls move off this month and back', async ({ authedPage: page }) => {
    await expect(page.getByTestId('dashboard-greeting')).toHaveText(/Good (morning|afternoon|evening)/);
    await expect(page.getByTestId('dashboard-month-label')).toHaveText('This month');
    await expect(page.getByRole('button', { name: 'Next month' })).toBeDisabled();
    await captureProof(page, '01-this-month');

    await page.getByRole('button', { name: 'Previous month' }).click();
    await expect(page.getByTestId('dashboard-month-label')).toHaveText(/[A-Z][a-z]{2} \d{4}/);
    await expect(page.getByTestId('dashboard-month-label')).not.toHaveText('This month');
    await expect(page.getByRole('button', { name: 'Next month' })).toBeEnabled();
    await captureProof(page, '02-previous-month');

    await page.getByRole('button', { name: 'Next month' }).click();
    await expect(page.getByTestId('dashboard-month-label')).toHaveText('This month');
    await expect(page.getByRole('button', { name: 'Next month' })).toBeDisabled();
    await captureProof(page, '03-back-to-this-month');

    writeProofJson('result.json', {
        feature: 'dashboard',
        entry: 'default view after load',
        title: await page.title(),
    });
});
