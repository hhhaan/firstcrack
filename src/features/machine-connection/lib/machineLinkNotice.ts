import { i18n } from '@shared/i18n';
import { createBtFilter } from '@shared/lib/btFilter';
import { captureMachineLinkIncident } from '@shared/lib/sentry';
import { useToastStore } from '@shared/store/toast';
import {
    cancelMachineIncidentAlerts,
    observeMachineIncidentRecovery,
    openMachineIncidentAlert,
} from './machineIncidentAlerts';

/**
 * In-app notice when a link that was already up becomes unstable.
 * Toast dedupe only lasts while the toast is visible — `faultOpen` suppresses
 * repeats across dismiss, poll retries, reconnect attempts, and screen changes.
 * Cleared only after a connected sample with a non-stale temperature.
 * A repeated device clock (`retransmit`) is still a received temperature.
 */

export const LINK_FAULT_THRESHOLD = 3;

export type LinkReadingQuality = 'valid' | 'stale' | 'retransmit' | 'null' | 'spike' | 'poll_error' | 'reconnecting';

export type LinkSample = {
    phase?: string;
    incidentId?: string;
    deviceTimestamp?: number;
    connected?: boolean;
    reconnecting?: boolean;
    observation?: LinkReadingQuality;
    bt?: number | null;
};

type LinkState = {
    confirmed: boolean;
    faultOpen: boolean;
    consecutive: number;
    connectAttempt: boolean;
};

const COMM_FAULT: ReadonlySet<LinkReadingQuality> = new Set(['stale', 'null', 'poll_error']);

const fresh = (): LinkState => ({
    confirmed: false,
    faultOpen: false,
    consecutive: 0,
    connectAttempt: false,
});

let link = fresh();
let filterBt = createBtFilter();
let roastWatch = false;
/** Bumped on user disconnect / connect attempt so in-flight polls cannot re-arm. */
let linkGeneration = 0;
/** After an explicit disconnect, ignore connected samples until one reports disconnected. */
let ignoreConnected = false;
let lastHealthyAt: number | null = null;
let lastDeviceTimestamp: number | null = null;
let lastPhase = 'unknown';
let suspectAt: number | null = null;
let pendingCounts: Parameters<typeof captureMachineLinkIncident>[0]['counts'] = {};
let incident: {
    id: string;
    sidecarId?: string;
    startedAt: number;
    reason: string;
    source: 'active_roast' | 'machines';
    phase: string;
    counts: Parameters<typeof captureMachineLinkIncident>[0]['counts'];
} | null = null;

const reportIncident = (outcome: Parameters<typeof captureMachineLinkIncident>[0]['outcome']) => {
    if (!incident) return;
    captureMachineLinkIncident({
        incident: incident.id,
        sidecar_incident_id: incident.sidecarId,
        outcome,
        source: incident.source,
        reason: incident.reason,
        phase: incident.phase,
        elapsed_ms: Math.max(0, Date.now() - incident.startedAt),
        last_healthy_age_ms: lastHealthyAt == null ? null : Math.max(0, Date.now() - lastHealthyAt),
        consecutive: link.consecutive,
        counts: { ...incident.counts },
    });
};

export const captureLinkEpoch = (): number => linkGeneration;

const staleEpoch = (epoch?: number) => epoch != null && epoch < linkGeneration;

const bumpGeneration = () => {
    linkGeneration += 1;
};

export const resetMachineLinkNotice = (): void => {
    cancelMachineIncidentAlerts();
    link = fresh();
    filterBt = createBtFilter();
    roastWatch = false;
    linkGeneration = 0;
    ignoreConnected = false;
    incident = null;
    suspectAt = null;
    lastHealthyAt = null;
    lastDeviceTimestamp = null;
    lastPhase = 'unknown';
    pendingCounts = {};
};

/** Live-roast polling owns spike filtering. A machines spike must not reset that streak. */
export const setRoastLinkWatch = (active: boolean): void => {
    roastWatch = active;
};

export const noteUserMachineDisconnect = (): void => {
    cancelMachineIncidentAlerts();
    reportIncident('user_disconnect');
    incident = null;
    suspectAt = null;
    pendingCounts = {};
    lastHealthyAt = null;
    lastDeviceTimestamp = null;
    lastPhase = 'unknown';
    bumpGeneration();
    link = fresh();
    filterBt = createBtFilter();
    ignoreConnected = true;
};

/** Call after the disconnect request settles. Drops polls that started during it. */
export const settleUserMachineDisconnect = (released: boolean): void => {
    bumpGeneration();
    if (!released) ignoreConnected = false;
};

export const beginMachineConnectAttempt = (): void => {
    cancelMachineIncidentAlerts();
    lastDeviceTimestamp = null;
    bumpGeneration();
    filterBt = createBtFilter();
    ignoreConnected = false;
    link = { ...link, connectAttempt: true };
};

export const endMachineConnectAttempt = (connected: boolean): void => {
    if (!connected) {
        cancelMachineIncidentAlerts();
        reportIncident('connect_failed');
        incident = null;
    }
    lastHealthyAt = null;
    lastPhase = 'unknown';
    suspectAt = null;
    pendingCounts = {};
    bumpGeneration();
    ignoreConnected = false;
    link = {
        ...link,
        connectAttempt: false,
        ...(connected ? {} : { confirmed: false, faultOpen: false, consecutive: 0 }),
    };
};

const notify = () => {
    useToastStore.getState().show(i18n.t('machines.linkUnstable'), 'error');
};

const isReconnecting = (sample: LinkSample) => Boolean(sample.reconnecting) || sample.observation === 'reconnecting';

/** Connected and a received non-stale temperature. Status alone does not recover. */
const temperatureRecovered = (sample: LinkSample) =>
    sample.connected === true &&
    !isReconnecting(sample) &&
    (sample.observation === 'valid' || sample.observation === 'retransmit');

const reduceLinkSample = (state: LinkState, sample: LinkSample): { state: LinkState; notify: boolean } => {
    if (state.connectAttempt) return { state, notify: false };

    const reconnecting = isReconnecting(sample);

    if (temperatureRecovered(sample)) {
        return {
            state: { ...state, confirmed: true, faultOpen: false, consecutive: 0 },
            notify: false,
        };
    }

    let current = state;
    if (!current.confirmed) {
        if (sample.connected !== true || reconnecting) return { state: current, notify: false };
        current = { ...current, confirmed: true };
        if (!sample.observation || !COMM_FAULT.has(sample.observation)) {
            return { state: current, notify: false };
        }
    }

    if (reconnecting || sample.connected === false) {
        if (current.faultOpen) return { state: { ...current, consecutive: 0 }, notify: false };
        return { state: { ...current, faultOpen: true, consecutive: 0 }, notify: true };
    }

    if (sample.observation && COMM_FAULT.has(sample.observation)) {
        const consecutive = current.consecutive + 1;
        const open = consecutive >= LINK_FAULT_THRESHOLD && !current.faultOpen;
        return {
            state: { ...current, consecutive, faultOpen: current.faultOpen || open },
            notify: open,
        };
    }

    // Spike / retransmit: communication worked. Breaks a streak, does not recover a fault.
    if (
        sample.observation &&
        (sample.observation === 'spike' || sample.observation === 'retransmit' || sample.observation === 'valid') &&
        !current.faultOpen
    ) {
        return { state: { ...current, consecutive: 0 }, notify: false };
    }

    return { state: current, notify: false };
};

const commit = (sample: LinkSample, source: 'active_roast' | 'machines') => {
    if (ignoreConnected) {
        if (sample.connected !== false) return;
        ignoreConnected = false;
    }
    const result = reduceLinkSample(link, sample);
    const previous = link;
    link = result.state;
    try {
        if (!link.connectAttempt) {
            const fresh =
                temperatureRecovered(sample) &&
                sample.observation === 'valid' &&
                !sample.incidentId &&
                sample.deviceTimestamp != null &&
                Number.isFinite(sample.deviceTimestamp) &&
                (lastDeviceTimestamp == null || sample.deviceTimestamp > lastDeviceTimestamp);
            if (fresh && sample.deviceTimestamp != null) lastDeviceTimestamp = sample.deviceTimestamp;
            observeMachineIncidentRecovery(fresh, sample.incidentId);
            if (sample.phase) lastPhase = sample.phase;
            const reason =
                sample.observation === 'poll_error'
                    ? 'poll_error'
                    : isReconnecting(sample)
                      ? 'reconnecting'
                      : sample.connected === false
                        ? 'disconnected'
                        : (sample.observation ?? 'status');
            if (
                link.confirmed &&
                (COMM_FAULT.has(reason as LinkReadingQuality) || isReconnecting(sample) || sample.connected === false)
            ) {
                suspectAt ??= Date.now();
                if (!incident) pendingCounts[reason] = (pendingCounts[reason] ?? 0) + 1;
            }
            if (result.notify) {
                incident = {
                    id: crypto.randomUUID().replace(/-/g, ''),
                    startedAt: suspectAt ?? Date.now(),
                    reason,
                    source,
                    phase: lastPhase,
                    counts: { ...pendingCounts },
                };
            }
            if (incident) {
                if (sample.incidentId && /^[a-f0-9]{32}$/.test(sample.incidentId))
                    incident.sidecarId = sample.incidentId;
                if (!result.notify) incident.counts[reason] = (incident.counts[reason] ?? 0) + 1;
                if (result.notify) {
                    openMachineIncidentAlert({
                        id: incident.id,
                        reason: incident.reason,
                        startedAt: incident.startedAt,
                        sidecarId: incident.sidecarId,
                        phase: incident.phase,
                    });
                    reportIncident('opened');
                } else if (previous.faultOpen && !result.state.faultOpen) {
                    reportIncident('recovered');
                    incident = null;
                }
            }
            if (temperatureRecovered(sample)) {
                lastHealthyAt = Date.now();
                suspectAt = null;
                pendingCounts = {};
            } else if (!result.state.faultOpen && result.state.consecutive === 0) {
                suspectAt = null;
                pendingCounts = {};
            }
        }
    } catch {
        // Observability must not alter the notice or connection state.
    }
    if (result.notify) notify();
};

export const observeRoastLink = (sample: LinkSample, epoch?: number): void => {
    if (staleEpoch(epoch)) return;
    // Roast readings are already filtered; preserve their baseline across screen changes.
    if (!link.connectAttempt && !ignoreConnected && temperatureRecovered(sample) && sample.bt != null) {
        filterBt = createBtFilter();
        filterBt(sample.bt, Date.now());
    }
    commit(sample, 'active_roast');
};

export const observeMachineLink = (sample: LinkSample, epoch?: number): void => {
    if (staleEpoch(epoch)) return;
    const reading =
        !link.connectAttempt &&
        !ignoreConnected &&
        temperatureRecovered(sample) &&
        sample.bt != null &&
        filterBt(sample.bt, Date.now()) === null
            ? { ...sample, observation: 'spike' as const }
            : sample;
    // `roastWatch` stays set after leaving Active Roast. Dropping machines-page
    // faults waits on that loop until a reload clears the flag. Spikes still
    // stay with the roast baseline filter and must not re-arm.
    if (roastWatch && reading.observation === 'spike') return;
    commit(reading, 'machines');
};

/**
 * Link-notice quality. Unlike `sensorObservation`, a non-stale BT is `valid`
 * even when the device clock did not advance.
 */
export const machineTemperatureQuality = (
    temps: { bt: number | null; stale?: boolean; reconnecting?: boolean; spike?: boolean; pollError?: boolean } | null,
): LinkReadingQuality => {
    if (!temps || temps.pollError) return 'poll_error';
    if (temps.reconnecting) return 'reconnecting';
    if (temps.spike) return 'spike';
    if (temps.bt == null) return 'null';
    if (temps.stale) return 'stale';
    return 'valid';
};
