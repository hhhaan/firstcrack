import { R2_TRANSFER_TIMEOUT_MS, withDeadline } from '@shared/lib/network-deadlines';
import { bbpKeyForUser, profileKeyForUser, requestUploadUrl } from '@shared/lib/r2';
import { supabase } from '@shared/lib/supabase';
import type { CropsterImportedBatch } from '@shared/types/cropster-import';
import type { Json } from '@shared/types/database.types';
import { z } from 'zod';

const importResponse = z.object({
    session_id: z.string().uuid(),
    imported: z.boolean(),
    enriched: z.boolean(),
    tsv_path: z.string().nullable(),
    bbp_tsv_path: z.string().nullable(),
});

export interface CropsterImportResult {
    sessionId: string;
    status: 'imported' | 'enriched' | 'duplicate';
}

export class CropsterImportError extends Error {
    constructor(
        public readonly code: 'import-conflict' | 'curve-upload-failed',
        public readonly cause: unknown,
    ) {
        super(code);
        this.name = 'CropsterImportError';
    }
}

export const fetchCropsterImportMatches = async (ownerId: string, sourceIds: string[]) => {
    if (!ownerId) throw new Error('Workspace is not ready');
    const ids = [...new Set(sourceIds)];
    const matches: { import_external_id: string | null; tsv_path: string | null; bbp_tsv_path: string | null }[] = [];
    for (let offset = 0; offset < ids.length; offset += 500) {
        const { data, error } = await supabase
            .from('roast_sessions')
            .select('import_external_id,tsv_path,bbp_tsv_path')
            .eq('user_id', ownerId)
            .eq('import_source', 'cropster')
            .in('import_external_id', ids.slice(offset, offset + 500));
        if (error) throw error;
        matches.push(...data);
    }
    return matches;
};

/** A failed upload leaves a deduplicated summary; re-selecting the file safely retries missing curves. */
export const importCropsterRoast = async (
    ownerId: string,
    batch: CropsterImportedBatch,
): Promise<CropsterImportResult> => {
    if (!ownerId) throw new Error('Workspace is not ready');
    if (
        !batch.roastedAt ||
        !Number.isFinite(Date.parse(batch.roastedAt)) ||
        (batch.weightGrams !== null && (!Number.isFinite(batch.weightGrams) || batch.weightGrams < 0))
    ) {
        throw new Error('Cropster import requires the original roast date and valid charge weight');
    }
    const session: Json = JSON.parse(JSON.stringify({ ...batch.session, weight_grams: batch.weightGrams ?? 0 }));
    const sha256 = async (content: string | null) =>
        content === null
            ? undefined
            : Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(content))))
                  .map((byte) => byte.toString(16).padStart(2, '0'))
                  .join('');
    const [roastHash, bbpHash] = await Promise.all([sha256(batch.tsv), sha256(batch.bbpTsv)]);
    const base = {
        p_source_summary: JSON.parse(JSON.stringify(batch.provenance)) as Json,
        p_tsv_sha256: roastHash,
        p_bbp_sha256: bbpHash,
        p_owner_id: ownerId,
        p_external_id: batch.sourceId,
        p_session: session,
        p_file_name: batch.fileName,
    };
    const { data, error } = await supabase.rpc('import_cropster_roast', base);
    if (error) {
        if (error.message.includes('Cropster source conflicts'))
            throw new CropsterImportError('import-conflict', error);
        throw error;
    }
    const initial = importResponse.parse(data);
    let enriched = false;
    try {
        for (const [kind, content, existing] of [
            ['profile', batch.tsv, initial.tsv_path],
            ['bbp', batch.bbpTsv, initial.bbp_tsv_path],
        ] as const) {
            if (content === null || existing !== null) continue;
            const url = await requestUploadUrl(initial.session_id, kind, ownerId);
            const response = await fetch(url, {
                method: 'PUT',
                body: content,
                headers: { 'Content-Type': 'text/tab-separated-values' },
                signal: withDeadline(R2_TRANSFER_TIMEOUT_MS),
            });
            if (!response.ok) throw new Error(`R2 Cropster upload failed (${response.status})`);
            const paths =
                kind === 'profile'
                    ? { p_tsv_path: profileKeyForUser(ownerId, initial.session_id) }
                    : { p_bbp_tsv_path: bbpKeyForUser(ownerId, initial.session_id) };
            const { data: finalized, error: finalizeError } = await supabase.rpc('import_cropster_roast', {
                ...base,
                ...paths,
            });
            if (finalizeError) throw finalizeError;
            enriched = importResponse.parse(finalized).enriched || enriched;
        }
        return {
            sessionId: initial.session_id,
            status: initial.imported ? 'imported' : enriched ? 'enriched' : 'duplicate',
        };
    } catch (error) {
        throw new CropsterImportError('curve-upload-failed', error);
    }
};
