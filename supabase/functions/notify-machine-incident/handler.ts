/** Authenticated, bounded incident notifications; claims are consumed before sending. */
import { NOTIFY_TIMEOUT_MS, withDeadline } from '../_shared/http.ts';

export type Incident = {
    incident_id: string;
    outcome: 'opened' | 'prolonged' | 'recovered';
    reason: 'stale' | 'null' | 'poll_error' | 'reconnecting' | 'disconnected';
    elapsed_ms: number;
    workspace_owner_id: string;
    sidecar_incident_id?: string;
};

type SlackPayload = { text: string; blocks: unknown[] };
type Dependencies = {
    getAuthenticatedUser: (req: Request) => Promise<{ id: string } | null>;
    resolveWorkspaceOwner: (req: Request, owner: string, actor: string) => Promise<string | null>;
    businessName: (owner: string) => Promise<string | null>;
    claim: (actor: string, owner: string, incident: Incident) => Promise<string>;
    webhook: () => string | undefined;
    send: (url: string, payload: SlackPayload) => Promise<boolean>;
};
const MAX_BODY_BYTES = 2048;
const ID = /^[0-9a-f]{32}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const OUTCOMES = { opened: '연결 이상 감지', prolonged: '연결 이상 지속', recovered: '온도 수신 복구' };
const REASONS = {
    stale: '온도 수신 지연', null: '온도 값 없음', poll_error: '온도 요청 실패',
    reconnecting: '재연결 중', disconnected: '연결 끊김',
};
const FIELDS = new Set(['incident_id', 'outcome', 'reason', 'elapsed_ms', 'workspace_owner_id', 'sidecar_incident_id']);
const cors = {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), {
    status, headers: { ...cors, 'Content-Type': 'application/json' },
});

function validIncident(value: unknown): value is Incident {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
    const body = value as Record<string, unknown>;
    return Object.keys(body).every((key) => FIELDS.has(key)) &&
        typeof body.incident_id === 'string' && ID.test(body.incident_id) &&
        typeof body.workspace_owner_id === 'string' && UUID.test(body.workspace_owner_id) &&
        typeof body.outcome === 'string' && Object.hasOwn(OUTCOMES, body.outcome) &&
        typeof body.reason === 'string' && Object.hasOwn(REASONS, body.reason) &&
        typeof body.elapsed_ms === 'number' && Number.isInteger(body.elapsed_ms) &&
        body.elapsed_ms >= 0 && body.elapsed_ms <= 86_400_000 &&
        (body.outcome !== 'prolonged' || body.elapsed_ms >= 60_000) &&
        (body.sidecar_incident_id === undefined ||
            typeof body.sidecar_incident_id === 'string' && ID.test(body.sidecar_incident_id));
}

export function validWebhook(value: string | undefined): value is string {
    // The dedicated incoming webhook is pinned to the verified Slack workspace.
    return typeof value === 'string' &&
        /^https:\/\/hooks\.slack\.com\/services\/T0B5C2586RX\/[A-Za-z0-9]+\/[A-Za-z0-9]+$/.test(value);
}

async function readBody(req: Request): Promise<unknown> {
    if (!req.body) return null;
    const reader = req.body.getReader();
    const chunks: Uint8Array[] = [];
    let length = 0;
    try {
        while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            length += value.byteLength;
            if (length > MAX_BODY_BYTES) {
                await reader.cancel();
                throw new RangeError('body_too_large');
            }
            chunks.push(value);
        }
    } finally {
        reader.releaseLock();
    }
    const bytes = new Uint8Array(length);
    let offset = 0;
    for (const chunk of chunks) {
        bytes.set(chunk, offset);
        offset += chunk.byteLength;
    }
    return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
}

function message(incident: Incident, owner: string, businessName: string | null): SlackPayload {
    const name = businessName?.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 60);
    const workspace = name && !/[@<>]|:\/\/|www\./i.test(name) ? name : `사업장 ${owner.slice(0, 8)}`;
    const seconds = Math.floor(incident.elapsed_ms / 1000);
    const duration = seconds < 60 ? `${seconds}초` : `${Math.floor(seconds / 60)}분 ${seconds % 60}초`;
    const summary = `로스팅 중 장비 ${OUTCOMES[incident.outcome]} · ${duration} · 참조 ${incident.incident_id.slice(0, 8)}`;
    const text = `${workspace}\n${summary}\n${incident.outcome === 'recovered' ? '최초 증상' : '관측'}: ${REASONS[incident.reason]}` +
        (incident.sidecar_incident_id ? `\n장비 참조 ${incident.sidecar_incident_id.slice(0, 8)}` : '');
    return { text: summary, blocks: [{ type: 'section', text: { type: 'plain_text', text, emoji: false } }] };
}

export function createHandler(deps: Dependencies) {
    return async (req: Request): Promise<Response> => {
        if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
        if (req.method !== 'POST') return json({ ok: false, error: 'method_not_allowed' }, 405);
        const size = req.headers.get('content-length');
        if (size && (!/^\d+$/.test(size) || Number(size) > MAX_BODY_BYTES)) {
            return json({ ok: false, error: 'body_too_large' }, 413);
        }
        if (req.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== 'application/json') {
            return json({ ok: false, error: 'invalid_content_type' }, 400);
        }
        try {
            const user = await deps.getAuthenticatedUser(req);
            if (!user) return json({ ok: false, error: 'unauthorized' }, 401);
            let body: unknown;
            try {
                body = await readBody(req);
            } catch (err) {
                return json({ ok: false, error: 'invalid_body' }, err instanceof RangeError ? 413 : 400);
            }
            if (!validIncident(body)) return json({ ok: false, error: 'invalid_incident' }, 400);
            const owner = await deps.resolveWorkspaceOwner(req, body.workspace_owner_id, user.id);
            if (!owner) return json({ ok: false, error: 'forbidden' }, 403);
            const webhook = deps.webhook();
            if (!validWebhook(webhook)) {
                console.error('[notify-machine-incident] configuration_invalid');
                return json({ ok: false, error: 'not_configured', retryable: false }, 503);
            }
            let name: string | null = null;
            try {
                name = await deps.businessName(owner);
            } catch {
                console.error('[notify-machine-incident] workspace_label_unavailable');
            }
            const payload = message(body, owner, name);
            const claim = await deps.claim(user.id, owner, body);
            if (claim === 'forbidden') return json({ ok: false, error: 'forbidden' }, 403);
            if (claim === 'invalid') return json({ ok: false, error: 'invalid_incident' }, 400);
            if (['duplicate', 'out_of_order', 'rate_limited'].includes(claim)) {
                return json({ ok: true, status: 'suppressed' });
            }
            if (claim !== 'claimed') return json({ ok: false, error: 'claim_failed', retryable: true }, 503);
            // A committed claim is never released: timeouts can mean Slack already accepted it.
            try {
                if (await deps.send(webhook, payload)) return json({ ok: true, status: 'sent' });
            } catch { /* No exception text or webhook details leave this boundary. */ }
            console.error('[notify-machine-incident] delivery_failed');
            return json({ ok: false, error: 'delivery_failed', retryable: false }, 502);
        } catch {
            console.error('[notify-machine-incident] preparation_failed');
            return json({ ok: false, error: 'preparation_failed', retryable: true }, 503);
        }
    };
}

export async function postMachineSlack(url: string, payload: SlackPayload): Promise<boolean> {
    try {
        const response = await fetch(url, {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload), signal: withDeadline(NOTIFY_TIMEOUT_MS), redirect: 'error',
        });
        await response.body?.cancel();
        if (!response.ok) console.error('[notify-machine-incident] slack_http_failed', response.status);
        return response.ok;
    } catch {
        console.error('[notify-machine-incident] slack_request_failed');
        return false;
    }
}
