/** Recorded state at the application's poll time; never invent intermediate readings. */
export function replayState(recording, elapsed) {
    const frames = recording.frames;
    let index = 0;
    // Always deliver the first frame, including null BT, at replay start.
    if (elapsed > 0) {
        while (index + 1 < frames.length && frames[index + 1].t <= elapsed) index += 1;
    }
    const frame = frames[index];
    const terminal =
        elapsed >= frames.at(-1).t &&
        ['read_failed_disconnected', 'reconnect_failed', 'first_read_failed'].includes(recording.event);
    return { frame, index, connected: !terminal, reconnecting: frame.reconnecting };
}
