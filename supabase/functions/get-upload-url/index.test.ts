import { beforeEach, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({
    handler: null as null | ((req: Request) => Promise<Response>),
    presign: vi.fn(async () => 'https://r2.example.test/signed'),
}));
const MAX = vi.hoisted(() => 20 * 1024 * 1024);

vi.mock('../_shared/auth.ts', () => ({
    corsHeaders: {},
    jsonResponse: (body: unknown, status = 200) => new Response(JSON.stringify(body), { status }),
    getAuthenticatedUser: async () => ({ id: 'user' }),
    resolveWorkspaceOwner: async (_req: Request, requested: string) => requested,
}));
vi.mock('../_shared/r2.ts', () => ({
    isValidSessionId: () => true,
    isValidUserId: () => true,
    MAX_CURVE_BYTES: MAX,
    presignUploadUrl: state.presign,
}));
vi.mock('../_shared/sentry.ts', () => ({
    captureEdgeException: async () => {},
    serveWithSentry: (_name: string, handler: (req: Request) => Promise<Response>) => {
        state.handler = handler;
    },
}));

const request = async (byteSize: unknown) =>
    (
        await state.handler?.(
            new Request('http://x', {
                method: 'POST',
                body: JSON.stringify({ sessionId: 'session', kind: 'bbp', ownerUserId: 'owner', byteSize }),
            }),
        )
    )?.status;

beforeEach(async () => {
    state.presign.mockClear();
    await import('./index.ts');
});

it('signs exactly the declared size', async () => {
    expect(await request(MAX)).toBe(200);
    expect(state.presign).toHaveBeenCalledWith('owner', 'session', 'bbp', MAX);
});

it.each([
    [undefined, 400],
    [null, 400],
    ['10', 400],
    [0, 400],
    [1.5, 400],
    [MAX + 1, 413],
])('refuses size %s with %i', async (byteSize, status) => {
    expect(await request(byteSize)).toBe(status);
    expect(state.presign).not.toHaveBeenCalled();
});
