import { test as base, expect, type Locator, type Page } from '@playwright/test';
import { seedAuthSession } from './auth';
import { E2E_PROJECT_REF } from './constants';
import { MockDb } from './mock-db';
import { installMockSupabase } from './mock-supabase';
import { tauriInitScript } from './tauri-stub';

type Fixtures = {
    db: MockDb;
    authedPage: Page;
};

export const test = base.extend<Fixtures>({
    // biome-ignore lint/correctness/noEmptyPattern: Playwright requires fixture dependency destructuring
    db: async ({}, use) => {
        const db = new MockDb();
        await use(db);
        db.reset();
    },

    authedPage: async ({ page, db }, use) => {
        await page.addInitScript(tauriInitScript);
        await seedAuthSession(page, E2E_PROJECT_REF);
        await installMockSupabase(page, db);
        await page.goto('/');
        await expect(page.getByTestId('app-sidebar')).toBeVisible({ timeout: 30_000 });
        await use(page);
    },
});

export { expect };

export async function goNav(page: Page, view: string) {
    await page.getByTestId(`nav-${view}`).click();
}

export function roastSourceTrigger(page: Page) {
    return page.getByRole('button', { name: 'Green Bean', exact: true });
}

export async function pickRoastSource(page: Page, label: string) {
    await roastSourceTrigger(page).click();
    await page.getByRole('dialog').getByRole('button', { name: label, exact: true }).click();
}

export async function chooseSelect(control: Locator, value: string) {
    await control.click();
    await control.page().locator(`[role="listbox"] [role="option"][data-value="${value}"]`).click();
}

export async function createBeanViaUi(page: Page, name: string, stockKg: string) {
    await goNav(page, 'beans');
    // An empty inventory is the form itself; otherwise the button opens it in a dialog.
    const addButton = page.getByTestId('beans-add-lot');
    await expect(addButton.or(page.getByTestId('bean-form'))).toBeVisible();
    if (await addButton.isVisible()) await addButton.click();
    await page.getByTestId('bean-form-name').fill(name);
    await page.getByTestId('bean-form-stock').fill(stockKg);
    await page.getByTestId('bean-form-submit').click();
    await expect(page.getByTestId('bean-form')).toBeHidden({ timeout: 15_000 });
}

export async function runRoastSaveWithDeduct(page: Page, opts: { beanName?: string; weightKg: string }) {
    await goNav(page, 'roast');
    // Hardware-free charge: real roasting store phase machine via VITE_E2E bridge
    await page.waitForFunction(() => Boolean(window.__FC_E2E__?.forceChargedSession), null, { timeout: 15_000 });
    await page.evaluate(() => window.__FC_E2E__?.forceChargedSession());
    // Dismiss tour if still present (persist seed + force)
    const tour = page.locator('[data-tour-overlay="spotlight"]');
    if (await tour.count()) {
        await page.keyboard.press('Escape');
        await tour.waitFor({ state: 'hidden', timeout: 5_000 }).catch(() => {});
    }
    await expect(page.getByTestId('roast-end')).toBeEnabled({ timeout: 10_000 });
    await page.getByTestId('roast-end').click({ force: true });
    await page.getByTestId('end-roast-confirm').click({ force: true });
    await expect(page.getByTestId('roast-summary-save')).toBeVisible({ timeout: 10_000 });

    if (opts.beanName) {
        const picker = page.getByTestId('roast-summary-bean');
        await picker.getByRole('combobox').fill(opts.beanName);
        await picker.getByRole('option', { name: opts.beanName, exact: true }).click();
    }

    await page.getByTestId('roast-summary-weight').fill(opts.weightKg);
    // weight change enables deduct — check after fill
    await page.getByTestId('roast-summary-deduct').check({ force: true });
    await page.getByTestId('roast-summary-save').click();
    // summary closes after save
    await expect(page.getByTestId('roast-summary-save')).toBeHidden({ timeout: 20_000 });
    // Linked schedule batch may open continue/done modal
    const batchDone = page.getByTestId('plan-batch-done');
    if (await batchDone.isVisible().catch(() => false)) {
        await batchDone.click({ force: true });
    }
}

export async function goNavForced(page: Page, view: string) {
    await page.getByTestId(`nav-${view}`).click({ force: true });
}
