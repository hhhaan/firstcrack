import { R2_TRANSFER_TIMEOUT_MS, withDeadline } from '@shared/lib/network-deadlines';
import { supabase } from '@shared/lib/supabase';

type PresignedUrlResponse = { url: string };

export const fetchTsvFromR2 = async (key: string): Promise<string> => {
    const { data, error } = await supabase.functions.invoke<PresignedUrlResponse>('get-download-url', {
        body: { key },
    });
    if (error) throw Object.assign(new Error(`Failed to get download URL: ${error.message}`), { cause: error });
    if (!data?.url) throw new Error('Failed to get download URL');

    const res = await fetch(data.url, { signal: withDeadline(R2_TRANSFER_TIMEOUT_MS) });
    if (!res.ok) {
        const text = await res.text().catch(() => '');
        throw new Error(`R2 download failed (${res.status})${text ? `: ${text}` : ''}`);
    }
    return res.text();
};

export const requestUploadUrl = async (
    sessionId: string,
    kind: 'profile' | 'bbp' = 'profile',
    ownerUserId?: string,
): Promise<string> => {
    const { data, error } = await supabase.functions.invoke<PresignedUrlResponse>('get-upload-url', {
        body: { sessionId, kind, ownerUserId },
    });
    if (error) throw Object.assign(new Error(`Failed to get upload URL: ${error.message}`), { cause: error });
    if (!data?.url) throw new Error('Failed to get upload URL');
    return data.url;
};

export const profileKeyForUser = (userId: string, sessionId: string): string => `profiles/${userId}/${sessionId}.tsv`;

export const bbpKeyForUser = (userId: string, sessionId: string): string => `profiles/${userId}/${sessionId}.bbp.tsv`;
