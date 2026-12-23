/**
 * Opaque list cursor: base64url(JSON [updated_at, id]) + "." + base64url(HMAC-SHA256).
 * The MAC also covers the list op, so a cursor from one endpoint is rejected on another.
 * `updated_at` stays the exact string the database returned (microseconds included), never a JS Date.
 */

export type CursorPosition = { updated_at: string; id: string };

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const DB_TIMESTAMP_RE = /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}(\.\d{1,6})?(Z|[+-]\d{2}(:?\d{2})?)$/;

/** Shortest secret we accept; shorter values mean the operator set something by mistake. */
export const MIN_CURSOR_SECRET_LENGTH = 32;

const encoder = new TextEncoder();

function toBase64Url(bytes: Uint8Array): string {
    let binary = '';
    for (const byte of bytes) binary += String.fromCodePoint(byte);
    return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replaceAll('=', '');
}

function fromBase64Url(text: string): Uint8Array<ArrayBuffer> | null {
    try {
        const binary = atob(text.replace(/-/g, '+').replace(/_/g, '/'));
        return Uint8Array.from(binary, (char) => char.codePointAt(0) ?? 0);
    } catch {
        return null;
    }
}

function hmacKey(secret: string, usage: 'sign' | 'verify') {
    return crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, [usage]);
}

export function isCursorPosition(value: unknown): value is CursorPosition {
    if (!value || typeof value !== 'object') return false;
    const { updated_at, id } = value as Record<string, unknown>;
    return (
        typeof updated_at === 'string' && DB_TIMESTAMP_RE.test(updated_at) && typeof id === 'string' && UUID_RE.test(id)
    );
}

export async function signCursor(secret: string, op: string, position: CursorPosition): Promise<string> {
    const payload = toBase64Url(encoder.encode(JSON.stringify([position.updated_at, position.id])));
    const mac = await crypto.subtle.sign('HMAC', await hmacKey(secret, 'sign'), encoder.encode(`${op}\n${payload}`));
    return `${payload}.${toBase64Url(new Uint8Array(mac))}`;
}

/** Null for any cursor we did not issue for this op. Signature is checked before the payload is parsed. */
export async function verifyCursor(secret: string, op: string, cursor: string): Promise<CursorPosition | null> {
    const [payload, mac, ...rest] = cursor.split('.');
    if (!payload || !mac || rest.length > 0) return null;
    const signature = fromBase64Url(mac);
    if (signature?.byteLength !== 32) return null;
    const valid = await crypto.subtle.verify(
        'HMAC',
        await hmacKey(secret, 'verify'),
        signature,
        encoder.encode(`${op}\n${payload}`),
    );
    if (!valid) return null;
    const bytes = fromBase64Url(payload);
    if (!bytes) return null;
    try {
        const decoded: unknown = JSON.parse(new TextDecoder().decode(bytes));
        if (!Array.isArray(decoded) || decoded.length !== 2) return null;
        const position = { updated_at: decoded[0], id: decoded[1] };
        return isCursorPosition(position) ? position : null;
    } catch {
        return null;
    }
}
