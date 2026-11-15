import { expect, test } from './app';

test('signed-in shell is worth driving', async ({ authedPage: page }) => {
    await expect(page).toHaveTitle('First Crack — Roastery Dashboard');
    await expect(page.getByTestId('app-sidebar')).toBeVisible();
    await expect(page.getByRole('img', { name: 'First Crack' })).toBeVisible();
    await expect(page.getByTestId('nav-dashboard')).toHaveAttribute('aria-current', 'page');
    await expect(page.getByTestId('dashboard-greeting')).toHaveText(/Good (morning|afternoon|evening)/);
});
