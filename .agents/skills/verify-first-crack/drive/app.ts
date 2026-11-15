import { test as base, expect, type Page } from '@playwright/test';
import { seedAuthSession } from '../../../../e2e/fixtures/auth';
import { E2E_PROJECT_REF } from '../../../../e2e/fixtures/constants';
import { MockDb } from '../../../../e2e/fixtures/mock-db';
import { installMockSupabase } from '../../../../e2e/fixtures/mock-supabase';
import { tauriInitScript } from '../../../../e2e/fixtures/tauri-stub';
import { fulfillSidecar } from './sidecar-route';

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
        await page.route('http://127.0.0.1:9999/**', fulfillSidecar);
        await page.route('http://localhost:9999/**', fulfillSidecar);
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
