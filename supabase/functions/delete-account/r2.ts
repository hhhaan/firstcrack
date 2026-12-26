import { DeleteObjectCommand, ListObjectsV2Command, S3Client } from 'npm:@aws-sdk/client-s3@3';
import { deleteObjectsUnderUserPrefix } from './objects.ts';

type Env = (name: string) => string | undefined;

/**
 * Uses the R2 credentials of the presign functions (`R2_*`), which then need list and
 * delete on the bucket. Single-object deletes avoid the checksum header that a batch
 * delete needs on R2.
 */
export const r2UserDeleter =
    (env: Env) =>
    async (userId: string): Promise<number> => {
        const accountId = env('R2_ACCOUNT_ID');
        const bucket = env('R2_BUCKET_NAME');
        const accessKeyId = env('R2_ACCESS_KEY_ID');
        const secretAccessKey = env('R2_SECRET_ACCESS_KEY');
        if (!accountId || !bucket || !accessKeyId || !secretAccessKey) {
            throw new Error('R2 credentials are not configured');
        }
        const client = new S3Client({
            region: 'auto',
            endpoint: `https://${accountId}.r2.cloudflarestorage.com`,
            credentials: { accessKeyId, secretAccessKey },
        });
        return deleteObjectsUnderUserPrefix(
            {
                list: async (prefix) => {
                    const page = await client.send(
                        new ListObjectsV2Command({ Bucket: bucket, Prefix: prefix, MaxKeys: 1000 }),
                    );
                    return (page.Contents ?? []).flatMap((object) => (object.Key ? [object.Key] : []));
                },
                remove: async (key) => {
                    await client.send(new DeleteObjectCommand({ Bucket: bucket, Key: key }));
                },
            },
            userId,
        );
    };
