import { GetObjectCommand, S3Client } from 'npm:@aws-sdk/client-s3@3';
import type { CurveObject } from './handler.ts';

type Env = (name: string) => string | undefined;

/**
 * Curve reads use a read-only R2 token of their own (`FIRSTCRACK_API_R2_*`), never the presign
 * credentials in `_shared/r2.ts`. Account and bucket names are shared with the other R2 functions.
 */
export function curveReader(env: Env): (key: string) => Promise<CurveObject | null> {
    let client: S3Client | undefined;
    return async (key) => {
        const accountId = env('R2_ACCOUNT_ID');
        const bucket = env('R2_BUCKET_NAME');
        const accessKeyId = env('FIRSTCRACK_API_R2_ACCESS_KEY_ID');
        const secretAccessKey = env('FIRSTCRACK_API_R2_SECRET_ACCESS_KEY');
        if (!accountId || !bucket || !accessKeyId || !secretAccessKey)
            throw new Error('firstcrack-api R2 read credentials are not configured');
        client ??= new S3Client({
            region: 'auto',
            endpoint: `https://${accountId}.r2.cloudflarestorage.com`,
            credentials: { accessKeyId, secretAccessKey },
        });
        try {
            const result = await client.send(new GetObjectCommand({ Bucket: bucket, Key: key }));
            return {
                contentLength: result.ContentLength,
                body: result.Body ? (result.Body.transformToWebStream() as ReadableStream<Uint8Array>) : null,
            };
        } catch (error) {
            const name = (error as { name?: unknown })?.name;
            const status = (error as { $metadata?: { httpStatusCode?: number } })?.$metadata?.httpStatusCode;
            if (name === 'NoSuchKey' || status === 404) return null;
            throw error;
        }
    };
}
