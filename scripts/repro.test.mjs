import assert from 'node:assert/strict';
import test from 'node:test';
import { isolatedEnv, parseArgs } from './repro.mjs';
import { replayState } from './repro-timeline.mjs';

test('CLI accepts one source and optional headed mode', () => {
    assert.deepEqual(parseArgs(['local.json.gz', '--headed']), { source: 'local.json.gz', headed: true });
    for (const args of [[], ['a', 'b'], ['--unknown'], ['--headed']]) assert.throws(() => parseArgs(args), /Usage:/);
});

test('browser and Vite child receive an explicit environment allowlist', () => {
    assert.deepEqual(
        isolatedEnv({
            PATH: '/bin',
            HOME: '/home/test',
            SENTRY_AUTH_TOKEN: 'secret',
            VITE_SUPABASE_URL: 'real',
            NODE_OPTIONS: '--inspect',
            HTTPS_PROXY: 'secret',
            SUPABASE_ACCESS_TOKEN: 'secret',
        }),
        { PATH: '/bin', HOME: '/home/test' },
    );
});

test('timeline preserves null first read, timing gaps, flags and terminal link loss', () => {
    const frames = [
        { t: 0, bt: null, et: null, ror: null, stale: false, reconnecting: false },
        { t: 1250, bt: 180, et: 210, ror: 5, stale: false, reconnecting: false },
        { t: 6000, bt: null, et: null, ror: null, stale: true, reconnecting: true },
    ];
    const recording = { event: 'read_failed_disconnected', frames };
    assert.equal(replayState(recording, 0).frame.bt, null);
    assert.equal(replayState(recording, 1249).index, 0);
    assert.equal(replayState(recording, 1250).index, 1);
    assert.equal(replayState(recording, 5999).connected, true);
    assert.deepEqual(replayState(recording, 6000), {
        frame: frames[2],
        index: 2,
        connected: false,
        reconnecting: true,
    });
    assert.equal(replayState({ ...recording, event: 'slow_sensor_read' }, 9000).connected, true);
    assert.equal(replayState({ event: 'first_read_failed', frames: [frames[0]] }, -1).connected, true);
    assert.equal(replayState({ event: 'first_read_failed', frames: [frames[0]] }, 0).connected, false);
});
