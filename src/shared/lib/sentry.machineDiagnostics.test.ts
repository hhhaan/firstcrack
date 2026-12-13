import * as Sentry from '@sentry/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
    buildSentryOptions,
    captureMachineLinkIncident,
    clearAutoDetectionDiagnostics,
    recordAutoDetection,
    setSentryIdentity,
} from './sentry';

vi.mock('@sentry/react', async (importOriginal) => ({
    ...(await importOriginal<typeof import('@sentry/react')>()),
    captureMessage: vi.fn(),
    addBreadcrumb: vi.fn(),
}));

const incident = {
    incident: 'a'.repeat(32),
    outcome: 'opened' as const,
    reason: 'stale',
    source: 'active_roast' as const,
    phase: 'roasting',
    elapsed_ms: 2000,
    last_healthy_age_ms: 3000,
    consecutive: 3,
    counts: { stale: 3 },
};
const decision = { kind: 'charge', action: 'blocked', reason: 'cooldown', phase: 'standby' } as const;

beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(100_000);
    clearAutoDetectionDiagnostics();
    vi.clearAllMocks();
});
afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
});

describe('machine diagnostics', () => {
    it('sends independent UI incident events with bounded, recent history that survives scrubbing', () => {
        for (let i = 0; i < 30; i++) recordAutoDetection({ ...decision, elapsed_s: i });
        expect(Sentry.captureMessage).not.toHaveBeenCalled();
        captureMachineLinkIncident(incident);
        const options = vi.mocked(Sentry.captureMessage).mock.calls[0][1] as Pick<Sentry.Event, 'tags' | 'extra'>;
        expect(options.tags).toMatchObject({ event: 'machine_link_incident', outcome: 'opened', reason: 'stale' });
        const event = buildSentryOptions().beforeSend(
            { type: undefined, message: 'machine link opened', extra: options.extra },
            {},
        );
        const history = event?.extra?.recent_auto_detection as { elapsed_s: number }[];
        expect(history).toHaveLength(20);
        expect(history[0].elapsed_s).toBe(10);
        expect(history[19].elapsed_s).toBe(29);
        expect(JSON.stringify(history)).not.toContain('bt');
        vi.advanceTimersByTime(60_001);
        captureMachineLinkIncident({ ...incident, outcome: 'recovered' });
        expect(vi.mocked(Sentry.captureMessage).mock.calls[1][1]).toMatchObject({
            extra: { recent_auto_detection: [] },
        });
    });

    it('rate limits actionable blocked signals and ignores normal disabled or wrong-phase signals', () => {
        for (let i = 0; i < 5; i++) recordAutoDetection(decision, true);
        recordAutoDetection({ ...decision, reason: 'disabled' }, true);
        recordAutoDetection({ ...decision, reason: 'phase' }, true);
        expect(Sentry.captureMessage).toHaveBeenCalledTimes(1);
        expect(vi.mocked(Sentry.captureMessage).mock.calls[0][1]).toMatchObject({
            level: 'info',
            tags: { event: 'auto_detection_blocked', reason: 'cooldown' },
        });
        vi.advanceTimersByTime(60_000);
        recordAutoDetection(decision, true);
        expect(Sentry.captureMessage).toHaveBeenCalledTimes(2);
    });

    it('clears history at identity changes and cannot throw into polling', () => {
        setSentryIdentity('user-a', 'workspace-a');
        recordAutoDetection(decision);
        setSentryIdentity('user-a', 'workspace-b');
        captureMachineLinkIncident(incident);
        expect(vi.mocked(Sentry.captureMessage).mock.calls[0][1]).toMatchObject({
            extra: { recent_auto_detection: [] },
        });
        vi.mocked(Sentry.captureMessage).mockImplementationOnce(() => {
            throw new Error('SDK failure');
        });
        expect(() => captureMachineLinkIncident(incident)).not.toThrow();
        vi.mocked(Sentry.addBreadcrumb).mockImplementationOnce(() => {
            throw new Error('SDK failure');
        });
        expect(() => recordAutoDetection(decision)).not.toThrow();
    });
});
