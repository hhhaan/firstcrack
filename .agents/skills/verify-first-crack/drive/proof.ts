import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { Page } from '@playwright/test';

export const proofDir = (): string => {
    const dir = process.env.FC_VERIFY_PROOF;
    if (!dir) throw new Error('FC_VERIFY_PROOF is unset');
    mkdirSync(dir, { recursive: true });
    return dir;
};

/** Screenshot plus ARIA snapshot. The snapshot includes the sidebar img alt "First Crack". */
export const captureProof = async (page: Page, name: string): Promise<void> => {
    const dir = proofDir();
    await page.screenshot({ path: path.join(dir, `${name}.png`), animations: 'disabled' });
    const aria = await page.locator('body').ariaSnapshot();
    writeFileSync(path.join(dir, `${name}.aria.txt`), aria);
};

export const writeProofJson = (name: string, value: unknown): void => {
    writeFileSync(path.join(proofDir(), name), `${JSON.stringify(value, null, 2)}\n`);
};
