import { createReadStream } from 'node:fs';
import { isIP } from 'node:net';
import { Transform, Writable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { createGunzip } from 'node:zlib';

const ATTACHMENT = 'fc-sidecar-v1.json.gz';
const GZIP_LIMIT = 32 * 1024;
const JSON_LIMIT = 64 * 1024;
const EVENTS = new Set(['read_failed_disconnected', 'first_read_failed', 'slow_sensor_read', 'reconnect_failed']);
const REDIRECTS = new Set([301, 302, 303, 307, 308]);

class InputError extends Error {}

function exactFields(value, fields) {
    return (
        value !== null &&
        typeof value === 'object' &&
        !Array.isArray(value) &&
        Object.keys(value).length === fields.length &&
        fields.every((field) => Object.hasOwn(value, field))
    );
}

function validate(value) {
    if (
        !exactFields(value, ['version', 'event', 'frames']) ||
        value.version !== 1 ||
        !EVENTS.has(value.event) ||
        !Array.isArray(value.frames) ||
        value.frames.length < 1 ||
        value.frames.length > 128
    ) {
        throw new InputError('Invalid recording schema.');
    }
    let previous = 0;
    for (const [index, frame] of value.frames.entries()) {
        if (
            !exactFields(frame, ['t', 'bt', 'et', 'ror', 'stale', 'reconnecting']) ||
            !Number.isInteger(frame.t) ||
            frame.t < previous ||
            frame.t > 30_000 ||
            (index === 0 && frame.t !== 0) ||
            !['bt', 'et', 'ror'].every(
                (key) => frame[key] === null || (typeof frame[key] === 'number' && Number.isFinite(frame[key])),
            ) ||
            typeof frame.stale !== 'boolean' ||
            typeof frame.reconnecting !== 'boolean'
        ) {
            throw new InputError('Invalid recording frame.');
        }
        previous = frame.t;
    }
    return value;
}

async function collect(source, limit) {
    const chunks = [];
    let length = 0;
    for await (const chunk of source) {
        length += chunk.length;
        if (length > limit) throw new InputError('Recording input exceeds its size limit.');
        chunks.push(Buffer.from(chunk));
    }
    return Buffer.concat(chunks);
}

async function decode(source) {
    let compressed = 0;
    let decoded = 0;
    const chunks = [];
    await pipeline(
        source,
        new Transform({
            transform(chunk, _encoding, callback) {
                compressed += chunk.length;
                callback(
                    compressed > GZIP_LIMIT ? new InputError('Compressed recording exceeds 32 KiB.') : null,
                    chunk,
                );
            },
        }),
        createGunzip(),
        new Writable({
            write(chunk, _encoding, callback) {
                decoded += chunk.length;
                if (decoded > JSON_LIMIT) return callback(new InputError('Decoded recording exceeds 64 KiB.'));
                chunks.push(chunk);
                callback();
            },
        }),
    );
    return validate(JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks))));
}

async function request(url, token, fetch, signal) {
    return fetch(url, {
        method: 'GET',
        redirect: 'manual',
        credentials: 'omit',
        referrerPolicy: 'no-referrer',
        headers: token ? { Authorization: `Bearer ${token}` } : {},
        signal,
    });
}

function secureDownloadUrl(location, base) {
    const url = new URL(location, base);
    if (
        url.protocol !== 'https:' ||
        url.username ||
        url.password ||
        url.port ||
        !url.hostname.includes('.') ||
        isIP(url.hostname.replace(/^\[|\]$/gu, '')) ||
        /(?:^|\.)(?:localhost|local|internal)$/iu.test(url.hostname)
    ) {
        throw new InputError('Unsafe attachment download redirect.');
    }
    return url;
}

async function remoteRecording(
    eventId,
    { env, fetch },
    attachmentName = ATTACHMENT,
    decoder = decode,
    sizeLimit = GZIP_LIMIT,
) {
    const org = env.SENTRY_ORG || 'first-crack-december-2026';
    const project = env.SENTRY_PROJECT || 'fc';
    const token = env.SENTRY_AUTH_TOKEN || env.SENTRY_ACCESS_TOKEN;
    if (!token || /[\r\n]/u.test(token)) throw new InputError('Set SENTRY_AUTH_TOKEN or SENTRY_ACCESS_TOKEN.');
    if (![org, project].every((part) => /^[\w-]{1,128}$/u.test(part))) {
        throw new InputError('Invalid Sentry organization or project.');
    }
    const signal = AbortSignal.timeout(30_000);
    const base = new URL(`https://sentry.io/api/0/projects/${org}/${project}/events/${eventId}/attachments/`);
    let cursor;
    let match;
    for (let page = 0; page < 10; page++) {
        const url = new URL(base);
        url.searchParams.set('query', attachmentName);
        if (cursor) url.searchParams.set('cursor', cursor);
        const response = await request(url, token, fetch, signal);
        if (!response.ok) {
            await response.body?.cancel();
            throw new InputError('Could not list Sentry event attachments.');
        }
        const entries = JSON.parse(
            new TextDecoder('utf-8', { fatal: true }).decode(await collect(response.body, 1024 * 1024)),
        );
        if (!Array.isArray(entries)) throw new InputError('Invalid Sentry attachment list.');
        for (const entry of entries) {
            if (entry?.name !== attachmentName) continue;
            if (match) throw new InputError('Multiple diagnostic recordings found.');
            if (
                typeof entry.id !== 'string' ||
                !/^\d+$/u.test(entry.id) ||
                (entry.event_id !== undefined && entry.event_id.toLowerCase() !== eventId) ||
                (entry.size !== undefined &&
                    (!Number.isInteger(entry.size) || entry.size < 1 || entry.size > sizeLimit))
            ) {
                throw new InputError('Invalid Sentry recording attachment.');
            }
            match = entry;
        }
        const next = (response.headers.get('link') || '')
            .split(',')
            .find((link) => /rel="next"/u.test(link) && /results="true"/u.test(link));
        if (!next) break;
        const location = next.match(/<([^<>]+)>/u)?.[1];
        const nextUrl = new URL(location, base);
        if (
            nextUrl.origin !== base.origin ||
            nextUrl.pathname !== base.pathname ||
            !nextUrl.searchParams.get('cursor')
        ) {
            throw new InputError('Invalid Sentry attachment pagination.');
        }
        cursor = nextUrl.searchParams.get('cursor');
        if (page === 9) throw new InputError('Too many Sentry attachment pages.');
    }
    if (!match) throw new InputError('No diagnostic recording attached to this event.');
    let url = new URL(`${match.id}/?download=1`, base);
    let authorization = token;
    for (let hop = 0; hop <= 5; hop++) {
        const response = await request(url, authorization, fetch, signal);
        if (REDIRECTS.has(response.status)) {
            await response.body?.cancel();
            const location = response.headers.get('location');
            if (!location || hop === 5) throw new InputError('Invalid attachment download redirect.');
            url = secureDownloadUrl(location, url);
            // Storage URLs authorize themselves; never forward the Sentry bearer token there.
            if (url.origin !== 'https://sentry.io') authorization = undefined;
            continue;
        }
        if (!response.ok) {
            await response.body?.cancel();
            throw new InputError('Could not download Sentry recording.');
        }
        return decoder(response.body);
    }
}

/** Client auto-detection evidence is JSON, separate from the unchanged sidecar gzip schema. */
export async function loadAutoRecordingJson(source, options = {}) {
    const decodeJson = async (stream) =>
        JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(await collect(stream, 24 * 1024)));
    try {
        if (typeof source !== 'string')
            throw new InputError('Provide an event ID or a local .json auto-detection recording.');
        if (/^[a-f\d]{32}$/iu.test(source)) {
            return await remoteRecording(
                source.toLowerCase(),
                { env: options.env || process.env, fetch: options.fetch || globalThis.fetch },
                'fc-auto-detection-v1.json',
                decodeJson,
                24 * 1024,
            );
        }
        if (!source.endsWith('.json') || /^[a-z][a-z\d+.-]*:\/\//iu.test(source))
            throw new InputError('Provide an event ID or a local .json auto-detection recording.');
        return await decodeJson((options.createReadStream || createReadStream)(source));
    } catch (error) {
        if (error instanceof InputError) throw error;
        throw new InputError('Could not read auto-detection recording. Check its format, size and access.');
    }
}

export async function loadRecording(source, options = {}) {
    try {
        if (typeof source !== 'string') throw new InputError('Provide an event ID or a local .json.gz recording.');
        if (/^[a-f\d]{32}$/iu.test(source)) {
            return await remoteRecording(source.toLowerCase(), {
                env: options.env || process.env,
                fetch: options.fetch || globalThis.fetch,
            });
        }
        if (!source.endsWith('.json.gz') || /^[a-z][a-z\d+.-]*:\/\//iu.test(source)) {
            throw new InputError('Provide an event ID or a local .json.gz recording.');
        }
        return await decode((options.createReadStream || createReadStream)(source));
    } catch (error) {
        if (error instanceof InputError) throw error;
        // Native IO, fetch and JSON errors can contain private paths, signed URLs or payload text.
        throw new InputError('Could not read diagnostic recording. Check its format, access and connection.');
    }
}
