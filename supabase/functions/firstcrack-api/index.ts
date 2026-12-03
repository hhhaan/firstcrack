import { captureEdgeException, serveWithSentry } from '../_shared/sentry.ts';
import { apiGateway } from './db.ts';
import { type ApiGateway, createApiHandler } from './handler.ts';
import { curveReader } from './r2.ts';

// Nothing here may throw at load: the deploy probe calls every function with secrets unset.
const env = (name: string) => Deno.env.get(name);
let gateway: ApiGateway | undefined;

const handler = createApiHandler({
    enabled: env('FIRSTCRACK_API_ENABLED') === 'true',
    cursorSecret: env('FIRSTCRACK_API_CURSOR_SECRET'),
    gateway: () => {
        if (gateway) return gateway;
        const url = env('FIRSTCRACK_API_DATABASE_URL');
        if (!url) throw new Error('FIRSTCRACK_API_DATABASE_URL is not configured');
        gateway = apiGateway(url);
        return gateway;
    },
    getCurve: curveReader(env),
    reportError: (error, stage) =>
        captureEdgeException(error, { function: 'firstcrack-api', status: 503, tags: { stage } }),
});

serveWithSentry('firstcrack-api', handler);
