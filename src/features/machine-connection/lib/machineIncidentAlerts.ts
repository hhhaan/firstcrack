import { type MachineIncidentAlertBody as AlertBody, notifyMachineIncident } from '@entities/machine';

type AlertReason = AlertBody['reason'];
type AlertOutcome = AlertBody['outcome'];
type Context = {
    userId: string | null;
    workspaceOwnerId: string | null;
    machineKey: string | null;
    simulator: boolean;
};
type Incident = {
    id: string;
    reason: AlertReason;
    startedAt: number;
    ownerId: string;
    sidecarId?: string;
    recovered: boolean;
    openingFailed: boolean;
};

const ID = /^[a-f0-9]{32}$/;
const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const REASONS = new Set<string>(['stale', 'null', 'poll_error', 'reconnecting', 'disconnected']);
const PROLONGED_MS = 60_000;
const TIMEOUT_MS = 5000;
const RETRY_DELAYS_MS = [2000, 10_000, 30_000, 60_000];
let context: Context | null = null;
let incident: Incident | null = null;
let prolongedTimer: ReturnType<typeof setTimeout> | undefined;
let generation = 0;
let queue: { body: AlertBody; incident: Incident }[] = [];
let draining = false;
let inFlight: AbortController | null = null;
let retryTimer: ReturnType<typeof setTimeout> | undefined;
let finishRetry: (() => void) | undefined;
let currentDelivery: { body: AlertBody; incident: Incident } | null = null;

/** Cancel outbound work; never change the machine, roast, or operator notice. */
export const cancelMachineIncidentAlerts = () => {
    generation += 1;
    incident = null;
    queue = [];
    if (prolongedTimer !== undefined) clearTimeout(prolongedTimer);
    prolongedTimer = undefined;
    inFlight?.abort();
    if (retryTimer !== undefined) clearTimeout(retryTimer);
    retryTimer = undefined;
    finishRetry?.();
    finishRetry = undefined;
};

export const setMachineIncidentAlertContext = (next: Context | null) => {
    if (
        context?.userId !== next?.userId ||
        context?.workspaceOwnerId !== next?.workspaceOwnerId ||
        context?.machineKey !== next?.machineKey ||
        context?.simulator !== next?.simulator
    ) {
        cancelMachineIncidentAlerts();
    }
    context = next;
};

const drain = async () => {
    if (draining) return;
    draining = true;
    const epoch = generation;
    try {
        while (queue.length > 0 && epoch === generation) {
            const next = queue.shift();
            if (!next) break;
            const { body, incident: current } = next;
            if (current.openingFailed || (body.outcome === 'prolonged' && current.recovered)) continue;
            currentDelivery = next;
            let delivered = false;
            for (let attempt = 0; attempt <= RETRY_DELAYS_MS.length && epoch === generation; attempt++) {
                if (body.outcome === 'prolonged' && current.recovered) break;
                const controller = new AbortController();
                inFlight = controller;
                let timeout: ReturnType<typeof setTimeout> | undefined;
                let retryable = false;
                try {
                    // Race also bounds an auth refresh that never reaches fetch.
                    const result = await Promise.race([
                        notifyMachineIncident(body, controller.signal),
                        new Promise<'retry' | 'stop'>((resolve) => {
                            controller.signal.addEventListener('abort', () => resolve('stop'), { once: true });
                            timeout = setTimeout(() => {
                                resolve('retry');
                                controller.abort();
                            }, TIMEOUT_MS);
                        }),
                    ]);
                    delivered = result === 'delivered';
                    retryable = result === 'retry';
                } catch {
                    retryable = true;
                } finally {
                    if (timeout !== undefined) clearTimeout(timeout);
                    if (inFlight === controller) inFlight = null;
                }
                if (!retryable || attempt === RETRY_DELAYS_MS.length || epoch !== generation) break;
                await new Promise<void>((resolve) => {
                    finishRetry = resolve;
                    retryTimer = setTimeout(() => {
                        finishRetry = undefined;
                        retryTimer = undefined;
                        resolve();
                    }, RETRY_DELAYS_MS[attempt]);
                });
            }
            if (body.outcome === 'opened' && !delivered) current.openingFailed = true;
            currentDelivery = null;
        }
    } finally {
        draining = false;
        if (queue.length > 0) void drain();
    }
};

const enqueue = (current: Incident, outcome: AlertOutcome) => {
    // Three transitions per incident; cap backlog during rapid fresh/fault flapping.
    if (queue.length >= 6) return;
    const body: AlertBody = {
        incident_id: current.id,
        outcome,
        reason: current.reason,
        elapsed_ms: Math.min(86_400_000, Math.max(0, Math.floor(Date.now() - current.startedAt))),
        workspace_owner_id: current.ownerId,
        ...(current.sidecarId ? { sidecar_incident_id: current.sidecarId } : {}),
    };
    queue.push({ body, incident: current });
    void drain();
};

export const openMachineIncidentAlert = (input: {
    id: string;
    reason: string;
    startedAt: number;
    sidecarId?: string;
    phase: string;
}) => {
    if (
        !import.meta.env.PROD ||
        incident ||
        !context?.userId ||
        !context.workspaceOwnerId ||
        !UUID.test(context.workspaceOwnerId) ||
        !context.machineKey ||
        context.simulator ||
        queue.length >= 4 ||
        input.phase !== 'roasting' ||
        !Number.isFinite(input.startedAt) ||
        !ID.test(input.id) ||
        !REASONS.has(input.reason)
    )
        return;
    const current: Incident = {
        id: input.id,
        reason: input.reason as AlertReason,
        startedAt: Math.min(Date.now(), input.startedAt),
        ownerId: context.workspaceOwnerId,
        recovered: false,
        openingFailed: false,
        ...(input.sidecarId && ID.test(input.sidecarId) ? { sidecarId: input.sidecarId } : {}),
    };
    incident = current;
    enqueue(current, 'opened');
    prolongedTimer = setTimeout(
        () => {
            prolongedTimer = undefined;
            if (incident === current) enqueue(current, 'prolonged');
        },
        Math.max(0, PROLONGED_MS - (Date.now() - current.startedAt)),
    );
};

/** UI recovery can use a cached clock; alerts require an actually new temperature. */
export const observeMachineIncidentRecovery = (fresh: boolean, sidecarId?: string) => {
    const current = incident;
    if (!current) return;
    if (sidecarId && ID.test(sidecarId)) current.sidecarId = sidecarId;
    if (!fresh || sidecarId) return;
    if (prolongedTimer !== undefined) clearTimeout(prolongedTimer);
    prolongedTimer = undefined;
    incident = null;
    current.recovered = true;
    if (currentDelivery?.incident === current && currentDelivery.body.outcome === 'prolonged') {
        inFlight?.abort();
        if (retryTimer !== undefined) clearTimeout(retryTimer);
        retryTimer = undefined;
        finishRetry?.();
        finishRetry = undefined;
    }
    queue = queue.filter((entry) => entry.incident !== current || entry.body.outcome !== 'prolonged');
    enqueue(current, 'recovered');
};
