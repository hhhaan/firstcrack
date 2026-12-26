import type { Page } from '@playwright/test';
import { expect, goNav, test } from '../fixtures/app';
import { seedAuthSession } from '../fixtures/auth';
import { E2E_USER } from '../fixtures/constants';
import { MockDb } from '../fixtures/mock-db';
import { installMockSupabase } from '../fixtures/mock-supabase';
import { tauriInitScript } from '../fixtures/tauri-stub';

const KR = {
    currency: 'KRW',
    plans: [
        { id: 'starter', monthly: 26900 },
        { id: 'pro', monthly: 44900 },
        { id: 'pro_plus', monthly: 69900 },
    ],
};

const usage = (plan: string) => ({
    plan,
    used_batches: 20,
    reserved_batches: 0,
    batch_cap: 20,
    period_start: null,
    period_end: '2099-01-01T00:00:00Z',
    denial_code: null,
});

/** Signs in with an exhausted trial. `account.plan` changes the plan, as the payment webhook does.
 *  `opened` lists the links handed to the system. */
async function openEndedTrial(page: Page, pricing: () => { status: number; body: unknown }) {
    const account = { plan: 'trial' };
    await page.addInitScript(tauriInitScript);
    const opened: string[] = [];
    // The shared stub drops arguments, so the URL is read here.
    await page.exposeFunction('__planPickerOpened', (url: string) => opened.push(url));
    await page.addInitScript(() => {
        const { invoke } = window.__TAURI_INTERNALS__;
        window.__TAURI_INTERNALS__.invoke = (cmd, args) => {
            if (cmd !== 'plugin:opener|open_url') return invoke(cmd, args);
            return (window as unknown as { __planPickerOpened: (url: unknown) => Promise<unknown> }).__planPickerOpened(
                args?.url,
            );
        };
    });
    await seedAuthSession(page);
    await installMockSupabase(page, new MockDb());
    await page.route('**/rest/v1/profiles?*', (route) =>
        route.request().method() === 'GET'
            ? route.fulfill({
                  json: { id: E2E_USER.id, plan: account.plan, email: E2E_USER.email },
                  headers: { 'access-control-allow-origin': '*' },
              })
            : route.fallback(),
    );
    await page.route('**/rest/v1/rpc/get_roast_charge_usage', (route) =>
        route.request().method() === 'POST'
            ? route.fulfill({ json: usage(account.plan), headers: { 'access-control-allow-origin': '*' } })
            : route.fallback(),
    );
    await page.route('**/rest/v1/rpc/reserve_roast_charge', (route) =>
        route.request().method() === 'POST'
            ? route.fulfill({
                  status: 400,
                  json: { code: '23514', message: 'trial_batch_cap', details: null, hint: null },
                  headers: { 'access-control-allow-origin': '*' },
              })
            : route.fallback(),
    );
    await page.route('https://firstcrackiscoming.com/api/pricing', (route) => {
        const { status, body } = pricing();
        return route.fulfill({ status, json: body, headers: { 'access-control-allow-origin': '*' } });
    });
    await page.goto('/');
    return { account, opened };
}

test('ended trial: country price, close, reopen on Roast Ready, pay and return', async ({ page }) => {
    const { account, opened } = await openEndedTrial(page, () => ({ status: 200, body: KR }));
    const picker = page.getByTestId('plan-picker');

    // English app, Korean connection: the currency follows the server.
    await expect(picker).toContainText('₩26,900');
    await expect(picker).toContainText("You've used all 20 trial batches");

    await page.keyboard.press('Escape');
    await expect(picker).toBeHidden();
    await goNav(page, 'history');
    await expect(picker).toBeHidden();

    await goNav(page, 'roast');
    await page.evaluate(async () => {
        const path = '/src/features/active-roast/model/status.ts';
        const { useRoastingStore } = await import(/* @vite-ignore */ path);
        useRoastingStore.getState().enterPreheating();
    });
    await page.getByTestId('roast-ready').click();
    await expect(picker).toBeVisible();

    // The trial ran at Pro level, so Pro is picked. Paying for another plan takes one more click.
    await expect(picker.getByRole('radio', { name: /^Pro / })).toBeChecked();
    // Enterprise has no checkout: it opens an email and the picker stays on the list.
    await picker.getByRole('button', { name: 'Contact us' }).click();
    await expect.poll(() => opened).toEqual([expect.stringMatching(/^mailto:contact@firstcrackiscoming\.com/)]);
    await picker.getByRole('radio', { name: /^Starter/ }).check();
    await picker.getByRole('button', { name: 'Pay for Starter' }).click();
    await expect(picker).toContainText('Finish paying for Starter');
    await picker.getByRole('button', { name: 'Choose another plan' }).click();
    await expect(picker.getByRole('radio', { name: /^Starter/ })).toBeChecked();
    expect(opened).toHaveLength(2);
    expect(opened[1]).toContain('/start-pro?plan=starter-monthly');

    account.plan = 'starter';
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await expect(picker).toContainText('Starter is now active');
    await picker.getByRole('button', { name: 'Go to roasting' }).click();
    await expect(picker).toBeHidden();
    await expect(page.getByTestId('roast-ready')).toBeVisible();
});

test('failed price lookup shows no price and can be retried', async ({ page }) => {
    let up = false;
    await openEndedTrial(page, () => (up ? { status: 200, body: KR } : { status: 503, body: {} }));
    const picker = page.getByTestId('plan-picker');
    await expect(picker.getByRole('alert')).toBeVisible();
    await expect(picker).not.toContainText(/[₩¥$]\d/);
    await expect(picker.getByRole('button', { name: /^Pay for/ })).toBeDisabled();
    up = true;
    await picker.getByRole('button', { name: 'Try again' }).click();
    await expect(picker).toContainText('₩26,900');
    await expect(picker.getByRole('button', { name: /^Pay for/ })).toBeEnabled();
});
