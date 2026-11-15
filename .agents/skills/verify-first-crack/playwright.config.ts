import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig, devices } from '@playwright/test';

const skillDir = path.dirname(fileURLToPath(import.meta.url));
const baseURL = process.env.FC_VERIFY_URL;
if (!baseURL) {
    throw new Error('FC_VERIFY_URL is unset. Run verify-fc launch first. Do not fall back to port 1420.');
}

export default defineConfig({
    testDir: path.join(skillDir, 'drive'),
    outputDir: '/tmp/fc-verify/playwright-output',
    fullyParallel: false,
    workers: 1,
    retries: 0,
    timeout: 90_000,
    expect: { timeout: 15_000 },
    reporter: [['list']],
    use: {
        baseURL,
        trace: 'off',
        screenshot: 'off',
        video: 'off',
        ...devices['Desktop Chrome'],
    },
});
