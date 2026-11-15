import { expect, goNav, test } from './app';
import { captureProof, writeProofJson } from './proof';

const LOT = 'Verify Lot';

test('create a green bean lot and reopen it', async ({ authedPage: page, db }) => {
    await goNav(page, 'beans');
    await expect(page.getByRole('heading', { name: 'Bean Inventory' })).toBeVisible();
    await expect(page.getByTestId('beans-add-lot')).toBeVisible();

    await page.getByTestId('beans-add-lot').click();
    await expect(page.getByTestId('add-bean-modal')).toBeVisible();
    await expect(page.getByRole('heading', { name: 'New Bean Lot' })).toBeVisible();
    await page.getByTestId('bean-form-name').fill(LOT);
    await page.getByTestId('bean-form-stock').fill('5');
    await captureProof(page, '01-form-filled');

    await page.getByTestId('bean-form-submit').click();
    await expect(page.getByTestId('add-bean-modal')).toBeHidden({ timeout: 15_000 });

    const bean = db.beans.find((entry) => entry.name === LOT);
    if (!bean) throw new Error('MockDb has no Verify Lot row after Create Bean Lot');
    expect(db.beanStockGrams(bean.id)).toBe(5000);

    await goNav(page, 'dashboard');
    await goNav(page, 'beans');
    const item = page.getByTestId(`bean-list-item-${bean.id}`);
    await expect(item).toBeVisible({ timeout: 15_000 });
    await expect(item).toContainText(LOT);
    await expect(item).toHaveAttribute('data-stock-kg', '5.00');
    await captureProof(page, '02-lot-in-list');

    await item.click();
    await expect(page.getByTestId('bean-current-stock')).toContainText('5.00kg');
    await captureProof(page, '03-lot-reopened');

    writeProofJson('side-effect.json', {
        feature: 'beans',
        entry: 'sidebar Bean Inventory',
        lot: LOT,
        stockGrams: db.beanStockGrams(bean.id),
        store: 'in-memory MockDb (stand-in for green bean stock)',
        title: await page.title(),
    });
});
