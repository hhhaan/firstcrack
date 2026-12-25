import { supabase } from '@shared/lib/supabase';
import { MAX_CURVE_BYTES } from '@shared/lib/tsv';

type PresignedUrlResponse = { url: string };

const curveTooLarge = () => new Error(`R2 download failed: curve is larger than ${MAX_CURVE_BYTES} bytes`);

/** Stops reading as soon as the body passes the limit, so an oversized file never fills memory. */
const readCurveText = async (res: Response): Promise<string> => {
    const reader = res.body?.getReader();
    if (Number(res.headers.get('Content-Length')) > MAX_CURVE_BYTES) {
        await reader?.cancel().catch(() => {});
        throw curveTooLarge();
    }
    if (!reader) return '';
    const decoder = new TextDecoder();
    let text = '';
    let size = 0;
    for (;;) {
        const { done, value } = await reader.read();
        if (done) return text + decoder.decode();
        size += value.byteLength;
        if (size > MAX_CURVE_BYTES) {
            await reader.cancel().catch(() => {});
            throw curveTooLarge();
        }
        text += decoder.decode(value, { stream: true });
    }
};

export const fetchTsvFromR2 = async (key: string): Promise<string> => {
    const { data, error } = await supabase.functions.invoke<PresignedUrlResponse>('get-download-url', {
        body: { key },
    });
    if (error) throw new Error(`Failed to get download URL: ${error.message}`);
    if (!data?.url) throw new Error('Failed to get download URL');

    const res = await fetch(data.url);
    if (!res.ok) {
        const text = await res.text().catch(() => '');
        throw new Error(`R2 download failed (${res.status})${text ? `: ${text}` : ''}`);
    }
    return readCurveText(res);
};

/** The URL accepts exactly `content`: its UTF-8 length is signed, and fetch sends that length for a string body. */
export const requestUploadUrl = async (
    sessionId: string,
    kind: 'profile' | 'bbp',
    ownerUserId: string,
    content: string,
): Promise<string> => {
    const byteSize = new TextEncoder().encode(content).byteLength;
    // Same wording as a rejected PUT, so the upload is not retried and the local file stays.
    if (byteSize > MAX_CURVE_BYTES) throw new Error(`R2 upload failed (413): curve is ${byteSize} bytes`);
    const { data, error } = await supabase.functions.invoke<PresignedUrlResponse>('get-upload-url', {
        body: { sessionId, kind, ownerUserId, byteSize },
    });
    if (error) throw new Error(`Failed to get upload URL: ${error.message}`);
    if (!data?.url) throw new Error('Failed to get upload URL');
    return data.url;
};

export const profileKeyForUser = (userId: string, sessionId: string): string => `profiles/${userId}/${sessionId}.tsv`;

export const bbpKeyForUser = (userId: string, sessionId: string): string => `profiles/${userId}/${sessionId}.bbp.tsv`;
