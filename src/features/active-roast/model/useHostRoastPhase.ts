import { logger } from '@shared/lib/logger';
import { invoke, isTauri } from '@tauri-apps/api/core';
import { useEffect } from 'react';
import { type RoastPhase, useRoastingStore } from './status';

const sendPhase = async (phase: RoastPhase) => {
    if (!isTauri()) return;
    try {
        await invoke('set_roast_phase', { phase });
    } catch (error) {
        logger.capture(error, { feature: 'host-roast-phase' });
    }
};

/** The host keeps Windows awake outside `idle` and names the phase when this webview stops answering. */
export function useHostRoastPhase() {
    const phase = useRoastingStore((state) => state.phase);
    useEffect(() => void sendPhase(phase), [phase]);
    useEffect(() => () => void sendPhase('idle'), []);
}
