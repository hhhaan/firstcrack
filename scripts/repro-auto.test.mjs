import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import test from 'node:test';
import { main } from './repro-auto.mjs';

const recording = () => ({
    version: 1,
    clipped: false,
    rows: Array.from({ length: 24 }, (_, i) => {
        const input = [i * 500, 0, i * 500, 200 - Math.max(0, i - 8), 270, -2, 3, 5, 0, 0, 500, 7, 0, 1, 3];
        return [input, input.map((value, j) => (j === 1 ? 2 : value))];
    }).flat(),
});
const offline = (value, write = () => {}) =>
    main(['local.json'], {
        env: {},
        createReadStream: () => Readable.from([typeof value === 'string' ? value : JSON.stringify(value)]),
        fetch: () => assert.fail('Local replay must never use a network'),
        write,
    });

test('offline CLI runs the real detector and preserves recorded resets and missing inputs', async () => {
    let output;
    const report = await offline(recording(), (text) => {
        output = JSON.parse(text);
    });
    assert.ok(report.hits.some((hit) => hit.kind === 'charge'));
    assert.deepEqual(output, report);
    const value = recording();
    value.rows.push([12_000, 1, null, null, null, -2, 3, 1, 0, 0, 500, 7, 0, 4, 3]);
    value.rows.push([12_500, 2, null, null, null, -2, 3, 1, 0, 0, 500, 7, 0, 4, 3]);
    assert.equal((await offline(value)).transitions.at(-1).reason, 'invalid_sample');
});

test('offline CLI validates data and size before replaying or writing', async () => {
    for (const value of [
        { ...recording(), host: 'private' },
        { ...recording(), version: 2 },
        { ...recording(), rows: Array(257).fill(recording().rows[0]) },
        ' '.repeat(24 * 1024 + 1),
        { ...recording(), rows: [[null, 0, 0, 180, 270, -2, 3, 5, 0, 0, 500, 7, 0, 1, 3]] },
    ])
        await assert.rejects(offline(value, () => assert.fail('Invalid captures must not write a report')));
    for (const args of [[], ['a', 'b'], ['--unknown']]) await assert.rejects(main(args), /Usage:/);
});

test('event ID uses the existing read-only attachment flow for the distinct client filename', async () => {
    const eventId = 'a'.repeat(32);
    const urls = [];
    const report = await main([eventId], {
        env: { SENTRY_AUTH_TOKEN: 'test-only-token' },
        write: () => {},
        fetch: async (url, options) => {
            urls.push(String(url));
            assert.equal(options.method, 'GET');
            assert.equal(options.headers.Authorization, 'Bearer test-only-token');
            if (urls.length === 1)
                return new Response(
                    JSON.stringify([{ id: '42', name: 'fc-auto-detection-v1.json', event_id: eventId, size: 2000 }]),
                );
            return new Response(JSON.stringify(recording()));
        },
    });
    assert.ok(report.hits.length > 0);
    assert.ok(urls[0].includes('query=fc-auto-detection-v1.json'));
    assert.ok(urls[1].includes('/attachments/42/?download=1'));
});
