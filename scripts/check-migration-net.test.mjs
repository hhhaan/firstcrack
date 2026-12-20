import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { httpCallsWithoutTimeout, isGrandfathered } from './check-migration-net.mjs';

const script = join(dirname(fileURLToPath(import.meta.url)), 'check-migration-net.mjs');

test('flags pg_net calls without timeout_milliseconds', () => {
    const sql = `SELECT net.http_post(url := 'https://x/functions/v1/a', body := '{}'::jsonb);`;
    assert.deepEqual(httpCallsWithoutTimeout(sql), ['net.http_post(']);
});

test('accepts a call with timeout_milliseconds, including inside dollar quotes', () => {
    const sql = `SELECT cron.schedule('j', '* * * * *', $job$
        SELECT net.http_post(
          url := 'https://x/(a)',
          headers := jsonb_build_object('a', 'b'),
          timeout_milliseconds := 120000
        )
    $job$);`;
    assert.deepEqual(httpCallsWithoutTimeout(sql), []);
});

test('ignores commented-out calls and timeout mentions outside the call', () => {
    const sql = `-- SELECT net.http_post(url := 'x');
        SELECT net.http_get(url := 'x'); -- timeout_milliseconds := 1`;
    assert.deepEqual(httpCallsWithoutTimeout(sql), ['net.http_get(']);
});

test('grandfathers migrations through the cutoff only', () => {
    assert.equal(isGrandfathered('20260801000002_order_sync_cron.sql'), true);
    assert.equal(isGrandfathered('20261214130000_batch_title_profile_day_prefixes.sql'), true);
    assert.equal(isGrandfathered('20261220000000_new.sql'), false);
});

test('CLI fails for a new migration and passes for a grandfathered one', () => {
    const dir = mkdtempSync(join(tmpdir(), 'firstcrack-migration-net-'));
    try {
        const call = `SELECT net.http_post(url := 'https://x', body := '{}'::jsonb);`;
        writeFileSync(join(dir, '20260801000002_old.sql'), call);
        const old = spawnSync(process.execPath, [script, dir], { encoding: 'utf8' });
        assert.equal(old.status, 0, old.stderr);

        writeFileSync(join(dir, '20261220000000_new.sql'), call);
        const fresh = spawnSync(process.execPath, [script, dir], { encoding: 'utf8' });
        assert.equal(fresh.status, 1);
        assert.match(fresh.stderr, /20261220000000_new\.sql: net\.http_post\( without timeout_milliseconds/);
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
});
