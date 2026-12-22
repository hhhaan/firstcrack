/** Listing and deleting by key, so the loop below runs in tests without an R2 client. */
export type PrefixStore = {
    /** Up to 1,000 keys that start with `prefix`. */
    list: (prefix: string) => Promise<string[]>;
    remove: (key: string) => Promise<void>;
};

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DELETE_CONCURRENCY = 8;
/** 1,000 keys per listing: this stops a runaway loop far past any real account. */
const MAX_LIST_ROUNDS = 200;

/**
 * Curve files of one workspace owner live under `profiles/{userId}/` (`_shared/r2.ts`).
 * Members upload into the owner's prefix, so this prefix holds the owner's whole workspace.
 */
export const userObjectPrefix = (userId: string): string => {
    if (!UUID_RE.test(userId)) throw new Error('Invalid user id');
    return `profiles/${userId}/`;
};

/**
 * Deletes every object under the user's prefix and returns the count. Each round lists from
 * the start, so keys removed mid-listing never hide others.
 */
export const deleteObjectsUnderUserPrefix = async (store: PrefixStore, userId: string): Promise<number> => {
    const prefix = userObjectPrefix(userId);
    let deleted = 0;
    for (let round = 0; round < MAX_LIST_ROUNDS; round++) {
        const keys = (await store.list(prefix)).filter((key) => key.startsWith(prefix));
        if (keys.length === 0) return deleted;
        for (let i = 0; i < keys.length; i += DELETE_CONCURRENCY) {
            await Promise.all(keys.slice(i, i + DELETE_CONCURRENCY).map((key) => store.remove(key)));
        }
        deleted += keys.length;
    }
    throw new Error('R2 prefix still listed objects after the round limit');
};
