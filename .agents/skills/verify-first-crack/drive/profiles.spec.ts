import { expect, goNav, test } from './app';
import { captureProof, writeProofJson } from './proof';

test('profiles opens on an empty account', async ({ authedPage: page }) => {
    await goNav(page, 'profiles');
    await expect(page.getByTestId('nav-profiles')).toHaveAttribute('aria-current', 'page');
    await expect(page.getByRole('heading', { name: 'Roast Profiles', exact: true })).toBeVisible();
    await expect(page.getByText('0 profiles', { exact: true })).toBeVisible();
    await expect(page.getByText('No profiles yet', { exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'New Profile', exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Create your first profile', exact: true })).toBeVisible();
    await captureProof(page, '01-empty-profiles');
    writeProofJson('result.json', {
        feature: 'profiles',
        entry: 'sidebar Profiles',
        title: await page.title(),
    });
});
