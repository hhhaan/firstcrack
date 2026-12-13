import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { test } from 'node:test';
import { gzipSync } from 'node:zlib';

import { loadRecording } from './repro-input.mjs';

const eventId = '0123456789abcdef0123456789abcdef';
const name = 'fc-sidecar-v1.json.gz';
const env = { SENTRY_AUTH_TOKEN: 'test-only-secret' };
const recording = () => ({
    version: 1,
    event: 'read_failed_disconnected',
    frames: [
        { t: 0, bt: 123.4, et: null, ror: -0.5, stale: false, reconnecting: false },
        { t: 30000, bt: null, et: 150, ror: null, stale: true, reconnecting: true },
    ],
});
const zip = (value) => gzipSync(JSON.stringify(value));
const attachment = (overrides = {}) => ({
    id: '42',
    event_id: eventId,
    name,
    size: zip(recording()).length,
    ...overrides,
});
const jsonResponse = (value, init) => new Response(JSON.stringify(value), init);
const offline = (bytes, options = {}) =>
    loadRecording('./private/recording.json.gz', {
        env: {},
        createReadStream: () => Readable.from([bytes]),
        fetch: () => assert.fail('Offline recording must not use Sentry'),
        ...options,
    });

test('reads an offline gzip recording without credentials or network', async () => {
    assert.deepEqual(await offline(zip(recording())), recording());
});

test('accepts every supported event, equal timestamps, finite numbers and nulls', async () => {
    for (const event of ['read_failed_disconnected', 'first_read_failed', 'slow_sensor_read', 'reconnect_failed']) {
        const value = recording();
        value.event = event;
        value.frames[1].t = 0;
        assert.deepEqual(await offline(zip(value)), value);
    }
});

test('rejects unexpected fields, malformed frames and unbounded timelines', async () => {
    const mutations = [
        (r) => {
            r.extra = 'private';
        },
        (r) => {
            r.version = 2;
        },
        (r) => {
            r.event = 'arbitrary';
        },
        (r) => {
            r.frames = [];
        },
        (r) => {
            r.frames = Array.from({ length: 129 }, () => r.frames[0]);
        },
        (r) => {
            r.frames[0].host = 'private';
        },
        (r) => {
            delete r.frames[0].bt;
        },
        (r) => {
            r.frames[0].t = 1;
        },
        (r) => {
            r.frames[0].t = -1;
        },
        (r) => {
            r.frames[1].t = 30001;
        },
        (r) => {
            r.frames[1].t = 1.2;
        },
        (r) => {
            r.frames[0].t = 0;
            r.frames[1].t = -1;
        },
        (r) => {
            r.frames[0].bt = '123';
        },
        (r) => {
            r.frames[0].stale = 0;
        },
        (r) => {
            r.frames[0].reconnecting = null;
        },
    ];
    for (const mutate of mutations) {
        const value = recording();
        mutate(value);
        await assert.rejects(offline(zip(value)), /Invalid recording/u);
    }
    for (const value of [null, [], {}, { version: 1, event: 'slow_sensor_read', frames: [null] }]) {
        await assert.rejects(offline(zip(value)), /Invalid recording/u);
    }
    const nonfinite = JSON.stringify(recording()).replace('123.4', '1e999');
    await assert.rejects(offline(gzipSync(nonfinite)), /Invalid recording frame/u);
});

test('rejects decreasing timestamps after a valid initial frame', async () => {
    const value = recording();
    value.frames[1].t = 50;
    value.frames.push({ ...value.frames[1], t: 49 });
    await assert.rejects(offline(zip(value)), /Invalid recording frame/u);
});

test('bounds both compressed and decoded streams and accepts the JSON byte boundary', async () => {
    await assert.rejects(offline(Buffer.alloc(32 * 1024 + 1)), /32 KiB/u);
    await assert.rejects(offline(gzipSync(' '.repeat(64 * 1024 + 1))), /64 KiB/u);
    const data = JSON.stringify(recording());
    assert.deepEqual(await offline(gzipSync(data.padEnd(64 * 1024))), recording());
    const stream = Readable.from([Buffer.alloc(32 * 1024 + 1), Buffer.alloc(1024)]);
    await assert.rejects(offline(null, { createReadStream: () => stream }), /32 KiB/u);
    assert.equal(stream.destroyed, true);
});

test('enforces cumulative gzip size across chunks, including the exact boundary', async () => {
    const bytes = zip(recording());
    const padded = (length) => {
        const header = Buffer.from(bytes.subarray(0, 10));
        header[3] |= 4;
        const extraLength = length - bytes.length - 2;
        const extra = Buffer.alloc(extraLength + 2);
        extra.writeUInt16LE(extraLength);
        return Buffer.concat([header, extra, bytes.subarray(10)]);
    };
    assert.deepEqual(await offline(padded(32 * 1024)), recording());
    const oversized = padded(32 * 1024 + 1);
    await assert.rejects(
        offline(null, {
            createReadStream: () => Readable.from([oversized.subarray(0, 16_000), oversized.subarray(16_000)]),
        }),
        /32 KiB/u,
    );
});

test('accepts the frame count boundary', async () => {
    const value = recording();
    value.frames = Array.from({ length: 128 }, (_, t) => ({ ...value.frames[0], t }));
    assert.deepEqual(await offline(zip(value)), value);
});

test('rejects invalid gzip, truncated gzip, malformed JSON and invalid UTF-8 without contents', async () => {
    for (const bytes of [
        Buffer.from('private-invalid-gzip'),
        zip(recording()).subarray(0, 30),
        gzipSync('private-json'),
        gzipSync(Buffer.from([0xff])),
    ]) {
        await assert.rejects(offline(bytes), (error) => {
            assert.equal(
                error.message,
                'Could not read diagnostic recording. Check its format, access and connection.',
            );
            assert.doesNotMatch(error.stack, /private-json|private-invalid-gzip|private\/recording/u);
            return true;
        });
    }
});

test('accepts only raw event IDs or explicit local gzip paths', async () => {
    for (const source of [
        undefined,
        '',
        '123',
        '--token=private',
        'https://sentry.io/private.json.gz',
        './recording.json',
    ]) {
        await assert.rejects(
            loadRecording(source, { env, fetch: () => assert.fail('invalid source fetched') }),
            /Provide an event ID/u,
        );
    }
    await assert.rejects(loadRecording(eventId, { env: {} }), /Set SENTRY_AUTH_TOKEN/u);
});

test('lists and downloads only the exact named attachment with read-only authenticated requests', async () => {
    const calls = [];
    const result = await loadRecording(eventId.toUpperCase(), {
        env,
        fetch: async (url, options) => {
            calls.push([new URL(url), options]);
            return calls.length === 1
                ? jsonResponse([attachment({ name: `${name}.other` }), attachment()])
                : new Response(zip(recording()));
        },
    });
    assert.deepEqual(result, recording());
    assert.equal(calls.length, 2);
    assert.equal(calls[0][0].origin, 'https://sentry.io');
    assert.equal(calls[0][0].pathname, `/api/0/projects/first-crack-december-2026/fc/events/${eventId}/attachments/`);
    assert.equal(calls[0][0].searchParams.get('query'), name);
    assert.equal(calls[1][0].pathname, `${calls[0][0].pathname}42/`);
    assert.equal(calls[1][0].searchParams.get('download'), '1');
    for (const [, options] of calls) {
        assert.equal(options.method, 'GET');
        assert.equal(options.redirect, 'manual');
        assert.equal(options.credentials, 'omit');
        assert.equal(options.headers.Authorization, `Bearer ${env.SENTRY_AUTH_TOKEN}`);
    }
});

test('supports env organization/project overrides and alternate token without exposing them', async () => {
    let count = 0;
    await loadRecording(eventId, {
        env: { SENTRY_ORG: 'my-org', SENTRY_PROJECT: 'my-project', SENTRY_ACCESS_TOKEN: 'alternate-test-only-secret' },
        fetch: async (url, options) => {
            assert.match(url.pathname, /\/my-org\/my-project\//u);
            assert.equal(options.headers.Authorization, 'Bearer alternate-test-only-secret');
            return ++count === 1 ? jsonResponse([attachment()]) : new Response(zip(recording()));
        },
    });
});

test('follows storage redirects without passing auth, even if redirected back to Sentry', async () => {
    const calls = [];
    await loadRecording(eventId, {
        env,
        fetch: async (url, options) => {
            calls.push([String(url), options]);
            if (calls.length === 1) return jsonResponse([attachment()]);
            if (calls.length === 2)
                return new Response(null, {
                    status: 302,
                    headers: { location: 'https://storage.example.com/private?signature=private' },
                });
            if (calls.length === 3)
                return new Response(null, { status: 307, headers: { location: 'https://sentry.io/storage/return' } });
            return new Response(zip(recording()));
        },
    });
    assert.equal(calls.length, 4);
    assert.equal(calls[2][1].headers.Authorization, undefined);
    assert.equal(calls[3][1].headers.Authorization, undefined);
});

test('rejects insecure redirects, credentials, private addresses and unbounded redirect chains', async () => {
    const credentialUrl = new URL('https://storage.example.com/a');
    credentialUrl.username = 'dummy-user';
    for (const location of [
        'http://storage.example.com/a',
        credentialUrl.href,
        'https://127.0.0.1/a',
        'https://[::1]/a',
        'https://localhost/a',
        'https://host.internal/a',
        'https://storage.example.com:8443/a',
        null,
        'https://storage.example.com/loop',
    ]) {
        let calls = 0;
        await assert.rejects(
            loadRecording(eventId, {
                env,
                fetch: async () =>
                    ++calls === 1
                        ? jsonResponse([attachment()])
                        : new Response(null, {
                              status: 302,
                              headers: location ? { location } : {},
                          }),
            }),
            /download redirect/u,
        );
        assert.ok(calls <= 7);
    }
});

test('finds a later attachment page and rejects hostile pagination without fetching it', async () => {
    let calls = 0;
    await loadRecording(eventId, {
        env,
        fetch: async (url) => {
            calls++;
            if (calls === 1)
                return jsonResponse([], { headers: { link: `<${url}&cursor=next>; rel="next"; results="true"` } });
            if (calls === 2) {
                assert.equal(url.searchParams.get('cursor'), 'next');
                return jsonResponse([attachment()]);
            }
            return new Response(zip(recording()));
        },
    });
    calls = 0;
    await assert.rejects(
        loadRecording(eventId, {
            env,
            fetch: async () => {
                calls++;
                return jsonResponse([], {
                    headers: { link: '<https://evil.example.com/?cursor=next>; rel="next"; results="true"' },
                });
            },
        }),
        /Invalid Sentry attachment pagination/u,
    );
    assert.equal(calls, 1);
});

test('refuses absent, duplicate, oversized and malformed attachment metadata', async () => {
    for (const entries of [
        [],
        [attachment({ name: 'other.json.gz' })],
        [attachment(), attachment()],
        [attachment({ id: '../private' })],
        [attachment({ size: 32769 })],
        [attachment({ event_id: 'f'.repeat(32) })],
        {},
    ]) {
        let calls = 0;
        await assert.rejects(
            loadRecording(eventId, {
                env,
                fetch: async () => {
                    calls++;
                    return jsonResponse(entries);
                },
            }),
        );
        assert.equal(calls, 1);
    }
});

test('sanitizes network, file and API failures without paths, URLs, tokens or response bodies', async () => {
    const privateText = 'https://private.example.com/path?token=test-only-secret';
    for (const status of [401, 403, 404, 429, 500, 302]) {
        await assert.rejects(
            loadRecording(eventId, { env, fetch: async () => new Response(privateText, { status }) }),
            (error) => {
                assert.equal(error.message, 'Could not list Sentry event attachments.');
                assert.doesNotMatch(error.stack, /private\.example|test-only-secret/u);
                return true;
            },
        );
    }
    for (const options of [
        {
            env,
            fetch: async () => {
                throw new Error(privateText);
            },
        },
        {
            createReadStream: () => {
                throw new Error(privateText);
            },
        },
    ]) {
        await assert.rejects(loadRecording(options.fetch ? eventId : './private.json.gz', options), (error) => {
            assert.doesNotMatch(error.stack, /private\.example|test-only-secret|private\.json\.gz/u);
            return true;
        });
    }
    let calls = 0;
    await assert.rejects(
        loadRecording(eventId, {
            env,
            fetch: async () =>
                ++calls === 1 ? jsonResponse([attachment()]) : new Response(privateText, { status: 403 }),
        }),
        /Could not download Sentry recording/u,
    );
});
