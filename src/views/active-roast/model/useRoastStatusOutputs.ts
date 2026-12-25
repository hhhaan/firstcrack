import { formatTemp } from '@features/active-roast';
import type { RoastPhase } from '@features/active-roast/model/batch';
import type { TemperatureUnit } from '@features/active-roast/model/settings';
import { useMenuBarMetrics } from '@features/active-roast/model/useMenuBarMetrics';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { useEffect } from 'react';
import { liveWindowTitle } from '../lib/active-roast-screen';

interface RoastStatusOutputsInput {
    /** The roast view is the shown view. The menu bar clears while it is hidden. */
    isActive: boolean;
    phase: RoastPhase;
    rawBT: number | null;
    rawET: number | null;
    unit: TemperatureUnit;
    timeStr: string;
    bbpTimer: string | null;
    displayRoR: string;
}

/** The live readings outside the roast view: window title and menu bar. */
export const useRoastStatusOutputs = ({
    isActive,
    phase,
    rawBT,
    rawET,
    unit,
    timeStr,
    bbpTimer,
    displayRoR,
}: RoastStatusOutputsInput) => {
    const bt = formatTemp(rawBT, unit);
    const et = formatTemp(rawET, unit);

    useEffect(() => {
        if (!('__TAURI_INTERNALS__' in window)) return;
        void getCurrentWindow().setTitle(
            liveWindowTitle({
                bbpElapsed: bbpTimer,
                btLabel: bt,
                etLabel: et,
                roastElapsed: timeStr,
                activePhase: phase === 'roasting' || phase === 'preheating' || phase === 'standby',
            }),
        );
    }, [phase, bt, et, timeStr, bbpTimer]);

    useMenuBarMetrics(isActive ? { et, bt, ror: displayRoR, time: timeStr } : null);
};
