import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { invoke } = vi.hoisted(() => ({ invoke: vi.fn() }));
vi.mock('@shared/lib/supabase', () => ({ supabase: { functions: { invoke } } }));

import { fetchTsvFromR2, requestUploadUrl } from './r2';
import { MAX_CURVE_BYTES } from './tsv';

const CHUNK = 1024 * 1024;

describe('curve size limit', () => {
    beforeEach(() => {
        invoke.mockReset();
        invoke.mockResolvedValue({ data: { url: 'https://r2.test/key' }, error: null });
    });
    afterEach(() => vi.unstubAllGlobals());

    const serve = (body: BodyInit | null, headers?: HeadersInit) =>
        vi.stubGlobal(
            'fetch',
            vi.fn(async () => new Response(body, { headers })),
        );

    it('joins characters split between chunks', async () => {
        const bytes = new TextEncoder().encode('time\tbt\n# 로스팅\n');
        serve(
            new ReadableStream({
                start(controller) {
                    for (const byte of bytes) controller.enqueue(new Uint8Array([byte]));
                    controller.close();
                },
            }),
        );
        expect(await fetchTsvFromR2('key')).toBe('time\tbt\n# 로스팅\n');
    });

    it('stops reading an endless body just past the limit', async () => {
        let sent = 0;
        const cancel = vi.fn();
        serve(
            new ReadableStream({
                pull(controller) {
                    sent += CHUNK;
                    controller.enqueue(new Uint8Array(CHUNK));
                },
                cancel,
            }),
        );
        await expect(fetchTsvFromR2('key')).rejects.toThrow('larger than');
        expect(cancel).toHaveBeenCalled();
        expect(sent).toBeLessThanOrEqual(MAX_CURVE_BYTES + 2 * CHUNK);
    });

    it('rejects by Content-Length before reading', async () => {
        serve('short', { 'Content-Length': String(MAX_CURVE_BYTES + 1) });
        await expect(fetchTsvFromR2('key')).rejects.toThrow('larger than');
    });

    it('declares the UTF-8 size of the upload', async () => {
        await requestUploadUrl('session', 'bbp', 'owner', '한글');
        expect(invoke).toHaveBeenCalledWith(
            'get-upload-url',
            expect.objectContaining({
                body: { sessionId: 'session', kind: 'bbp', ownerUserId: 'owner', byteSize: 6 },
            }),
        );
    });

    it('refuses an oversized upload without asking for a URL', async () => {
        const content = 'x'.repeat(MAX_CURVE_BYTES + 1);
        await expect(requestUploadUrl('session', 'profile', 'owner', content)).rejects.toThrow(
            /R2 upload failed \(413\)/,
        );
        expect(invoke).not.toHaveBeenCalled();
    });
});
