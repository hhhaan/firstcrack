import { defineConfig } from '@playwright/test';

export default defineConfig({
    testDir: '.',
    testMatch: 'replay.spec.mjs',
    workers: 1,
    retries: 0,
    timeout: 90_000,
    reporter: 'dot',
    outputDir: process.env.REPRO_ARTIFACTS,
    preserveOutput: 'always',
    use: {
        browserName: 'chromium',
        viewport: { width: 1440, height: 1000 },
        headless: true,
        serviceWorkers: 'block',
        trace: 'off',
        screenshot: 'off',
        video: 'off',
        launchOptions: { args: ['--disable-background-networking', '--disable-component-update'] },
    },
});
