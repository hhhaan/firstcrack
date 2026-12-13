import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
    cancelMachineIncidentAlerts,
    observeMachineIncidentRecovery,
    openMachineIncidentAlert,
    setMachineIncidentAlertContext,
} from './machineIncidentAlerts';
import { observeRoastLink, resetMachineLinkNotice } from './machineLinkNotice';

const { invoke } = vi.hoisted(() => ({ invoke: vi.fn() }));
vi.mock('@shared/lib/supabase', () => ({ supabase: { functions: { invoke } } }));
const owner = '11111111-1111-4111-8111-111111111111';
const context = {
    userId: owner,
    workspaceOwnerId: owner,
    machineKey: 'real-machine',
    simulator: false,
};
const input = { id: 'a'.repeat(32), reason: 'stale', startedAt: 100_000, phase: 'roasting', sidecarId: 'b'.repeat(32) };
const bodies = () => invoke.mock.calls.map(([, options]) => options.body);
const settle = () => vi.advanceTimersByTimeAsync(0);

beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(100_000);
    vi.stubEnv('PROD', true);
    invoke.mockReset().mockResolvedValue({ data: { ok: true, status: 'sent' }, error: null });
    setMachineIncidentAlertContext(context);
});
afterEach(async () => {
    resetMachineLinkNotice();
    setMachineIncidentAlertContext(null);
    await settle();
    vi.clearAllTimers();
    vi.useRealTimers();
    vi.unstubAllEnvs();
});

describe('machine incident alerts', () => {
    it('opens from the captured roast phase after state reset and ignores cached UI recovery', async () => {
        observeRoastLink({ connected: true, observation: 'valid', deviceTimestamp: 10, phase: 'roasting' });
        for (let i = 0; i < 3; i++) observeRoastLink({ connected: true, observation: 'stale', phase: 'roasting' });
        await settle();
        expect(bodies()[0]).toMatchObject({ outcome: 'opened', reason: 'stale' });
        observeRoastLink({ connected: true, observation: 'valid', deviceTimestamp: 10, phase: 'idle' });
        await vi.advanceTimersByTimeAsync(60_000);
        expect(bodies().map((body) => body.outcome)).toEqual(['opened', 'prolonged']);
        observeRoastLink({
            connected: true,
            observation: 'valid',
            deviceTimestamp: 11,
            incidentId: input.sidecarId,
            phase: 'idle',
        });
        await settle();
        expect(bodies().map((body) => body.outcome)).toEqual(['opened', 'prolonged']);
        observeRoastLink({ connected: true, observation: 'valid', deviceTimestamp: 12, phase: 'idle' });
        await settle();
        expect(bodies().map((body) => body.outcome)).toEqual(['opened', 'prolonged', 'recovered']);
    });

    it('wakes a prolonged retry on recovery without sending another stale prolonged', async () => {
        openMachineIncidentAlert(input);
        await settle();
        invoke.mockResolvedValueOnce({ error: new Error('offline') });
        await vi.advanceTimersByTimeAsync(60_000);
        expect(bodies().map((body) => body.outcome)).toEqual(['opened', 'prolonged']);
        observeMachineIncidentRecovery(true);
        await settle();
        expect(bodies().map((body) => body.outcome)).toEqual(['opened', 'prolonged', 'recovered']);
        await vi.advanceTimersByTimeAsync(120_000);
        expect(invoke).toHaveBeenCalledTimes(3);
    });
    it('emits only the exact opening, prolonged once and fresh recovery payloads', async () => {
        openMachineIncidentAlert(input);
        await settle();
        expect(invoke).toHaveBeenCalledWith(
            'notify-machine-incident',
            expect.objectContaining({ signal: expect.any(AbortSignal) }),
        );
        expect(bodies()).toEqual([
            {
                incident_id: input.id,
                outcome: 'opened',
                reason: 'stale',
                elapsed_ms: 0,
                workspace_owner_id: owner,
                sidecar_incident_id: input.sidecarId,
            },
        ]);
        openMachineIncidentAlert({ ...input, id: 'c'.repeat(32) });
        observeMachineIncidentRecovery(false);
        await vi.advanceTimersByTimeAsync(60_000);
        expect(bodies()[1]).toMatchObject({ outcome: 'prolonged', elapsed_ms: 60_000, incident_id: input.id });
        await vi.advanceTimersByTimeAsync(60_000);
        expect(invoke).toHaveBeenCalledTimes(2);
        observeMachineIncidentRecovery(true);
        await settle();
        expect(bodies()[2]).toMatchObject({ outcome: 'recovered', elapsed_ms: 120_000, incident_id: input.id });
        observeMachineIncidentRecovery(true);
        expect(invoke).toHaveBeenCalledTimes(3);
    });

    it('requires production, sign-in, a workspace and a known physical roast at opening', async () => {
        vi.stubEnv('PROD', false);
        openMachineIncidentAlert(input);
        vi.stubEnv('PROD', true);
        for (const next of [
            { ...context, userId: null },
            { ...context, workspaceOwnerId: null },
            { ...context, simulator: true },
            { ...context, machineKey: null },
        ]) {
            setMachineIncidentAlertContext(next);
            openMachineIncidentAlert(input);
        }
        setMachineIncidentAlertContext(context);
        openMachineIncidentAlert({ ...input, phase: 'standby' });
        openMachineIncidentAlert({ ...input, reason: 'host=private' });
        expect(invoke).not.toHaveBeenCalled();
        openMachineIncidentAlert(input);
        await settle();
        expect(invoke).toHaveBeenCalledTimes(1);
    });

    it('orders recovered after a pending open, dropping stale prolonged after recovery', async () => {
        let resolve!: (result: { data: { ok: boolean }; error: null }) => void;
        invoke.mockImplementationOnce(
            () =>
                new Promise((done) => {
                    resolve = done;
                }),
        );
        openMachineIncidentAlert(input);
        // Keep the opening request pending while later transitions are queued.
        await vi.advanceTimersByTimeAsync(4000);
        observeMachineIncidentRecovery(true);
        expect(invoke).toHaveBeenCalledTimes(1);
        resolve({ data: { ok: true }, error: null });
        await settle();
        expect(bodies().map((body) => body.outcome)).toEqual(['opened', 'recovered']);
        await vi.advanceTimersByTimeAsync(60_000);
        expect(invoke).toHaveBeenCalledTimes(2);
    });

    it('retries offline opens with the same ID before recovery and removes queued prolonged', async () => {
        invoke.mockResolvedValueOnce({ error: new Error('offline') });
        invoke.mockResolvedValueOnce({ error: new Error('offline') });
        invoke.mockResolvedValueOnce({ error: new Error('offline') });
        invoke.mockResolvedValueOnce({ error: new Error('offline') });
        openMachineIncidentAlert(input);
        await vi.advanceTimersByTimeAsync(61_000);
        observeMachineIncidentRecovery(true);
        await vi.advanceTimersByTimeAsync(41_000);
        expect(bodies().map((body) => body.outcome)).toEqual([
            'opened',
            'opened',
            'opened',
            'opened',
            'opened',
            'recovered',
        ]);
        expect(bodies().every((body) => body.incident_id === input.id)).toBe(true);
    });

    it('bounds hung requests and retries, aborting on timeout', async () => {
        invoke.mockImplementation(() => new Promise(() => {}));
        openMachineIncidentAlert(input);
        await vi.advanceTimersByTimeAsync(140_000);
        expect(invoke).toHaveBeenCalledTimes(5);
        expect(invoke.mock.calls.every(([, options]) => options.signal.aborted)).toBe(true);
        observeMachineIncidentRecovery(true);
        await settle();
        expect(invoke).toHaveBeenCalledTimes(5);
    });

    it.each([400, 401, 403, 502, 503])('does not retry terminal HTTP %s', async (status) => {
        invoke.mockResolvedValue({
            error: { context: new Response(JSON.stringify({ retryable: false }), { status }) },
        });
        openMachineIncidentAlert(input);
        await vi.advanceTimersByTimeAsync(150_000);
        observeMachineIncidentRecovery(true);
        await settle();
        expect(invoke).toHaveBeenCalledTimes(1);
    });

    it('retries an explicitly retryable preclaim failure', async () => {
        invoke.mockResolvedValueOnce({
            error: { context: new Response(JSON.stringify({ retryable: true }), { status: 503 }) },
        });
        openMachineIncidentAlert(input);
        await vi.advanceTimersByTimeAsync(2000);
        expect(invoke).toHaveBeenCalledTimes(2);
    });

    it.each(['machine', 'auth', 'workspace', 'disconnect'] as const)(
        'cancels retries and prolonged work on %s change',
        async (change) => {
            invoke.mockResolvedValue({ error: new Error('offline') });
            openMachineIncidentAlert(input);
            await settle();
            if (change === 'machine') setMachineIncidentAlertContext({ ...context, machineKey: 'other-machine' });
            if (change === 'auth') setMachineIncidentAlertContext({ ...context, userId: null });
            if (change === 'workspace')
                setMachineIncidentAlertContext({
                    ...context,
                    workspaceOwnerId: '22222222-2222-4222-8222-222222222222',
                });
            if (change === 'disconnect') cancelMachineIncidentAlerts();
            await vi.advanceTimersByTimeAsync(180_000);
            observeMachineIncidentRecovery(true);
            expect(invoke).toHaveBeenCalledTimes(1);
        },
    );
});
