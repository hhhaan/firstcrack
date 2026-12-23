import { formatTemp, rorUnitLabel } from '@features/active-roast';
import type { RoastPhase } from '@features/active-roast/model/batch';
import type { TemperatureUnit } from '@features/active-roast/model/settings';
import { useRoastingStore } from '@features/active-roast/model/status';
import { useMenuBarMetrics } from '@features/active-roast/model/useMenuBarMetrics';
import { useRoastMonitorBridge } from '@features/active-roast/model/useRoastMonitorBridge';
import { useNavigationStore } from '@shared/store/navigation';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { platform } from '@tauri-apps/plugin-os';
import { useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { insetWindowTitle, liveWindowTitle } from '../lib/active-roast-screen';

const isWindows = (): boolean => {
    try {
        return platform() === 'windows';
    } catch {
        return false;
    }
};

interface RoastStatusOutputsInput {
    /** The roast view is the shown view. The menu bar clears while it is hidden. */
    isActive: boolean;
    phase: RoastPhase;
    charged: boolean;
    sessionId: string | null;
    rawBT: number | null;
    rawET: number | null;
    unit: TemperatureUnit;
    timeStr: string;
    bbpTimer: string | null;
    displayRoR: string;
    roastPhaseName: string;
    roastPhaseColor: string;
    devTimeOnly: string;
    dtrPct: number | null;
    connected: boolean;
    stale: boolean;
    /** End, summary or continue modal is open: the monitor window may not Drop. */
    modalOpen: boolean;
    onDrop: () => void;
}

/** The live readings outside the roast view: window title, monitor window and menu bar. */
export const useRoastStatusOutputs = ({
    isActive,
    phase,
    charged,
    sessionId,
    rawBT,
    rawET,
    unit,
    timeStr,
    bbpTimer,
    displayRoR,
    roastPhaseName,
    roastPhaseColor,
    devTimeOnly,
    dtrPct,
    connected,
    stale,
    modalOpen,
    onDrop,
}: RoastStatusOutputsInput) => {
    const { i18n } = useTranslation();
    const bt = formatTemp(rawBT, unit);
    const et = formatTemp(rawET, unit);

    useEffect(() => {
        if (!('__TAURI_INTERNALS__' in window)) return;
        void getCurrentWindow().setTitle(
            insetWindowTitle(
                liveWindowTitle({
                    bbpElapsed: bbpTimer,
                    btLabel: bt,
                    etLabel: et,
                    roastElapsed: timeStr,
                    activePhase: phase === 'roasting' || phase === 'preheating' || phase === 'standby',
                }),
                isWindows(),
            ),
        );
    }, [phase, bt, et, timeStr, bbpTimer]);

    const lastDrop = useRoastingStore((state) =>
        state.completed?.snapshot.logEntries.find((entry) => entry.event === 'Drop'),
    );
    const monitorBbpTime = phase === 'roasting' ? null : bbpTimer;
    useRoastMonitorBridge({
        snapshot: {
            sessionId,
            bt,
            et,
            ror: displayRoR,
            rorUnit: rorUnitLabel(unit),
            time: monitorBbpTime ?? (charged ? timeStr : (lastDrop?.time ?? '—')),
            phase: roastPhaseName,
            phaseColor: roastPhaseColor,
            development: charged ? devTimeOnly : '—',
            dtr: charged && dtrPct != null ? `${dtrPct.toFixed(1)}%` : '',
            bbpTime: monitorBbpTime,
            connected,
            stale,
            canDrop: phase === 'roasting' && sessionId != null && connected && !modalOpen,
            dropTime: !charged && monitorBbpTime == null ? (lastDrop?.time ?? null) : null,
            language: i18n.language,
        },
        onDrop,
        onShowMain: () => useNavigationStore.getState().showView('roast'),
    });
    useMenuBarMetrics(isActive ? { et, bt, ror: displayRoR, time: timeStr } : null);
};
