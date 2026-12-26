import { expect, goNav, roastSourceTrigger, test } from '../fixtures/app';
import { E2E_USER } from '../fixtures/constants';

const cors = {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': '*',
    'Access-Control-Expose-Headers': 'content-range',
};

test('a scheduled batch is chosen from the roast header and unlinked by picking a bean', async ({
    authedPage: page,
    db,
}) => {
    const now = new Date();
    const today = [now.getFullYear(), now.getMonth() + 1, now.getDate()]
        .map((part) => String(part).padStart(2, '0'))
        .join('-');
    const ethiopia = db.seedBean({
        name: 'Ethiopia · Yirgacheffe · Aricha · Heirloom',
        region: 'Yirgacheffe',
        farm: 'Aricha',
        variety: 'Heirloom',
    });
    const colombia = db.seedBean({ name: 'Colombia Huila', origin: 'Colombia', region: 'Huila' });
    const plan = '00000000-0000-4000-8000-0000000000aa';
    const profile = '00000000-0000-4000-8000-0000000000bb';
    const makeBatch = (n: number, bean: typeof ethiopia, patch: Record<string, unknown>) => ({
        id: `00000000-0000-4000-8000-00000000000${n}`,
        plan_id: plan,
        bean_id: bean.id,
        blend_id: null,
        bean_name: bean.name,
        batch_size_kg: 5,
        batch_count: 1,
        roast_profile_id: null,
        recurrence_rule_id: null,
        original_date: null,
        exception_type: null,
        status: 'pending',
        order_index: n,
        updated_at: '2026-12-01T00:00:00Z',
        roast_day_plans: { date: today, user_id: E2E_USER.id },
        ...patch,
    });
    const done: Record<string, number> = { '00000000-0000-4000-8000-000000000002': 1 };
    const batches = [
        makeBatch(1, ethiopia, { status: 'done' }),
        makeBatch(2, colombia, { order_index: 9, batch_count: 3, roast_profile_id: profile }),
        makeBatch(3, ethiopia, { batch_size_kg: 8, batch_count: 2 }),
    ];
    await page.route('**/rest/v1/roast_plan_batches*', (route) => {
        const request = route.request();
        if (request.method() === 'OPTIONS') return route.fallback();
        const id = new URL(request.url()).searchParams.get('id')?.replace('eq.', '');
        const rows = batches
            .filter((batch) => !id || batch.id === id)
            .map((batch) => ({ ...batch, roast_sessions: [{ count: done[batch.id] ?? 0 }] }));
        if (request.method() === 'PATCH') {
            const target = batches.find((batch) => batch.id === id);
            if (target) Object.assign(target, request.postDataJSON());
        }
        const single = request.headers().accept?.includes('pgrst.object');
        return route.fulfill({ headers: cors, json: single ? { ...rows[0], ...request.postDataJSON() } : rows });
    });
    await page.route('**/rest/v1/roast_day_plans*', (route) =>
        route.request().method() === 'GET'
            ? route.fulfill({ headers: cors, json: [{ id: plan, user_id: E2E_USER.id, date: today }] })
            : route.fallback(),
    );
    await page.route('**/rest/v1/roast_sessions*', (route) => {
        if (route.request().method() !== 'HEAD') return route.fallback();
        const id = new URL(route.request().url()).searchParams.get('plan_batch_id')?.replace('eq.', '') ?? '';
        return route.fulfill({ headers: { ...cors, 'content-range': `*/${done[id] ?? 0}` } });
    });
    await page.route('**/rest/v1/roast_profiles*', (route) =>
        route.request().method() === 'GET'
            ? route.fulfill({
                  headers: cors,
                  json: [
                      {
                          id: profile,
                          user_id: E2E_USER.id,
                          name: 'Huila Washed 10:30',
                          sources: [],
                          default_bean_id: null,
                          default_blend_id: null,
                          source_session: null,
                          duration_sec: 630,
                          drop_temp_celsius: 205,
                          created_at: '2026-10-20T00:00:00Z',
                      },
                  ],
              })
            : route.fallback(),
    );
    await page.reload();
    await goNav(page, 'roast');

    const menu = page.getByRole('dialog');
    const link = page.getByText(/^Scheduled · /);
    await roastSourceTrigger(page).click();
    await expect(menu.getByText('Scheduled', { exact: true })).toBeVisible();
    await expect(menu.getByRole('button')).toHaveText([
        'No bean selected',
        /^Colombia Huila.*1\/3 · 5kg$/,
        /^Ethiopia .*0\/2 · 8kg$/,
        colombia.name,
        ethiopia.name,
    ]);
    await menu.getByRole('button', { name: ethiopia.name, exact: true }).click();
    await expect(link).toHaveCount(0);

    await roastSourceTrigger(page).click();
    await menu.getByRole('button', { name: /Colombia Huila.*1\/3 · 5kg/ }).click();
    await expect(link).toHaveText(/Session 2\/3 · 5kg/);
    await expect(roastSourceTrigger(page)).toHaveAttribute('data-value', colombia.id);
    await expect(page.getByRole('button', { name: 'Target:' })).toHaveText('Huila Washed 10:30');

    await roastSourceTrigger(page).click();
    await expect(menu.locator('[aria-current="true"]')).toHaveText(/1\/3 · 5kg/);
    await menu.getByRole('button', { name: colombia.name, exact: true }).click();
    await expect(link).toHaveCount(0);
});
