import { sidecar } from '@shared/lib/sidecar';
import type { DoorShadowContext } from '@shared/types/sidecar';
import { useEffect, useLayoutEffect, useRef } from 'react';
import { type DoorShadowFacts, doorShadowBody } from '../lib/doorShadow';

// One request at a time, in order: a late older request must not replace newer facts.
// A failed send is dropped, because the shadow only loses evidence.
let queue: Promise<unknown> = Promise.resolve();
const post = (body: DoorShadowContext) => {
    queue = queue.then(() => sidecar.doorShadow(body)).catch(() => undefined);
};

/**
 * Keeps the sidecar's shadow door judgment supplied with the door card's facts. It commands
 * nothing and changes nothing here: the door card still decides and sends every open.
 */
export const useDoorShadow = (input: {
    /** null = this machine has no door commands. */
    facts: DoorShadowFacts | null;
    connectionEpoch: number | undefined;
    pollIntervalMs: number | undefined;
    nowMs: number | null | undefined;
    elapsed: number;
}) => {
    const latest = useRef(input);
    useLayoutEffect(() => {
        latest.current = input;
    });
    const sent = useRef<{ connectionEpoch: number; pollIntervalMs: number } | null>(null);

    const { facts, connectionEpoch, pollIntervalMs } = input;
    // The facts without their ages. Ages advance every tick and are read when a fact changes.
    const key =
        facts && connectionEpoch != null && pollIntervalMs != null
            ? JSON.stringify([facts, connectionEpoch, pollIntervalMs])
            : null;
    useEffect(() => {
        const now = latest.current;
        if (key == null || !now.facts || now.connectionEpoch == null || now.pollIntervalMs == null) return;
        sent.current = { connectionEpoch: now.connectionEpoch, pollIntervalMs: now.pollIntervalMs };
        post(
            doorShadowBody(now.facts, {
                connectionEpoch: now.connectionEpoch,
                pollIntervalMs: now.pollIntervalMs,
                nowMs: now.nowMs,
                elapsedSec: now.elapsed,
            }),
        );
    }, [key]);
    // Leaving the view ends both doors' facts, so the sidecar does not judge a roast nobody is running here.
    useEffect(
        () => () => {
            if (!sent.current) return;
            post({
                connection_epoch: sent.current.connectionEpoch,
                poll_interval_ms: sent.current.pollIntervalMs,
                fill: null,
                discharge: null,
            });
        },
        [],
    );
};
