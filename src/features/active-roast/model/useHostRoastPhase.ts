import { logger } from '@shared/lib/logger';
import { invoke, isTauri } from '@tauri-apps/api/core';
import { useEffect } from 'react';
import { type RoastPhase, useRoastingStore } from './status';

const currentPhase = () => useRoastingStore.getState().phase;

const sendPhase = async (read: () => RoastPhase, retry = true): Promise<void> => {
    if (!isTauri()) return;
    try {
        await invoke('set_roast_phase', { phase: read() });
    } catch (error) {
        // The host would keep the old phase until the next change. Read again: it may have moved on.
        if (retry) return sendPhase(read, false);
        logger.capture(error, { feature: 'host-roast-phase' });
    }
};

/** The host keeps Windows awake outside `idle` and names the phase when this webview stops answering. */
export function useHostRoastPhase() {
    const phase = useRoastingStore((state) => state.phase);
    // biome-ignore lint/correctness/useExhaustiveDependencies: each phase change sends again.
    useEffect(() => void sendPhase(currentPhase), [phase]);
    useEffect(() => () => void sendPhase(() => 'idle'), []);
}
