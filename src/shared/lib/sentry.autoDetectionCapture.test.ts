import * as Sentry from '@sentry/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import {
    AUTO_DETECTION_ATTACHMENT,
    configureAutoDetectionCapture,
    recordAutoDetectionInput,
    validateAutoDetectionRecording,
} from './autoDetectionCapture';
import {
    buildSentryOptions,
    captureAutoDetectionManualFallback,
    clearAutoDetectionDiagnostics,
    recordAutoDetection,
    setSentryIdentity,
} from './sentry';

const config = {
    chargeEnabled: true,
    dropEnabled: true,
    chargeMode: 'standard',
    dropMode: 'standard',
    pollMs: 500,
    dropStartMin: 7,
} as const;
const state = { phase: 'standby', connected: true, reconnecting: false, elapsed: 0, machineSignal: false };
let envelopes: string[] = [];
let clock = 0;
beforeEach(async () => {
    await Sentry.close();
    clock = 0;
    vi.spyOn(performance, 'now').mockImplementation(() => clock);
    clearAutoDetectionDiagnostics();
    configureAutoDetectionCapture(config);
    envelopes = [];
    Sentry.init({
        ...buildSentryOptions(),
        transport: (options) =>
            Sentry.createTransport(options, (request) => {
                envelopes.push(
                    typeof request.body === 'string' ? request.body : new TextDecoder().decode(request.body),
                );
                return Promise.resolve({ statusCode: 200 });
            }),
    });
});
afterEach(async () => {
    await Sentry.close();
    vi.restoreAllMocks();
});
const flush = async () => {
    await Sentry.flush(2000);
};

const frame = (i: number, quality = 'valid') =>
    recordAutoDetectionInput({
        ...state,
        timestamp: 1_234_000 + i / 2,
        bt: 180.1234 - i / 100,
        et: 270.1234,
        sample: null,
        quality,
    });
const candidate = () =>
    recordAutoDetection({ kind: 'charge', action: 'armed', reason: 'candidate_armed', phase: 'standby' });

it('sends a full 30s JSON attachment through the real SDK/options without truncation, scrubbing or scope leaks', async () => {
    for (let i = 0; i <= 60; i++) {
        frame(i);
        if (i < 60) clock += 500;
    }
    candidate();
    captureAutoDetectionManualFallback('charge');
    await flush();
    expect(envelopes).toHaveLength(1);
    const lines = envelopes[0].split('\n');
    const header = lines.findIndex((line) => line.includes(`"filename":"${AUTO_DETECTION_ATTACHMENT}"`));
    expect(header).toBeGreaterThan(1);
    const capture = validateAutoDetectionRecording(JSON.parse(lines[header + 1]));
    expect(capture.rows).toHaveLength(61);
    expect(capture.rows[60][0]).toBe(30_000);
    expect(capture.rows[0][3]).toBe(180.1234);
    expect(capture.rows[0][4]).toBe(270.1234);
    expect(capture.rows[0][2]).toBe(0);
    const event = JSON.parse(lines[2]);
    expect(event.tags.event).toBe('auto_detection_missed');
    expect(event.extra.auto_detection_capture.rows).toBe(61);
    expect(JSON.stringify(event)).not.toContain('270.1234');
    expect(event.contexts.machine_environment).toBeDefined();
    Sentry.captureMessage('unrelated diagnostic');
    await flush();
    expect(envelopes[1]).not.toContain(AUTO_DETECTION_ATTACHMENT);
});

it('avoids ordinary manual marks, disabled detection and already-fired automatic paths', async () => {
    frame(0);
    captureAutoDetectionManualFallback('charge');
    configureAutoDetectionCapture({ ...config, chargeEnabled: false });
    candidate();
    captureAutoDetectionManualFallback('charge');
    configureAutoDetectionCapture(config);
    recordAutoDetection({ kind: 'charge', action: 'fired', reason: 'temperature', phase: 'standby' });
    captureAutoDetectionManualFallback('charge');
    await flush();
    expect(envelopes).toHaveLength(0);
});

it('attaches probable blocked signal evidence once per kind and clears it on identity changes', async () => {
    frame(0, 'stale');
    const blocked = { kind: 'charge', action: 'blocked', reason: 'cooldown', phase: 'standby' } as const;
    recordAutoDetection(blocked, true);
    captureAutoDetectionManualFallback('charge');
    await flush();
    expect(envelopes).toHaveLength(1);
    expect(envelopes[0]).toContain(AUTO_DETECTION_ATTACHMENT);
    setSentryIdentity('different-user', 'different-workspace');
    candidate();
    captureAutoDetectionManualFallback('charge');
    await flush();
    expect(envelopes).toHaveLength(1);
});
